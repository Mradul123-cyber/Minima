import type { ActivityPng } from './activity-identity';
import type { ActivityClassification,ActivityAnalytics,ActivitySettings,ActivityStatus } from './pilot-activity';
export type ActivityAppChoice={name:string;path:string;icon?:ActivityPng};
export type ActivitySiteApprovalBrowser='chrome'|'edge';
export type ActivitySiteApprovalStatus={
  state:'pending'|'confirm'|'complete'|'expired'|'cancelled';
  expiresAt?:number;
  browser?:ActivitySiteApprovalBrowser;
  sites:string[];
  granted?:string[];
  rulesAdded?:number;
  rulesRequested?:number;
};
export type ActivityClassificationEdit={kind:'site'|'app';target:string;appKey?:string;classification:ActivityClassification};
export type PendingClassificationSite=ActivitySettings['rules'][number]&{kind:'site'};
export interface ActivitySnapshot {
  settings:ActivitySettings;
  status:ActivityStatus;
  analytics:ActivityAnalytics;
  sensorOn:boolean;
  strictBudget?:{remainingMs:number;passwordSet:boolean;unlockAt?:number};
  appIcons?:Record<string,ActivityPng>;
  siteIcons?:Record<string,ActivityPng>;
  sitePermissionRequest?:ActivitySiteApprovalStatus;
  classificationLabels?:Record<string,ActivityClassification>;
  pendingClassificationSites?:PendingClassificationSite[];
  browserConnection?:{available:boolean;development:boolean;installable:ActivitySiteApprovalBrowser[];privateBrowsers?:ActivitySiteApprovalBrowser[];savedPrivateBrowsers?:ActivitySiteApprovalBrowser[];installedBrowsers?:ActivitySiteApprovalBrowser[];approvedBrowsers?:ActivitySiteApprovalBrowser[];pendingRemovals?:ActivitySiteApprovalBrowser[];privateSetup?:ActivitySiteApprovalBrowser[];chrome:'connected'|'needs-access'|'offline';edge:'connected'|'needs-access'|'offline'};
  intervention?:{target:string;kind:'app'|'site';action:'remind'|'block';at:number};
  smartYoutube?:{classification:'productive'|'distracting'|'uncertain'};
  notice?:string;
  advice?:string;
}
export type ActivityAction='clear'|'revoke'|'resume'|'strict-unlock-start'|'strict-unlock-cancel'|{kind:'strict-enable'|'strict-set-password'|'strict-unlock-confirm';password:string}|{kind:'correct';classification:'productive'|'distracting'};
