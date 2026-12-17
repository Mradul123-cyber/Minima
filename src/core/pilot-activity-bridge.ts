import type { ActivityAnalytics,ActivitySettings,ActivityStatus } from './pilot-activity';
export interface ActivitySnapshot {
  settings:ActivitySettings;
  status:ActivityStatus;
  analytics:ActivityAnalytics;
  sensorOn:boolean;
  browserPairing?:{port:number;extensionIds:string[]};
  intervention?:{target:string;kind:'app'|'site';action:'remind'|'block';at:number};
  smartYoutube?:{classification:'productive'|'distracting'|'uncertain'};
  notice?:string;
  advice?:string;
}
export type ActivityAction='clear'|'revoke'|'resume'|{kind:'override';minutes:number}|{kind:'correct';classification:'productive'|'distracting'};
