import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createFocusBrowser} from '../src/desktop/focus-browser';
import {openNativeFocus} from '../src/desktop/focus-native-pipe';
import {nativeCall} from './native-focus-client.mjs';

export async function startFocusBrowser(options:Parameters<typeof createFocusBrowser>[0]&{extensionIds:string[];secret:string;port?:number}){
  const dir=mkdtempSync(join(tmpdir(),'mnf-'));
  const endpoint=join(dir,'e.json');
  const app=createFocusBrowser(options);
  const pipe=await openNativeFocus(endpoint,
    new Map(options.extensionIds.map(id=>['chrome-extension://'+id,new Set(['chrome','edge'])])),
    (origin,{path,report})=>app.handle(origin,path,report));
  return {call:(path:string,report:object,origin:string,key=options.secret)=>
    nativeCall(endpoint,path,report,origin,key===options.secret?undefined:key),
    close(){app.close();pipe.close();rmSync(endpoint,{force:true});rmSync(dir,{recursive:true,force:true});}};
}
