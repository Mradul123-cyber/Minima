import {randomBytes,timingSafeEqual} from 'node:crypto';
import {renameSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:net';
import type {Socket} from 'node:net';
import {randomUUID} from 'node:crypto';

const MAX_FRAME=16_384;
const knownPaths=new Set(['hello','tab','correct','favicon','site-permissions','private-settings']);
export type FocusRequest={id:number;path:string;report:Record<string,unknown>};
export type FocusReply={status:number;body:unknown};
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);

export async function openNativeFocus(endpoint:string,origins:ReadonlyMap<string,ReadonlySet<string>>,
  dispatch:(origin:string,request:FocusRequest)=>FocusReply){
  const name='minima-focus-'+randomBytes(20).toString('hex');
  const pipe=process.platform==='win32'?'\\\\.\\pipe\\'+name:endpoint+'.sock';
  const secret=randomBytes(32).toString('base64url');
  const expected=Buffer.from(secret);
  const peers=new Set<Socket>();
  const server=createServer(socket=>{
    if(peers.size>=24){socket.destroy();return;}
    peers.add(socket);
    socket.on('close',()=>peers.delete(socket));
    socket.on('error',()=>socket.destroy());
    socket.setTimeout(2300,()=>socket.destroy());
    let buffer:Buffer=Buffer.alloc(0);
    socket.on('data',(data:Buffer)=>{
      if(buffer.length+data.length>MAX_FRAME+4){socket.destroy();return;}
      buffer=Buffer.concat([buffer,data]);
      if(buffer.length<4)return;
      const len=buffer.readUInt32LE(0);
      if(!len||len>MAX_FRAME){socket.destroy();return;}
      if(buffer.length<len+4)return;
      socket.removeAllListeners('data');
      let id=0;
      let result:FocusReply={status:403,body:{block:false}};
      try{
        if(buffer.length!==len+4)throw Error('Unexpected frame');
        const raw:unknown=JSON.parse(buffer.subarray(4).toString('utf8'));
        if(!object(raw)||!object(raw.message))throw Error('Invalid envelope');
        const req=raw.message;
        if(typeof req.id!=='number'||!Number.isSafeInteger(req.id)||req.id<1)throw Error('Invalid message id');
        id=req.id;
        if(typeof raw.secret==='string'&&raw.secret.length===secret.length&&typeof raw.origin==='string'&&
          typeof req.path==='string'&&knownPaths.has(req.path)&&object(req.report)&&
          typeof req.report.browser==='string'&&origins.get(raw.origin)?.has(req.report.browser)){
          const supplied=Buffer.from(raw.secret);
          if(supplied.length===expected.length&&timingSafeEqual(supplied,expected))
            result=dispatch(raw.origin,{id,path:req.path,report:req.report});
        }
      }catch{result={status:400,body:{block:false}};}
      const payload=Buffer.from(JSON.stringify({id,...result})), header=Buffer.alloc(4);
      header.writeUInt32LE(payload.length);
      socket.end(Buffer.concat([header,payload]));
    });
  });
  await new Promise<void>((resolve,reject)=>{
    server.once('error',reject);
    server.listen(pipe,()=>{server.removeListener('error',reject);resolve();});
  });
  server.on('error',()=>{/* Existing caller requests time out and fail open. */});
  const temp=endpoint+'.'+randomUUID()+'.tmp';
  try{
    writeFileSync(temp,JSON.stringify({pipe,secret}),{mode:0o600,flag:'wx'});
    renameSync(temp,endpoint);
  }catch(error){server.close();rmSync(temp,{force:true});throw error;}
  return {close(){
    // The single desktop instance owns this rendezvous file.
    try{rmSync(endpoint,{force:true});}catch{/* A stale endpoint is unusable once the random pipe closes. */}
    for(const peer of peers)peer.destroy();
    server.close();
  }};
}
