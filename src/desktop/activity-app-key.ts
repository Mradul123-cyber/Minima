import { createHash } from 'node:crypto';
import { win32 } from 'node:path';
import { activityAppLabel } from '../core/activity-identity';
import { validWindowsActivityAppId } from './pilot-activity-native';

// The registry ID and full path stay in memory. The database receives only this opaque key.
export function windowsActivityKey(appId:string|undefined,path:string){
  const identity=validWindowsActivityAppId(appId)?'id:'+appId.toLowerCase():
    /^[A-Za-z]:\\/.test(path)&&!/[\x00-\x1f]/.test(path)?'path:'+win32.normalize(path).toLowerCase():undefined;
  return identity?'win-'+createHash('sha256').update(identity).digest('hex').slice(0,32):undefined;
}
export function windowsActivityHostLabel(target:string,appId?:string){
  if(!['electron.exe','applicationframehost.exe','runtimebroker.exe','msedge_proxy.exe','chrome_proxy.exe'].includes(target)||
    !validWindowsActivityAppId(appId))return;
  const words=appId.split('!')[0]?.split('_')[0]?.split('.').filter(Boolean);
  if(!words?.length)return;
  const name=words.at(-1)?.replace(/([a-z])([A-Z])/gu,'$1 $2');
  if(!name||/^(app|electron|[a-f0-9]{8,})$/i.test(name)||/\d{5,}/.test(name))return;
  return activityAppLabel(name.charAt(0).toUpperCase()+name.slice(1));
}