import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { win32 } from 'node:path';
import { catalogWindows } from '../core/activity-classification-catalog';

type Match = NonNullable<ReturnType<typeof catalogWindows>>;
type Scan = () => Promise<unknown>;

const sharedExe = /^(?:chrome(?:_proxy)?|msedge(?:_proxy)?|firefox|brave(?:_proxy)?|opera(?:_gx)?|vivaldi|iexplore|electron|javaw?|javaws|javac|node|pythonw?|rundll32|cmd|conhost|runtimebroker|applicationframehost|explorer|wscript|cscript|mshta|shellexperiencehost|taskhostw?|dllhost|dotnet)\.exe$/iu;
const forbidden = /[:<>"|?*\u0000-\u001f]/u;
const packageId = /^[a-z0-9.-]+_[a-z0-9]+![a-z0-9.-]+$/iu;

export function classificationAppPath(value: string) {
  if (!/^[a-z]:[\\/]/iu.test(value) || value.length > 250 || forbidden.test(value.slice(2))
    || value.split(/[\\/]/u).some(part => /[. ]$/u.test(part))) return;
  const path = win32.normalize(value).toLowerCase();
  if (path.endsWith('.exe') && !sharedExe.test(win32.basename(path))
    && !/^[a-z]:\\windows\\/u.test(path)) return path;
}

// Names must come from verified shortcuts/installed packages, never descriptions or a window title.
export function resolveFocusClassifications(value: unknown, match: (name: string) => Match | undefined = catalogWindows) {
  if (!Array.isArray(value)) return new Map<string, Match>();
  const idsByName = new Map<string, Set<string>>();
  const matchesById = new Map<string, Map<string, Match>>();
  for (const row of value) {
    if (!row || typeof row.name !== 'string' || row.name.length > 160 || /[\p{Cc}\p{Cf}]/u.test(row.name)) continue;
    const name = row.name.trim().replace(/\s+/gu, ' ').toLowerCase();
    if (!name) continue;
    const path = typeof row.path === 'string' ? classificationAppPath(row.path) : undefined;
    const packageKey = typeof row.appId === 'string' && packageId.test(row.appId) ? row.appId.toLowerCase() : undefined;
    const id = packageKey ? 'package:' + packageKey : path;
    // An unsupported/shared executable with the same label is still an ambiguity.
    const ambiguousPath = typeof row.path === 'string' && /^[a-z]:[\\/]/iu.test(row.path)
      ? 'unsupported:' + win32.normalize(row.path).toLowerCase() : undefined;
    const candidate = id ?? ambiguousPath;
    if (!candidate) continue;
    const ids = idsByName.get(name) ?? new Set<string>();
    ids.add(candidate);idsByName.set(name, ids);
    if (!id) continue;
    const entry = match(name);
    if (!entry) continue;
    const matches = matchesById.get(id) ?? new Map<string, Match>();
    matches.set(name, entry);matchesById.set(id, matches);
  }
  const resolved = new Map<string, Match>();
  for (const [id, matches] of matchesById) {
    const entries = [...matches.values()];
    const entry = entries[0];
    if (entry && entries.every(result => result.id === entry.id && result.classification === entry.classification)
      && [...matches.keys()].every(name => idsByName.get(name)?.size === 1)) resolved.set(id, entry);
  }
  return resolved;
}

async function installedApps(): Promise<unknown> {
  if (process.platform !== 'win32') return [];
  const script = [
    '$ErrorActionPreference = "SilentlyContinue"',
    '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
    '$runner = New-Object -ComObject WScript.Shell',
    '$roots = @([Environment]::GetFolderPath("Programs"), [Environment]::GetFolderPath("CommonPrograms"))',
    '$packages = @{}',
    'Get-AppxPackage | ForEach-Object { if ($_.PackageFamilyName) { $packages[$_.PackageFamilyName] = $true } }',
    '$items = @(',
    '  foreach ($root in $roots) {',
    '    if (!$root -or !$runner) { continue }',
    '    Get-ChildItem -LiteralPath $root -Filter "*.lnk" -File -Recurse | Select-Object -First 1000 | ForEach-Object {',
    '      $link = $runner.CreateShortcut($_.FullName)',
    '      if ($link.TargetPath -and $link.TargetPath -like "*.exe") { @{ path = $link.TargetPath; name = $_.BaseName } }',
    '    }',
    '  }',
    '  Get-StartApps | Select-Object -First 1500 | ForEach-Object {',
    '    if ($_.AppID -and $_.AppID.Contains("!") -and $packages.ContainsKey(($_.AppID -split "!", 2)[0])) {',
    '      @{ appId = $_.AppID; name = $_.Name }',
    '    }',
    '  }',
    ')',
    'ConvertTo-Json -InputObject $items -Compress',
  ].join('\n');
  const ps = win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const rows = await new Promise<Array<{path?:string;appId?:string;name?:string}>>((resolve,reject) => {
    execFile(ps,['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],
      {windowsHide:true,timeout:15_000,maxBuffer:2*1024*1024}, (error,stdout) => {
        if (error) { reject(error);return; }
        try {
          const decoded:unknown=JSON.parse(stdout);
          resolve(Array.isArray(decoded) ? decoded : []);
        } catch (e) { reject(e); }
      });
  });
  const verified = [];
  for (const row of rows) {
    if (!row || typeof row.name !== 'string') continue;
    if (typeof row.appId === 'string' && packageId.test(row.appId)) {verified.push(row);continue;}
    if (typeof row.path !== 'string' || !/^[a-z]:[\\/]/iu.test(row.path)
      || forbidden.test(row.path.slice(2)) || row.path.split(/[\\/]/u).some(part => /[. ]$/u.test(part))) continue;
    if (await stat(row.path).then(info=>info.isFile(),()=>false)) verified.push(row);
  }
  return verified;
}

export function createFocusClassificationApps(scan: Scan = installedApps, now = Date.now) {
  let matches = new Map<string, Match>();
  let pending: Promise<void> | undefined;
  let nextScan = 0;
  let revision = 0;
  return {
    refresh() {
      if (pending) return pending;
      if (now() < nextScan) return Promise.resolve();
      const stamp = revision;
      const request = Promise.resolve().then(scan).then(rows => {
        if (stamp !== revision) return;
        matches = resolveFocusClassifications(rows);nextScan = now()+60_000;
      }, () => {
        if (stamp !== revision) return;
        matches.clear();nextScan = now()+15_000;
      }).finally(() => {if(pending===request)pending=undefined;});
      pending=request;
      return request;
    },
    clear() {revision++;matches.clear();nextScan=0;},
    get(path: string, appId?:string) {
      if (appId && packageId.test(appId)) return matches.get('package:' + appId.toLowerCase());
      const key = classificationAppPath(path);
      return key ? matches.get(key) : undefined;
    },
    entries() {
      return [...matches].filter(([identity])=>!identity.startsWith('package:'))
        .map(([path,entry])=>({path,...entry}));
    },
  };
}
