import { z } from 'zod';

export const activityClassification = z.enum(['productive', 'distracting', 'neutral', 'uncertain']);
export type ActivityClassification = z.infer<typeof activityClassification>;
export const activityPermissionsSchema = z.strictObject({
  applications: z.boolean(), browser: z.boolean(), restrictions: z.boolean(), reminders: z.boolean(),
  personalization: z.boolean(), shareSummary: z.boolean(),
});
const minute = z.number().int().min(0).max(1439);
const short = z.string().trim().min(1).max(250);
const schedule = z.strictObject({
  days: z.array(z.number().int().min(0).max(6)).min(1).max(7), startMinute: minute, endMinute: minute,
}).refine(s => s.startMinute !== s.endMinute, 'A schedule needs a nonzero duration');
const activityRule = z.strictObject({
  id: z.string().trim().min(1).max(64), kind: z.enum(['app', 'site']), target: short,
  classification: activityClassification, restriction: z.enum(['allow', 'restrict', 'none']),
});
export const activitySettingsSchema = z.strictObject({
  mode: z.enum(['disabled', 'continuous', 'scheduled', 'study-only']),
  intervention: z.enum(['passive', 'gentle', 'focused', 'strict']),
  permissions: activityPermissionsSchema,
  schedules: z.array(schedule).max(24), rules: z.array(activityRule).max(200),
  excludeApps: z.array(short).max(200), excludeSites: z.array(short).max(200),
  retentionDays: z.number().int().min(1).max(90),
  focusMinutes: z.number().int().min(1).max(240), breakMinutes: z.number().int().min(1).max(90),
  reminderCooldownMinutes: z.number().int().min(1).max(120), dailyGoalMinutes: z.number().int().min(0).max(1440),
}).refine(s => new Set(s.rules.map(r => r.id)).size === s.rules.length, 'Activity rule IDs must be unique');
export type ActivitySettings = z.infer<typeof activitySettingsSchema>;
export const DEFAULT_ACTIVITY_SETTINGS: ActivitySettings = {
  mode: 'disabled', intervention: 'passive',
  permissions: { applications: false, browser: false, restrictions: false, reminders: false, personalization: false, shareSummary: false },
  schedules: [], rules: [], excludeApps: [], excludeSites: [], retentionDays: 14,
  focusMinutes: 25, breakMinutes: 5, reminderCooldownMinutes: 10, dailyGoalMinutes: 0,
};
export const activityObservationSchema = z.strictObject({
  at: z.number().int().min(0).max(8_640_000_000_000_000),
  kind: z.enum(['app', 'site', 'idle', 'unknown']), target: short.optional(), app: short.optional(),
  private: z.boolean().optional(),
});
export type ActivityObservation = z.infer<typeof activityObservationSchema>;
export type EndReason = 'completed' | 'stopped' | 'emergency';
export type FocusSession = {
  id: string; startedAt: number; plannedUntil: number; endedAt: number | null; endReason: EndReason | null;
  studyMs: number; interruptionCount: number;
};
export type ActivityStatus = {
  monitoring: boolean; focus: FocusSession | null; breakUntil: number | null; overrideUntil: number | null;
};
export type ActivityPolicyDecision = {
  record: boolean; classification: ActivityClassification | 'idle';
  action: 'none' | 'remind' | 'block'; reason: string; ruleId?: string;
};
export type ActivityDay = {
  date: string; observedMs: number; productiveMs: number; distractingMs: number;
  neutralMs: number; uncertainMs: number; idleMs: number; studyMs: number; interruptions: number; switches: number;
};
export type ActivityUsage = { kind: 'app' | 'site'; target: string; durationMs: number; classification: ActivityClassification };
export type ActivityAnalytics = { today: ActivityDay; week: ActivityDay[]; usage: ActivityUsage[];
  focusSessions: FocusSession[]; dailyGoalMs: number; status: ActivityStatus };
export type ActivitySummary = { period:'today'|'week'; observedMinutes:number; productiveMinutes:number; distractingMinutes:number;
  neutralMinutes:number; uncertainMinutes:number; confirmedFocusMinutes:number; switches:number;
  studyMinutes:number; interruptions:number; goalMinutes:number };

const appName = (input?: string) => (input ?? '').split(/[\\/]/u).at(-1)?.trim().toLowerCase() ?? '';
export const activityAppName = appName;

export function activitySite(input?: string): { host: string; route: string } | undefined {
  if (!input) return;
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//iu.test(input) ? input : 'https://' + input.trim());
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return;
    const host = url.hostname.toLowerCase().replace(/^www\./u, '').replace(/\.$/u, '');
    if (!host || !/^[a-z0-9.-]+$/u.test(host) || !host.includes('.')) return;
    return { host, route: url.pathname.replace(/\/+$/u, '') || '/' };
  } catch { return; }
}

