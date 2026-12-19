import {randomUUID} from 'node:crypto';
import type {FocusBrowser} from './focus-browser';

export function createPrivateSettingsHandoff(timeoutMs=8500){
  type Entry={id:string;expires:number;delivered:boolean;finish:(opened:boolean)=>void};
  const entries=new Map<FocusBrowser,Entry>();
  return {
    request(browser:FocusBrowser){
      if(entries.has(browser))throw Error('Browser settings are already opening.');
      return new Promise<boolean>(resolve=>{
        const current:Entry={id:randomUUID(),expires:Date.now()+timeoutMs,delivered:false,finish};
        function finish(opened:boolean){
          if(entries.get(browser)!==current)return;
          clearTimeout(timer);
          entries.delete(browser);
          resolve(opened);
        }
        const timer=setTimeout(()=>finish(false),timeoutMs);timer.unref();
        entries.set(browser,current);
      });
    },
    has(browser:FocusBrowser){return entries.has(browser);},
    pending(browser:FocusBrowser){
      const entry=entries.get(browser);
      if(!entry||entry.delivered||entry.expires<=Date.now())return;
      entry.delivered=true; // Only one profile receives the action for this click.
      return entry.id;
    },
    confirm(browser:FocusBrowser,id:unknown,opened:unknown){
      const entry=entries.get(browser);
      if(!entry||!entry.delivered||entry.expires<=Date.now()||entry.id!==id||typeof opened!=='boolean')return false;
      entry.finish(opened);
      return true;
    },
    cancel(){for(const entry of entries.values())entry.finish(false);},
  };
}
