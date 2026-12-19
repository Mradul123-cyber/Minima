import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {once} from 'node:events';

const scripts = dirname(fileURLToPath(import.meta.url));
const windows = process.env.WINDIR;
if (process.platform !== 'win32' || !windows) throw Error('Run this test on Windows.');
const shell = join(windows,'System32','WindowsPowerShell','v1.0','powershell.exe');
const reg = join(windows,'System32','reg.exe');
const home = tmpdir();
const root = await mkdtemp(join(home,'minima-native-host-'));
const nonce = randomBytes(8).toString('hex');
const hostName = 'com.minima.focus.test_'+nonce;
const extensionId = 'fcochicncnjbmlggbmhnpmdpmchaamjl';
const origin = 'chrome-extension://'+extensionId;
const compiled = join(root,'build','MinimaFocusHost.exe');
const hostDirectory = join(root,'host');
const installed = join(hostDirectory,'MinimaFocusHost.exe');
const endpointFile = join(root,'profile','focus-native-endpoint.json');
const registry = ['Google\\Chrome', 'Microsoft\\Edge'];
function script(name,args=[]){
  const result=spawnSync(shell,['-NoProfile','-NonInteractive','-File',join(scripts,name),...args],
    {encoding:'utf8',windowsHide:true,timeout:20000});
  assert.equal(result.status,0,result.stderr||result.stdout||String(result.error??''));
}
function checkRegistry(expected){
  for(const vendor of registry){
    const result=spawnSync(reg,['query','HKCU\\Software\\'+vendor+'\\NativeMessagingHosts\\'+hostName,'/ve'],{encoding:'utf8',windowsHide:true});
    assert.equal(result.status===0,expected,result.stderr);
    if(expected)assert.ok(result.stdout.includes(join(hostDirectory,'native-host.json')));
  }
}
function frame(payload){
  const body=Buffer.from(JSON.stringify(payload));const prefix=Buffer.alloc(4);
  prefix.writeUInt32LE(body.length);
  return Buffer.concat([prefix,body]);
}
const request=(id,path='hello')=>({id,path,report:{browser:'chrome'}});
let listener, host;
const buffers=[];
let waiting;
async function ask(payload){
  let timer;
  const promise=new Promise((resolve,reject)=>{
    waiting=resolve;
    timer=setTimeout(()=>{waiting=undefined;reject(Error('No native response'));},6000);
  });
  host.stdin.write(payload);
  try {return await promise;} finally {clearTimeout(timer);}
}
async function startEndpoint(serial){
  const pipe='\\\\.\\pipe\\minima-focus-'+nonce+String(serial).padStart(4,'0');
  const secret=randomBytes(32).toString('base64url');
  await writeFile(endpointFile,JSON.stringify({pipe,secret}));
  const server=createServer(socket=>{
    let bytes=Buffer.alloc(0);
    socket.on('data',chunk=>{
      bytes=Buffer.concat([bytes,chunk]);
      if(bytes.length<4||bytes.length<4+bytes.readUInt32LE(0))return;
      const message=JSON.parse(bytes.subarray(4));
      assert.equal(message.origin,origin);
      assert.equal(message.secret,secret);
      assert.deepEqual(Object.keys(message.message).sort(),['id','path','report']);
      socket.end(frame({id:message.message.id,status:200,body:{serial}}));
    });
  });
  server.listen(pipe);
  await once(server,'listening');
  return server;
}
async function stopEndpoint(server) {
  await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
}
try{
  await mkdir(dirname(endpointFile));
  script('Build-FocusHost.ps1',['-OutputFile',compiled]);
  script('Register-FocusHost.ps1',['-HostName',hostName,'-HostExecutable',compiled,'-InstallDirectory',hostDirectory,'-EndpointFile',endpointFile,'-ExtensionIds',extensionId]);
  checkRegistry(true);
  const bad=spawnSync(installed,['chrome-extension://'+'a'.repeat(32)+'/'],{input:frame(request(1)),windowsHide:true,timeout:6000});
  assert.equal(bad.status,1);
  assert.equal(bad.stdout.length,0);
  listener=await startEndpoint(1);
  host=spawn(installed,[origin+'/','--parent-window=0'],{stdio:['pipe','pipe','ignore'],windowsHide:true});
  host.stdout.on('data',chunk=>{
    buffers.push(chunk);
    const bytes=Buffer.concat(buffers);
    if(bytes.length<4||bytes.length<4+bytes.readUInt32LE(0))return;
    assert.equal(bytes.length,4+bytes.readUInt32LE(0));
    buffers.length=0;
    waiting?.(JSON.parse(bytes.subarray(4)));
    waiting=undefined;
  });
  assert.deepEqual(await ask(frame(request(1))),{id:1,status:200,body:{serial:1}});
  assert.deepEqual(await ask(frame(request(2,'invalid'))),{id:2,status:400,body:{block:false}});
  await stopEndpoint(listener); listener=undefined;
  assert.deepEqual(await ask(frame(request(3))),{id:3,status:503,body:{block:false}});
  listener=await startEndpoint(2);
  assert.deepEqual(await ask(frame(request(4,'tab'))),{id:4,status:200,body:{serial:2}});
  host.stdin.end();
  const [exit]=await once(host,'exit');host=undefined;
  assert.equal(exit,0);
  script('Unregister-FocusHost.ps1',['-HostName',hostName,'-InstallDirectory',hostDirectory]);
  checkRegistry(false);
  console.log('Isolated Chrome/Edge registration, untrusted-origin rejection, stdio/pipe exchange, desktop restart/reconnect and cleanup passed.');
} finally{
  if(host){host.stdin.destroy();host.kill();await once(host,'exit').catch(()=>{});}
  if(listener)await stopEndpoint(listener);
  if(dirname(root)===home){
    try{script('Unregister-FocusHost.ps1',['-HostName',hostName,'-InstallDirectory',hostDirectory]);}finally{
      await rm(root,{recursive:true,force:true,maxRetries:6,retryDelay:200});
    }
  }
}
