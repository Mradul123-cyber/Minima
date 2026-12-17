import type { ActivityAnalytics, ActivitySettings, ActivityStatus } from './pilot-activity';
export interface ActivitySnapshot {
  settings: ActivitySettings;
  status: ActivityStatus;
  analytics: ActivityAnalytics;
  sensorOn: boolean;
  browserPairing?: { secret: string; port: number; extensionIds: string[] };
  notice?: string;
  advice?: string;
}
export type ActivityAction = 'start' | 'stop' | 'break' | 'resume' | 'override' | 'emergency' | 'clear';
