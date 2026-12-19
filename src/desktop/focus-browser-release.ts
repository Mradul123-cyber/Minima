import {spawn} from 'node:child_process';
import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import type {FocusBrowser} from './focus-browser';
export const DEV_FOCUS_ID='fcochicncnjbmlggbmhnpmdpmchaamjl';

export function focusBrowserRelease(packaged:boolean,resourcesPath:string){
  const origins=new Map<string,Set<string>>();
  const storeLinks:Partial<Record<FocusBrowser,string>>={};
  const extensionDetails:Partial<Record<FocusBrowser,string>>={};
  function add(id:string,browser:FocusBrowser){
    const origin='chrome-extension://'+id;
    const supported=origins.get(origin)??new Set<string>();
    supported.add(browser);
    origins.set(origin,supported);
    extensionDetails[browser]=browser+'://extensions/?id='+id;
  }
  if(!packaged){add(DEV_FOCUS_ID,'chrome');add(DEV_FOCUS_ID,'edge');return {origins,storeLinks,extensionDetails};}
  try{
    const value=JSON.parse(readFileSync(join(resourcesPath,'focus-extension-release.json'),'utf8')) as Record<string,unknown>;
    for(const browser of ['chrome','edge'] as const){
      const id=value[browser];
      if(typeof id!=='string'||!/^[a-p]{32}$/u.test(id)||id===DEV_FOCUS_ID)continue;
      add(id,browser);
      storeLinks[browser]=browser==='chrome'?'https://chromewebstore.google.com/detail/'+id:'https://microsoftedge.microsoft.com/addons/detail/'+id;
    }
  }catch{/* Unconfigured distributions never trust arbitrary or development extension IDs. */}
  return {origins,storeLinks,extensionDetails};
}

export function installedFocusBrowser(browser:FocusBrowser){
  const part=browser==='chrome'?['Google','Chrome','Application','chrome.exe']:['Microsoft','Edge','Application','msedge.exe'];
  const root=[process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA]
    .find(base=>base&&existsSync(join(base,...part)));
  return process.platform==='win32'&&root?join(root,...part):undefined;
}

export async function openFocusBrowserPage(browser:FocusBrowser,url?:string){
  const exe=installedFocusBrowser(browser);
  if(!exe)throw Error('This browser is not installed in a standard Windows location.');
  await new Promise<void>((resolve,reject)=>{
    const child=spawn(exe,url?[url]:[],{stdio:'ignore',detached:true});
    child.once('error',reject);
    child.once('spawn',()=>{child.unref();resolve();});
  });
}
