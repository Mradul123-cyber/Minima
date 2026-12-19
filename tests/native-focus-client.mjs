import {createConnection} from 'node:net';
import {readFileSync} from 'node:fs';

let id=0;
export async function nativeCall(endpoint,path,report,origin,secretOverride){
  const {pipe,secret}=JSON.parse(readFileSync(endpoint,'utf8'));
  const message={id:++id,path,report};
  const payload=Buffer.from(JSON.stringify({origin,secret:secretOverride??secret,message}));
  const header=Buffer.alloc(4);header.writeUInt32LE(payload.length);
  return new Promise((resolve,reject)=>{
    const socket=createConnection(pipe);
    socket.on('error',reject);
    socket.setTimeout(3000,()=>socket.destroy(Error('Native focus response timed out')));
    socket.once('connect',()=>socket.write(Buffer.concat([header,payload])));
    const chunks=[];
    socket.on('data',chunk=>chunks.push(chunk));
    socket.on('end',()=>{
      try{
        const output=Buffer.concat(chunks);
        if(output.length<4||output.readUInt32LE(0)!==output.length-4)throw Error('Invalid native focus response frame');
        const data=JSON.parse(output.subarray(4).toString('utf8'));
        if(data.id!==message.id)throw Error('Native focus request ID did not match');
        resolve(new Response(JSON.stringify(data.body),{status:data.status}));
      }catch(error){reject(error);}
    });
  });
}
