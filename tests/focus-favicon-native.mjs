import assert from 'node:assert/strict';
import {readFile,writeFile,cp,mkdtemp,rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {basename,dirname,join,resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {deflateSync} from 'node:zlib';
import {chromium} from 'playwright';

// A brand-new Chromium profile navigates only to a local synthetic page. It
// neither links an extension to Minima nor uses the user's browser profile.
function pngChunk(kind,bytes){
  const data=Buffer.concat([Buffer.from(kind),bytes]);
  let crc=0xffffffff;
  for(const byte of data){
    crc^=byte;
    for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  }
  const length=Buffer.alloc(4),tail=Buffer.alloc(4);
  length.writeUInt32BE(bytes.length);
  tail.writeUInt32BE((crc^0xffffffff)>>>0);
  return Buffer.concat([length,data,tail]);
}
const ihdr=Buffer.alloc(13);
ihdr.writeUInt32BE(32,0);ihdr.writeUInt32BE(32,4);ihdr[8]=8;ihdr[9]=6;
const raw=Buffer.alloc((1+4*32)*32);
for(let x=0;x<32;x++)for(let y=0;y<32;y++){
  const i=y*129+1+x*4;
  raw[i]=x*8;raw[i+1]=y*8;raw[i+2]=73;raw[i+3]=255;
}
const favicon=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),pngChunk('IHDR',ihdr),
  pngChunk('IDAT',deflateSync(raw)),pngChunk('IEND',Buffer.alloc(0))]);
const server=createServer((request,response)=>{
  if(request.url==='/logo.png')response.writeHead(200,{'Content-Type':'image/png'}).end(favicon);
  else response.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html><link rel="icon" href="/logo.png"><title>Isolated favicon test</title>');
});
const temp=await mkdtemp(join(tmpdir(),'minima-native-favicon-'));
const addon=join(temp,'extension');
let context;
try{
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const pageUrl='http://127.0.0.1:'+server.address().port+'/lesson';
  await cp(new URL('../browser-extension/',import.meta.url),addon,{recursive:true});
  const manifestPath=join(addon,'manifest.json');
  const manifest=JSON.parse(await readFile(manifestPath,'utf8'));
  // Auto-grant in this throwaway profile so the test remains non-interactive.
  manifest.permissions.push('favicon','tabs');
  manifest.optional_permissions=manifest.optional_permissions.filter(permission=>!['favicon','tabs'].includes(permission));
  await writeFile(manifestPath,JSON.stringify(manifest));
  context=await chromium.launchPersistentContext(join(temp,'profile'),{
    channel:'chromium', headless:true,
    ...(process.env.MINIMA_TEST_CHROME&&{executablePath:process.env.MINIMA_TEST_CHROME}),
    args:['--disable-extensions-except='+addon,'--load-extension='+addon,'--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  });
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker',{timeout:10_000});
  const page=context.pages()[0]??await context.newPage();
  await page.goto(pageUrl);
  const fallback=await worker.evaluate(()=>readCachedFavicon('https://minima-favicon-probe.invalid/'));
  if(!fallback)console.log('Native favicon diagnostic:',await worker.evaluate(async()=>{
    const url=new URL(chrome.runtime.getURL('/_favicon/'));
    url.searchParams.set('pageUrl','https://minima-favicon-probe.invalid/');
    url.searchParams.set('size','32');
    const response=await fetch(url,{redirect:'error'});
    return {status:response.status,type:response.type,mime:response.headers.get('Content-Type'),
      length:response.headers.get('Content-Length'),first:[...new Uint8Array((await response.arrayBuffer()).slice(0,24))]};
  }));
  assert.match(fallback,/^data:image\/png;base64,[A-Za-z0-9+/=]+$/);
  let png;
  for(let i=0;i<30;i++){
    png=await worker.evaluate(url=>readCachedFavicon(url),pageUrl);
    if(png&&png!==fallback)break;
    await sleep(200);
  }
  assert.ok(png&&png!==fallback,'Browser must return the page icon, not the default icon');
  assert.ok(png.length<=8192);
  console.log('Native Chromium returned and distinguished the offline PNG favicon for the local synthetic site.');
} finally {
  await context?.close();
  server.close();
  if(dirname(resolve(temp))===resolve(tmpdir())&&basename(temp).startsWith('minima-native-favicon-')){
    await rm(temp,{recursive:true,force:true,maxRetries:4,retryDelay:250});
  }
}
