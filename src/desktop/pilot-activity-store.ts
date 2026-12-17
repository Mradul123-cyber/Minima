import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  activityAppName, activityDisplayTarget, activityMonitoring, activityObservationSchema,
  activitySettingsSchema, activitySite, decideActivity, DEFAULT_ACTIVITY_SETTINGS,
} from '../core/pilot-activity';
import type {
  ActivityAnalytics, ActivityClassification, ActivityDay, ActivityObservation, ActivityPolicyDecision,
  ActivitySettings, ActivityStatus, ActivitySummary, EndReason, FocusSession,
} from '../core/pilot-activity';

const M = 60_000;
const maximumObservedGap = 65_000;
const safeClock = (at: number) => Number.isSafeInteger(at) && at >= 0 && at < 8_640_000_000_000_000;
type Pending = {
  event: ActivityObservation; kind: 'app' | 'site' | 'idle'; target: string;
  sourceApp: string; classification: ActivityClassification | 'idle';
};
type ActivityRow = { date: string; observedMs: number; productiveMs: number; distractingMs: number;
  neutralMs: number; uncertainMs: number; idleMs: number };
const sqlDate = (at: number): string => {
  const d = new Date(at);
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
};
const midnightOffset = (at: number, days: number): number => {
  const d = new Date(at);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
};
function durationMinutes(value: number | undefined, fallback: number, max: number) {
  return value !== undefined && Number.isInteger(value) && value >= 1 && value <= max ? value : fallback;
}

