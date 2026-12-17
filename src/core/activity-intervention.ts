export type ReminderKind = 'distraction' | 'resume' | 'revision' | 'goal' | 'break';
export type ActivityReminder = { kind: ReminderKind; text: string };
type ActivityClassification = 'productive' | 'distracting' | 'neutral' | 'uncertain';
export type InterventionInput = {
  now: number;
  mode: 'passive' | 'gentle' | 'focused' | 'strict';
  focusActive: boolean;
  onBreak: boolean;
  observing: boolean;
  remindersAllowed: boolean;
  restrictionsAllowed: boolean;
  foreground?: {
    key: string;
    classification: ActivityClassification;
    idle: boolean;
    excluded?: boolean;
    authorizedRestriction?: boolean;
    override?: boolean;
  };
  suggestion?: { kind: Exclude<ReminderKind, 'distraction'>; text: string };
};
type InterventionDecision = { restrict: boolean; reminder?: ActivityReminder };

export function createActivityIntervention(options: {
  reminderCooldownMs?: number; distractionGraceMs?: number; restrictionCooldownMs?: number;
} = {}) {
  const reminderCooldown = Math.max(60_000, options.reminderCooldownMs ?? 10 * 60_000);
  const distractionGrace = Math.max(1000, options.distractionGraceMs ?? 20_000);
  const restrictionCooldown = Math.max(1000, options.restrictionCooldownMs ?? 3000);
  let seenAt = 0;
  let key: string | undefined;
  let lastTime = 0;
  let lastReminder = -Infinity;
  let lastRestriction = -Infinity;
  let lastDistractionNotice: string | undefined;

  function reset() {
    key = undefined;
    seenAt = 0;
    lastTime = 0;
    lastReminder = -Infinity;
    lastRestriction = -Infinity;
    lastDistractionNotice = undefined;
  }

  function evaluate(input: InterventionInput): InterventionDecision {
    const { now, foreground } = input;
    if (!Number.isFinite(now) || now < 0) return { restrict: false };
    if (now < lastTime) {
      reset();
      lastReminder = now;
      lastRestriction = now;
    }
    lastTime = now;
    if (!input.observing || input.mode === 'passive' || input.onBreak || foreground?.idle || foreground?.excluded) {
      key = undefined;
      lastDistractionNotice = undefined;
      return { restrict: false };
    }
    const distracting = foreground?.classification === 'distracting' && !foreground.override;
    const newKey = distracting ? foreground.key : undefined;
    if (newKey !== key) {
      key = newKey;
      seenAt = now;
      lastDistractionNotice = undefined;
    }
    const restrict = Boolean(distracting && foreground.authorizedRestriction && input.focusActive
      && input.restrictionsAllowed && (input.mode === 'focused' || input.mode === 'strict')
      && now - lastRestriction >= restrictionCooldown);
    if (restrict) lastRestriction = now;

    if (!input.remindersAllowed || now - lastReminder < reminderCooldown || restrict) return { restrict };
    if (distracting && newKey !== lastDistractionNotice && now - seenAt >= distractionGrace) {
      lastDistractionNotice = newKey;
      lastReminder = now;
      return { restrict, reminder: { kind: 'distraction', text: 'Ready to get back to what you were working on?' } };
    }
    const suggestion = input.suggestion;
    const message = suggestion?.text.trim();
    if (suggestion && message && message.length <= 240 && foreground?.classification === 'productive') {
      lastReminder = now;
      return { restrict, reminder: { kind: suggestion.kind, text: message } };
    }
    return { restrict };
  }

  return { evaluate, reset };
}