export function activitySiteMatches(ruleTarget: string, eventTarget: string, exactHost = false): boolean {
  const wanted = activitySite(ruleTarget), found = activitySite(eventTarget);
  if (!wanted || !found) return false;
  return (found.host === wanted.host || (!exactHost && found.host.endsWith('.' + wanted.host))) &&
    (wanted.route === '/' || found.route === wanted.route || found.route.startsWith(wanted.route + '/'));
}

export function activeSchedule(settings: ActivitySettings, at: number): boolean {
  const local = new Date(at), day = local.getDay(), previous = (day + 6) % 7;
  const minuteOfDay = local.getHours() * 60 + local.getMinutes();
  return settings.schedules.some(s => s.startMinute < s.endMinute
    ? s.days.includes(day) && minuteOfDay >= s.startMinute && minuteOfDay < s.endMinute
    : (s.days.includes(day) && minuteOfDay >= s.startMinute) ||
      (s.days.includes(previous) && minuteOfDay < s.endMinute));
}

export function activityMonitoring(settings: ActivitySettings, at: number, focus: FocusSession | null): boolean {
  if (!settings.permissions.applications && !settings.permissions.browser) return false;
  return settings.mode === 'continuous' || settings.mode === 'scheduled' && activeSchedule(settings, at) ||
    settings.mode === 'study-only' && !!focus && at >= focus.startedAt && at < focus.plannedUntil && focus.endedAt === null;
}

export function activityDisplayTarget(event: ActivityObservation): string | undefined {
  if (event.kind === 'app') return appName(event.target) || undefined;
  if (event.kind === 'site') return activitySite(event.target)?.host;
}

export function decideActivity(settings: ActivitySettings, event: ActivityObservation, status: ActivityStatus,
  lastReminderAt?: number): ActivityPolicyDecision {
  const notObserved = (reason: string): ActivityPolicyDecision => ({
    record: false, classification: 'uncertain', action: 'none', reason,
  });
  if (event.private) return notObserved('private');
  if (!status.monitoring) return notObserved('monitoring-disabled');
  if (event.kind === 'unknown') return notObserved('unknown');
  if (event.kind === 'idle') return { record: true, classification: 'idle', action: 'none', reason: 'idle-not-distraction' };
  if (event.kind === 'app' && !settings.permissions.applications ||
      event.kind === 'site' && !settings.permissions.browser) return notObserved('permission-disabled');
  const display = activityDisplayTarget(event);
  if (!display || !event.target) return notObserved('invalid-target');
  const associatedApp = event.kind === 'app' ? display : appName(event.app);
  if (associatedApp && settings.excludeApps.some(item => appName(item) === associatedApp) ||
    event.kind === 'site' && settings.excludeSites.some(item => activitySiteMatches(item, event.target ?? '')))
    return notObserved('excluded');

  const matches = settings.rules.filter(rule => rule.kind === event.kind && (rule.kind === 'app'
    ? appName(rule.target) === display : activitySiteMatches(rule.target, event.target ?? '', rule.restriction === 'restrict')));
  // A narrower context wins; a matching explicit allow always wins over restriction.
  matches.sort((a, b) => b.target.length - a.target.length);
  const rule = matches[0];
  const allowed = rule?.restriction === 'allow' || matches.some(item => item.restriction === 'allow' && item.target.length === rule?.target.length);
  const classification = rule?.classification ?? 'uncertain';
  const base = { record: true, classification, ...(rule && { ruleId: rule.id }) };
  if (classification !== 'distracting' || settings.intervention === 'passive' || allowed)
    return { ...base, action: 'none', reason: allowed ? 'allowed' : 'observed' };
  const now = event.at;
  if ((status.breakUntil ?? 0) > now || (status.overrideUntil ?? 0) > now)
    return { ...base, action: 'none', reason: 'break-or-override' };
  const focused = !!status.focus && now >= status.focus.startedAt && now < status.focus.plannedUntil && status.focus.endedAt === null;
  if (focused && rule?.restriction === 'restrict' && settings.permissions.restrictions &&
    (settings.intervention === 'focused' || settings.intervention === 'strict'))
    return { ...base, action: 'block', reason: 'selected-distraction' };
  if (settings.permissions.reminders && (lastReminderAt === undefined ||
    now - lastReminderAt >= settings.reminderCooldownMinutes * 60_000))
    return { ...base, action: 'remind', reason: 'distraction-reminder' };
  return { ...base, action: 'none', reason: 'notification-disabled-or-cooled' };
}