export function createPilotActivityStore(db: DatabaseSync) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS pilot_activity_settings (id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL);" +
    "CREATE TABLE IF NOT EXISTS pilot_activity_usage (id INTEGER PRIMARY KEY, date TEXT NOT NULL, " +
      "kind TEXT NOT NULL CHECK(kind IN ('app','site','idle')), target TEXT NOT NULL, source_app TEXT NOT NULL," +
      "classification TEXT NOT NULL, start_at INTEGER NOT NULL, end_at INTEGER NOT NULL CHECK(end_at>start_at));" +
    "CREATE INDEX IF NOT EXISTS pilot_activity_usage_date ON pilot_activity_usage(date);" +
    "CREATE TABLE IF NOT EXISTS pilot_activity_focus (id TEXT PRIMARY KEY, started_at INTEGER NOT NULL, planned_until INTEGER NOT NULL," +
      " checkpoint_at INTEGER NOT NULL, ended_at INTEGER, end_reason TEXT, study_ms INTEGER NOT NULL, interruption_count INTEGER NOT NULL);" +
    "CREATE TABLE IF NOT EXISTS pilot_activity_days (date TEXT PRIMARY KEY, study_ms INTEGER NOT NULL DEFAULT 0," +
      " interrupts INTEGER NOT NULL DEFAULT 0, switches INTEGER NOT NULL DEFAULT 0);" +
    // Resume after quitting/crash with no active restriction and do not invent time while offline.
    "UPDATE pilot_activity_focus SET ended_at=checkpoint_at,end_reason='stopped' WHERE ended_at IS NULL;",
  );
  const settingsRow = db.prepare('SELECT body FROM pilot_activity_settings WHERE id=1');
  let settings = (() => {
    try { return activitySettingsSchema.parse(JSON.parse(String(settingsRow.get()?.body))); }
    catch { return activitySettingsSchema.parse(DEFAULT_ACTIVITY_SETTINGS); }
  })();
  const saveSettings = db.prepare('INSERT INTO pilot_activity_settings VALUES (1,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body');
  const usageAdd = db.prepare(
    'INSERT INTO pilot_activity_usage (date,kind,target,source_app,classification,start_at,end_at) VALUES (?,?,?,?,?,?,?)',
  );
  const usageContinue = db.prepare(
    'UPDATE pilot_activity_usage SET end_at=? WHERE id=? AND date=? AND end_at=? AND kind=? AND target=? AND source_app=? AND classification=?',
  );
  const addDay = db.prepare(
    'INSERT INTO pilot_activity_days (date,study_ms,interrupts,switches) VALUES (?,?,?,?) ON CONFLICT(date) DO UPDATE SET ' +
    'study_ms=study_ms+excluded.study_ms,interrupts=interrupts+excluded.interrupts,switches=switches+excluded.switches',
  );
  const insertFocus = db.prepare('INSERT INTO pilot_activity_focus VALUES (?,?,?,?,NULL,NULL,0,0)');
  const progress = db.prepare('UPDATE pilot_activity_focus SET checkpoint_at=?,study_ms=?,interruption_count=? WHERE id=?');
  const closeFocus = db.prepare('UPDATE pilot_activity_focus SET checkpoint_at=?,ended_at=?,end_reason=? WHERE id=?');
  const pruneUsage = db.prepare('DELETE FROM pilot_activity_usage WHERE date < ?');
  const pruneDays = db.prepare('DELETE FROM pilot_activity_days WHERE date < ?');
  const pruneSessions = db.prepare('DELETE FROM pilot_activity_focus WHERE ended_at IS NOT NULL AND ended_at < ?');

  let pending: Pending | null = null;
  let previousAt: number | undefined;
  let previousUsageId: number | bigint | undefined;
  let focus: FocusSession | null = null;
  let breakUntil: number | null = null;
  let overrideUntil: number | null = null;
  let lastReminderAt: number | undefined;
  let lastPrune: string | undefined;

  function scoped<T>(operation: () => T): T {
    db.exec('SAVEPOINT minima_activity_write');
    try {
      const result = operation();
      db.exec('RELEASE minima_activity_write');
      return result;
    } catch (error) {
      db.exec('ROLLBACK TO minima_activity_write; RELEASE minima_activity_write');
      throw error;
    }
  }

  function prune(at: number, always = false) {
    const cutoff = midnightOffset(at, -(settings.retentionDays - 1));
    const date = sqlDate(cutoff);
    if (!always && lastPrune === date) return;
    scoped(() => { pruneUsage.run(date); pruneDays.run(date); pruneSessions.run(cutoff); });
    lastPrune = date;
  }

  function snapshot(at: number): ActivityStatus {
    return {
      monitoring: activityMonitoring(settings, at, focus), focus: focus ? { ...focus } : null,
      breakUntil: (breakUntil ?? 0) > at ? breakUntil : null,
      overrideUntil: (overrideUntil ?? 0) > at ? overrideUntil : null,
    };
  }

  function close(at: number, reason: EndReason) {
    if (!focus) return;
    closeFocus.run(at, at, reason, focus.id);
    focus = null;
    breakUntil = null;
    overrideUntil = null;
  }

  function accumulateUsage(from: number, to: number, active: Pending) {
    const date = sqlDate(from);
    if (previousUsageId !== undefined &&
      usageContinue.run(to, previousUsageId, date, from, active.kind, active.target, active.sourceApp, active.classification).changes)
      return;
    previousUsageId = usageAdd.run(date, active.kind, active.target, active.sourceApp, active.classification, from, to).lastInsertRowid;
  }

  function advance(at: number) {
    if (!safeClock(at) || (previousAt ?? at) > at) return;
    if (previousAt === undefined) {
      previousAt = at;
      prune(at);
      return;
    }
    if (at === previousAt) return;
    const old = previousAt;
    // A missed heartbeat (for example, suspend) cannot be counted as observed study.
    const until = Math.min(at, old + maximumObservedGap);
    const stale = until < at;
    scoped(() => {
      for (let from = old; from < until;) {
        const nextMinute = (Math.floor(from / M) + 1) * M;
        const endOfFocus = focus && focus.plannedUntil > from ? focus.plannedUntil : until;
        const breakpoint = (breakUntil ?? 0) > from ? (breakUntil ?? until) : until;
        const end = Math.min(until, nextMinute, endOfFocus, breakpoint, midnightOffset(from, 1));
        if (end <= from) break;
        if (pending && activityMonitoring(settings, from, focus)) accumulateUsage(from, end, pending);
        if (focus && from >= focus.startedAt && from < focus.plannedUntil && from >= (breakUntil ?? 0)) {
          focus.studyMs += end - from;
          addDay.run(sqlDate(from), end - from, 0, 0);
        }
        from = end;
      }
      if (focus) {
        const checkpoint = Math.max(focus.startedAt, Math.min(at, focus.plannedUntil));
        progress.run(checkpoint, focus.studyMs, focus.interruptionCount, focus.id);
        if (at >= focus.plannedUntil) close(focus.plannedUntil, 'completed');
      }
    });
    previousAt = at;
    if (stale || !activityMonitoring(settings, at, focus)) { pending = null; previousUsageId = undefined; }
    if ((breakUntil ?? 0) <= at) breakUntil = null;
    if ((overrideUntil ?? 0) <= at) overrideUntil = null;
    prune(at);
  }

  function countInterruption(at: number) {
    if (!focus || at < focus.startedAt || at >= focus.plannedUntil || (breakUntil ?? 0) > at) return;
    focus.interruptionCount++;
    progress.run(at, focus.studyMs, focus.interruptionCount, focus.id);
    addDay.run(sqlDate(at), 0, 1, 0);
  }

  function observe(input: ActivityObservation): ActivityPolicyDecision {
    const parsed = activityObservationSchema.safeParse(input);
    if (!parsed.success || !safeClock(parsed.data.at) || (previousAt ?? 0) > parsed.data.at)
      return { record: false, classification: 'uncertain', action: 'none', reason: 'invalid-or-stale' };
    const event = parsed.data;
    advance(event.at);
    const result = decideActivity(settings, event, snapshot(event.at), lastReminderAt);
    const before = pending;
    pending = result.record && event.kind !== 'unknown' ? { event, kind: event.kind,
      target: activityDisplayTarget(event) ?? '', sourceApp: activityAppName(event.app), classification: result.classification } : null;
    if (before && pending && before.kind !== 'idle' && pending.kind !== 'idle' &&
        (before.kind !== pending.kind || before.target !== pending.target)) {
      addDay.run(sqlDate(event.at), 0, 0, 1);
    }
    if (before?.classification === 'productive' && pending?.classification === 'distracting')
      countInterruption(event.at);
    if (result.action === 'remind') lastReminderAt = event.at;
    return result;
  }

  function analytics(at: number = Date.now()): ActivityAnalytics {
    advance(at);
    const firstDay = sqlDate(midnightOffset(at, -6)), today = sqlDate(at);
    const grouped = db.prepare(
      "SELECT date,SUM(CASE WHEN kind!='idle' THEN end_at-start_at ELSE 0 END) AS observedMs," +
      "SUM(CASE WHEN classification='productive' THEN end_at-start_at ELSE 0 END) AS productiveMs," +
      "SUM(CASE WHEN classification='distracting' THEN end_at-start_at ELSE 0 END) AS distractingMs," +
      "SUM(CASE WHEN classification='neutral' THEN end_at-start_at ELSE 0 END) AS neutralMs," +
      "SUM(CASE WHEN classification='uncertain' THEN end_at-start_at ELSE 0 END) AS uncertainMs," +
      "SUM(CASE WHEN kind='idle' THEN end_at-start_at ELSE 0 END) AS idleMs FROM pilot_activity_usage WHERE date BETWEEN ? AND ? GROUP BY date",
    ).all(firstDay,today) as ActivityRow[];
    const dayRows = db.prepare(
      'SELECT date,study_ms AS studyMs,interrupts AS interruptions,switches FROM pilot_activity_days WHERE date BETWEEN ? AND ?',
    ).all(firstDay,today) as Array<{ date:string; studyMs:number; interruptions:number; switches:number }>;
    const week: ActivityDay[] = Array.from({ length: 7 }, (_, index) => {
      const date = sqlDate(midnightOffset(at, index - 6));
      return {
        date, observedMs: 0, productiveMs: 0, distractingMs: 0, neutralMs: 0, uncertainMs: 0, idleMs: 0,
        studyMs: 0, interruptions: 0, switches: 0, ...grouped.find(row => row.date === date),
        ...dayRows.find(row => row.date === date),
      };
    });
    const usage = db.prepare(
      "SELECT kind,target,classification,SUM(end_at-start_at) AS durationMs FROM pilot_activity_usage " +
      "WHERE date BETWEEN ? AND ? AND kind IN ('app','site') GROUP BY kind,target,classification ORDER BY durationMs DESC,target LIMIT 100",
    ).all(firstDay,today) as ActivityAnalytics['usage'];
    const focusSessions = db.prepare(
      'SELECT id,started_at AS startedAt,planned_until AS plannedUntil,ended_at AS endedAt,end_reason AS endReason,' +
      'study_ms AS studyMs,interruption_count AS interruptionCount FROM pilot_activity_focus ORDER BY started_at DESC LIMIT 100',
    ).all() as FocusSession[];
    const current = week[6];
    if (!current) throw new Error('Activity week missing latest day');
    return { today: current, week, usage, focusSessions, dailyGoalMs: settings.dailyGoalMinutes * M, status: snapshot(at) };
  }

  const store = {
    getSettings(): ActivitySettings { return activitySettingsSchema.parse(settings); },
    setSettings(input: ActivitySettings, at = Date.now()): ActivityStatus {
      const next = activitySettingsSchema.parse(input);
      advance(at);
      const retained = pending?.event;
      scoped(() => {
        saveSettings.run(JSON.stringify(next));
        settings = next;
        // Remove old matching histories so exclusions take effect in analytics immediately.
        const deleteApp = db.prepare("DELETE FROM pilot_activity_usage WHERE (kind='app' AND target=?) OR source_app=?");
        for (const item of next.excludeApps) {
          const name = activityAppName(item);
          if (name) deleteApp.run(name, name);
        }
        const deleteSite = db.prepare("DELETE FROM pilot_activity_usage WHERE kind='site' AND (target=? OR target LIKE ?)");
        for (const item of next.excludeSites) {
          const host = activitySite(item)?.host;
          // Only domain is persisted, so a newly excluded path clears a conservative superset.
          if (host) deleteSite.run(host, '%.' + host);
        }
      });
      pending = null;
      previousUsageId = undefined;
      if (!settings.permissions.restrictions || settings.intervention !== 'focused') overrideUntil = null;
      // A settings change must not re-use an observation obtained while permission was off.
      if (retained && decideActivity(settings, { ...retained, at }, snapshot(at)).record) {
        const kind = retained.kind;
        if (kind !== 'unknown') {
          const result = decideActivity(settings, { ...retained, at }, snapshot(at), lastReminderAt);
          pending = { event: retained, kind, target: activityDisplayTarget(retained) ?? '',
            sourceApp: activityAppName(retained.app), classification: result.classification };
        }
      }
      lastReminderAt = undefined;
      prune(at, true);
      return snapshot(at);
    },
    observe,
    flush(at = Date.now()): void { advance(at); },
    status(at = Date.now()): ActivityStatus { advance(at); return snapshot(at); },
    startFocus(minutes?: number, at = Date.now()): ActivityStatus {
      advance(at);
      if (!focus && safeClock(at) && at === previousAt) {
        const plannedUntil = at + durationMinutes(minutes, settings.focusMinutes, 240) * M;
        const id = randomUUID();
        insertFocus.run(id, at, plannedUntil, at);
        focus = { id, startedAt: at, plannedUntil, endedAt: null, endReason: null, studyMs: 0, interruptionCount: 0 };
        breakUntil = null;
        overrideUntil = null;
      }
      return snapshot(at);
    },
    endFocus(reason: EndReason = 'stopped', at = Date.now()): ActivityStatus {
      advance(at);
      if (focus && at === previousAt && ['completed','stopped','emergency'].includes(reason)) close(at, reason);
      return snapshot(at);
    },
    startBreak(minutes?: number, at = Date.now()): ActivityStatus {
      advance(at);
      if (focus && at === previousAt) breakUntil = Math.min(focus.plannedUntil, at + durationMinutes(minutes, settings.breakMinutes, 90) * M);
      return snapshot(at);
    },
    endBreak(at = Date.now()): ActivityStatus { advance(at); if (at === previousAt) breakUntil = null; return snapshot(at); },
    override(minutes?: number, at = Date.now()): ActivityStatus {
      advance(at);
      if (focus && settings.intervention === 'focused' && settings.permissions.restrictions && at === previousAt)
        overrideUntil = Math.min(focus.plannedUntil, at + durationMinutes(minutes, 5, 30) * M);
      return snapshot(at);
    },
    recordInterruption(at = Date.now()): void { advance(at); if (at === previousAt) countInterruption(at); },
    analytics,
    summary(period: 'today' | 'week' = 'today', at = Date.now()): ActivitySummary | undefined {
      if (!settings.permissions.personalization || !settings.permissions.shareSummary ||
        (period !== 'today' && period !== 'week')) return;
      const data = analytics(at);
      const days = period === 'week' ? data.week : [data.today];
      const sum = (key: keyof Omit<ActivityDay, 'date'>) => days.reduce((n, day) => n + day[key], 0);
      const toMinutes = (key: keyof Omit<ActivityDay, 'date'>) => Math.round(sum(key) / M);
      const studyMinutes = toMinutes('studyMs');
      return { period, observedMinutes: toMinutes('observedMs'), productiveMinutes: toMinutes('productiveMs'),
        distractingMinutes: toMinutes('distractingMs'), neutralMinutes: toMinutes('neutralMs'), uncertainMinutes: toMinutes('uncertainMs'),
        confirmedFocusMinutes: studyMinutes, switches: sum('switches'), studyMinutes, interruptions: sum('interruptions'),
        goalMinutes: Math.round(data.dailyGoalMs / M) };
    },
    clear(at = Date.now()): ActivityStatus {
      scoped(() => db.exec('DELETE FROM pilot_activity_usage; DELETE FROM pilot_activity_days; DELETE FROM pilot_activity_focus;'));
      pending = null; focus = null; breakUntil = null; overrideUntil = null; lastReminderAt = undefined;
      previousAt = safeClock(at) ? at : undefined; previousUsageId = undefined; lastPrune = undefined;
      return snapshot(at);
    },
  };
  return store;
}

export type PilotActivityStore = ReturnType<typeof createPilotActivityStore>;
