import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { win32 } from 'node:path';
import { app,nativeImage } from 'electron';
import { activityPng, type ActivityPng } from '../core/activity-identity';

export function standardWindowsActivityIconPath(target:string){
  const root=process.env.SystemRoot??'C:\\Windows';
  switch(target){
    case 'antigravity.exe': return process.env.LOCALAPPDATA?win32.join(process.env.LOCALAPPDATA,'Programs','Antigravity','Antigravity.exe'):undefined;
    case 'fxsound.exe': return process.env.ProgramFiles?win32.join(process.env.ProgramFiles,'FxSound LLC','FxSound','FxSound.exe'):undefined;
    case 'explorer.exe': return win32.join(root,'explorer.exe');
    case 'searchhost.exe': return win32.join(root,'SystemApps','MicrosoftWindows.Client.CBS_cw5n1h2txyewy','SearchHost.exe');
    case 'electron.exe': return win32.basename(process.execPath).toLowerCase()===target?process.execPath:undefined;
    default: return undefined;
  }
}

// Only call with a path obtained from Windows foreground process inspection or the fixed list above.
export async function readWindowsActivityIcon(target:string,path:string,requireEmbedded=false):Promise<ActivityPng|undefined>{
  if(process.platform!=='win32'||!/^([A-Z]:\\)/i.test(path)||/[\x00-\x1f]/.test(path)||
    win32.basename(path).toLowerCase()!==target||!target.endsWith('.exe'))return;
  try{
    if(requireEmbedded&&!hasEmbeddedIcon(path))return;
    const icon=await app.getFileIcon(path,{size:'normal'});
    if(icon.isEmpty())return;
    return activityPng(icon.resize({width:32,height:32,quality:'best'}).toDataURL());
  }catch{return undefined;}
}
type RegisteredTarget='chatgpt.exe'|'snippingtool.exe';
const packagedTargets=new Set<string>(['chatgpt.exe','snippingtool.exe']);
export const prefersInstalledArtwork=(target:string)=>target==='searchhost.exe'||packagedTargets.has(target);

// Ask the local Windows shell only for these known package registrations. No paths
// from the renderer or activity history are passed to PowerShell.
const packageQuery=`
$ErrorActionPreference='Stop'
$ns=(New-Object -ComObject Shell.Application).Namespace('shell:AppsFolder')
$out=@{}
if($ns){
  foreach($item in $ns.Items()){
    $key=switch -Regex ($item.Path){
      '^Microsoft\\.ScreenSketch_8wekyb3d8bbwe!App$' {'snippingtool.exe'; break}
      '^OpenAI\\.[A-Za-z0-9.]+_2p2nqsd0c76g0!App$' {if($item.Name -eq 'ChatGPT'){'chatgpt.exe'}; break}
    }
    if(!$key){continue}
    $root=$item.ExtendedProperty('System.AppUserModel.PackageInstallPath')
    $logo=$item.ExtendedProperty('System.Tile.SmallLogoPath')
    if($root -and $logo){$out[$key]=@{root=$root;logo=$logo}}
  }
}
ConvertTo-Json -InputObject $out -Compress
`;

type PackageArtwork={root:string;logo:string};
let registrationQuery:Promise<Partial<Record<RegisteredTarget,PackageArtwork>>>|undefined;
function registeredAppLogos(){
  return registrationQuery??=new Promise(resolve=>{
    const exe=win32.join(process.env.SystemRoot??'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
    execFile(exe,['-NoProfile','-NonInteractive','-Command',packageQuery],{windowsHide:true,timeout:7000,maxBuffer:16_384},(error,stdout)=>{
      if(error){resolve({});return;}
      try{resolve(JSON.parse(stdout) as Partial<Record<RegisteredTarget,PackageArtwork>>);}catch{resolve({});}
    });
  });
}
async function artworkFile(path:string):Promise<ActivityPng|undefined>{
  try{
    const stat=await fs.stat(path);
    if(!stat.isFile()||stat.size>512_000)return;
    const image=nativeImage.createFromPath(path);
    if(image.isEmpty())return;
    return activityPng(image.resize({width:32,height:32,quality:'best'}).toDataURL());
  }catch{return undefined;}
}
export async function readInstalledActivityArtwork(target:string):Promise<ActivityPng|undefined>{
  if(process.platform!=='win32')return;
  if(target==='searchhost.exe'){
    return artworkFile(win32.join(process.env.SystemRoot??'C:\\Windows','SystemApps','MicrosoftWindows.Client.CBS_cw5n1h2txyewy',
      'Cortana.UI','Assets','HCBlack_Search_TraySearchBox_Glyph_100.png'));
  }
  if(!packagedTargets.has(target))return;
  const registration=(await registeredAppLogos())[target as RegisteredTarget];
  if(!registration||typeof registration.root!=='string'||typeof registration.logo!=='string')return;
  const packageRoot=win32.resolve(registration.root);
  const installedRoot=win32.join(process.env.ProgramFiles??'C:\\Program Files','WindowsApps')+'\\';
  if(!packageRoot.toLowerCase().startsWith(installedRoot.toLowerCase())||win32.isAbsolute(registration.logo)||!registration.logo.toLowerCase().endsWith('.png'))return;
  const path=win32.resolve(packageRoot,registration.logo);
  if(!path.toLowerCase().startsWith(packageRoot.toLowerCase()+'\\'))return;
  const stem=path.slice(0,-4);
  for(const candidate of [stem+'.targetsize-32_altform-unplated.png',stem+'.targetsize-32_altform-lightunplated.png',
    stem+'.targetsize-24_altform-unplated.png',stem+'.targetsize-24_altform-lightunplated.png',path,stem+'.scale-200.png']){
    const icon=await artworkFile(candidate);
    if(icon)return icon;
  }
}
let countIconGroups:((path:string,index:number,large:null,small:null,count:number)=>number)|undefined;
function hasEmbeddedIcon(path:string){
  try{
    if(!countIconGroups){
      const ffi=createRequire(__filename)('koffi') as typeof import('koffi');
      const shell=ffi.load(win32.join(process.env.SystemRoot??'C:\\Windows','System32','shell32.dll'));
      countIconGroups=shell.func('uint32_t __stdcall ExtractIconExW(const char16_t *file,int32_t index,void *large,void *small,uint32_t count)');
    }
    const groups=countIconGroups(path,-1,null,null,0);
    return groups>0&&groups!==0xffffffff;
  }catch{return false;}
}