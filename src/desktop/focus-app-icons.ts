import { realpath,stat } from 'node:fs/promises';
import { win32 } from 'node:path';
import type { ActivityPng } from '../core/activity-identity';
import type { ActivityAppChoice } from '../core/pilot-activity-bridge';
import { readWindowsActivityIcon } from './activity-app-icon';
import { pickerAppPath } from './focus-app-picker';

const cache=new Map<string,{until:number;result:Promise<ActivityPng|undefined>}>();
function lookup(value:string){
  const path=pickerAppPath(value);
  if(!path||process.platform!=='win32')return;
  const cached=cache.get(path);
  if(cached&&cached.until>Date.now())return cached.result;
  const result=(async()=>{
    try{
      const resolved=pickerAppPath(await realpath(path));
      if(!resolved||!(await stat(resolved)).isFile())return;
      return readWindowsActivityIcon(win32.basename(resolved),resolved,true);
    }catch{return undefined;}
  })();
  if(cache.size>=512)cache.delete(cache.keys().next().value!);
  cache.set(path,{until:Date.now()+60_000,result});
  return result;
}

export async function focusAppIcons(paths:readonly string[]){
  const output:Array<ActivityPng|undefined>=new Array(paths.length);
  let next=0;
  await Promise.all(Array.from({length:Math.min(6,paths.length)},async()=>{
    while(next<paths.length){
      const index=next++;
      output[index]=await lookup(paths[index]!);
    }
  }));
  return output;
}

export async function withFocusAppIcons(choices:ActivityAppChoice[]){
  const values=await focusAppIcons(choices.map(item=>item.path));
  return choices.map((item,index)=>values[index]?{...item,icon:values[index]}:item);
}
