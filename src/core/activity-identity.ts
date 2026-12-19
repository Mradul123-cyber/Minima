import { activityAppName, activitySite } from './pilot-activity';

type Identity = readonly [name:string, icon:string];
const appIdentities: Record<string, Identity> = {
  'chrome.exe':['Google Chrome','chrome'], 'msedge.exe':['Microsoft Edge','edge'],
  'firefox.exe':['Firefox','firefox'], 'brave.exe':['Brave','brave'],
  'code.exe':['Visual Studio Code','vscode'], 'code - insiders.exe':['VS Code Insiders','vscode'],
  'discord.exe':['Discord','discord'], 'spotify.exe':['Spotify','spotify'],
  'slack.exe':['Slack','slack'], 'whatsapp.exe':['WhatsApp','whatsapp'], 'telegram.exe':['Telegram','telegram'],
  'zoom.exe':['Zoom','zoom'], 'teams.exe':['Microsoft Teams','teams'], 'ms-teams.exe':['Microsoft Teams','teams'],
  'winword.exe':['Microsoft Word','word'], 'excel.exe':['Microsoft Excel','excel'],
  'powerpnt.exe':['Microsoft PowerPoint','powerpoint'], 'outlook.exe':['Microsoft Outlook','outlook'],
  'olk.exe':['Microsoft Outlook','outlook'],
  'explorer.exe':['File Explorer','folder'], 'notepad.exe':['Notepad','notepad'],
  'calculatorapp.exe':['Calculator','calculator'], 'calc.exe':['Calculator','calculator'],
  'mspaint.exe':['Paint','paint'], 'snippingtool.exe':['Snipping Tool','snip'],
  'obs64.exe':['OBS Studio','obs'], 'vlc.exe':['VLC Media Player','vlc'],
  'steam.exe':['Steam','steam'], 'chrome_proxy.exe':['Chrome App','chrome'],
  'anki.exe':['Anki','anki'], 'geogebra.exe':['GeoGebra','geogebra'],
  'geogebra-classic.exe':['GeoGebra Classic','geogebra'], 'geogebra-classic-6.exe':['GeoGebra Classic','geogebra'],
  'electron.exe':['Electron','electron'], 'searchhost.exe':['Windows Search',''], 'fxsound.exe':['FxSound',''], 'antigravity.exe':['Antigravity',''],
  'minima.exe':['Minima','minima'], 'chatgpt.exe':['ChatGPT','chatgpt'],
};
const siteIdentities: Record<string, Identity> = {
  'youtube.com':['YouTube','youtube'], 'youtu.be':['YouTube','youtube'],
  'google.com':['Google','google'], 'docs.google.com':['Google Docs','docs'],
  'drive.google.com':['Google Drive','drive'], 'mail.google.com':['Gmail','gmail'],
  'classroom.google.com':['Google Classroom','classroom'], 'meet.google.com':['Google Meet','meet'],
  'github.com':['GitHub','github'], 'chatgpt.com':['ChatGPT','chatgpt'],
  'wikipedia.org':['Wikipedia','wikipedia'], 'reddit.com':['Reddit','reddit'],
  'instagram.com':['Instagram','instagram'], 'netflix.com':['Netflix','netflix'],
  'discord.com':['Discord','discord'], 'spotify.com':['Spotify','spotify'],
  'slack.com':['Slack','slack'], 'whatsapp.com':['WhatsApp','whatsapp'],
  'vibrantacademy.com':['Vibrant Academy','vibrant'], 'khanacademy.org':['Khan Academy','khan'],
  'desmos.com':['Desmos','desmos'], 'geogebra.org':['GeoGebra','geogebra'],
  'ocw.mit.edu':['MIT OpenCourseWare','mit'], 'nptel.ac.in':['NPTEL','vibrant'],
  'swayam.gov.in':['SWAYAM','vibrant'],
};
const knownSites = Object.entries(siteIdentities).sort(([a],[b])=>b.length-a.length);
const clean = (value: string) => value.replace(/[\p{Cc}\p{Cf}]/gu,'').trim();

export function activityIdentity(kind:'app'|'site', target:string){
  const resource = clean(target);
  if (kind === 'app') {
    const base = activityAppName(resource);
    const known = Object.hasOwn(appIdentities,base) ? appIdentities[base] : undefined;
    const label=resource.split(/[\\/]/u).at(-1)?.replace(/\.exe$/iu,'').replace(/([a-z])([A-Z])/gu,'$1 $2')
      .replace(/[-_.]+/gu,' ').replace(/(^|\s)\p{L}/gu,c=>c.toUpperCase()).trim();
    return {name:known?.[0] ?? (label || 'Unknown app'),icon:known?.[1] || undefined,resource:base,seed:'app:'+base};
  }
  const site=activitySite(resource);
  const host=site?.host;
  // Match only whole domains, preferring specific products (e.g. Docs over Google).
  const known=host ? knownSites.find(([domain])=>host===domain||host.endsWith('.'+domain))?.[1] : undefined;
  // Do not show URL paths, queries or credentials if legacy data contains them.
  return {name:known?.[0] ?? host ?? 'Unknown website',icon:known?.[1] || undefined,resource:host,seed:'site:'+(host ?? '')};
}
export type ActivityPng = `data:image/png;base64,${string}`;
export function activityPng(value:unknown):ActivityPng|undefined{
  return typeof value==='string'&&value.length<=8192&&/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(value)
    ? value as ActivityPng : undefined;
}
export const activityAppKeyPattern=/^win-[a-f0-9]{32}$/;
export function activityAppKey(value:unknown):string|undefined{
  return typeof value==='string'&&activityAppKeyPattern.test(value)?value:undefined;
}
export function activityAppLabel(value:unknown):string|undefined{
  if(typeof value!=='string'||value.length>100)return;
  return clean(value)||undefined;
}