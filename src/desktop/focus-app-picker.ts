import { execFile } from 'node:child_process';
import { access } from 'node:fs/promises';
import { win32 } from 'node:path';
import { activityIdentity } from '../core/activity-identity';
import type { ActivityAppChoice } from '../core/pilot-activity-bridge';
import { normalizeRestrictableExe } from './activity-restrictions';

// Read shortcut metadata and visible process metadata only. Never launch a shortcut or use its arguments.
const discovery = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$runner = New-Object -ComObject WScript.Shell
$roots = @([Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('CommonPrograms'))
$items = @(
  foreach ($root in $roots) {
    if (!$root -or !$runner) { continue }
    Get-ChildItem -LiteralPath $root -Filter '*.lnk' -File -Recurse | Select-Object -First 1000 | ForEach-Object {
      $link = $runner.CreateShortcut($_.FullName)
      if ($link.TargetPath) { @{ path = $link.TargetPath; name = $_.BaseName } }
    }
  }
  Get-Process | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object {
    if ($_.Path) { @{ path = $_.Path; name = $_.Description } }
  }
)
ConvertTo-Json -InputObject $items -Compress
`;

export function pickerAppPath(value: string) {
  if(value.length>250||value.split(/[\\/]/u).some(part=>part==='..'))return;
  const path=normalizeRestrictableExe(value);
  // Chrome and Edge are monitored through their active sites, not as apps.
  if(!path||['chrome.exe','msedge.exe','chrome_proxy.exe','msedge_proxy.exe'].includes(win32.basename(path)))return;
  return path;
}

export function appChoices(value: unknown): ActivityAppChoice[] {
  if(!Array.isArray(value))return [];
  const found=new Map<string,ActivityAppChoice>();
  for(const row of value){
    if(!row||typeof row.path!=='string')continue;
    const path=pickerAppPath(row.path);
    if(!path||found.has(path))continue;
    const name=typeof row.name==='string'?row.name.replace(/[\p{Cc}\p{Cf}]/gu,'').trim().slice(0,100):'';
    found.set(path,{path,name:name||activityIdentity('app',row.path).name});
  }
  return [...found.values()].sort((a,b)=>a.name.localeCompare(b.name)||a.path.localeCompare(b.path));
}

let pending:Promise<ActivityAppChoice[]>|undefined;
export function discoverFocusApps(){
  if(process.platform!=='win32')return Promise.resolve([]);
  if(!pending)pending=new Promise<ActivityAppChoice[]>((resolve,reject)=>{
    const exe=win32.join(process.env.SystemRoot??'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
    execFile(exe,['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(discovery,'utf16le').toString('base64')],
      {windowsHide:true,timeout:12_000,maxBuffer:2*1024*1024},(error,stdout)=>{
        if(error){reject(Error('Could not read installed apps'));return;}
        let choices:ActivityAppChoice[];
        try{choices=appChoices(JSON.parse(stdout));}catch{reject(Error('Could not read installed apps'));return;}
        void Promise.all(choices.map(async choice=>{
          try{await access(choice.path);return choice;}catch{return undefined;}
        })).then(values=>resolve(values.filter((choice):choice is ActivityAppChoice=>!!choice)));
      });
  }).finally(()=>{pending=undefined;});
  return pending;
}
