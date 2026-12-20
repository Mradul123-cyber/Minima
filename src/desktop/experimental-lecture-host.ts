import {app,BrowserWindow,screen,session} from 'electron';
import {createHash,randomUUID} from 'node:crypto';
import {parseFragment,serialize} from 'parse5';
import type {Lecture,LectureFrame} from '../core/experimental-lecture';

const tags=new Set('main article section header footer div span h1 h2 h3 h4 p br em i strong b small sub sup ul ol li dl dt dd figure figcaption button details summary table thead tbody tr td th svg g defs path circle ellipse rect line polygon polyline text tspan linearGradient radialGradient stop marker clipPath mask title desc'.split(' '));
const attrs=new Set('id class role title lang dir aria-label aria-hidden viewBox width height x y x1 x2 y1 y2 cx cy r rx ry d points fill fill-opacity stroke stroke-width stroke-opacity stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin opacity transform text-anchor dominant-baseline font-size font-weight offset stop-color stop-opacity gradientUnits gradientTransform markerWidth markerHeight refX refY orient marker-end marker-start clip-path mask preserveAspectRatio tabindex hidden type open'.split(' '));
function cleanHtml(html:string){
  const root=parseFragment(html);
  let count=0;
  const clean=(parent:typeof root)=>{
    parent.childNodes=parent.childNodes.filter(node=>{
      if(node.nodeName==='#text')return true;
      if(!('tagName' in node)||!tags.has(node.tagName)||++count>250)return false;
      node.attrs=node.attrs.filter(a=>(attrs.has(a.name)||/^data-[a-z0-9-]{1,30}$/u.test(a.name))&&
        !a.namespace&&a.value.length<=1300&&(!/url\s*\(/iu.test(a.value)||/^url\(#[a-z0-9_-]+\)$/iu.test(a.value)));
      clean(node as unknown as typeof root);
      return true;
    });
  };
  clean(root);
  return serialize(root);
}
const hash=(s:string)=>"'sha256-"+createHash('sha256').update(s).digest('base64')+"'";
const harden=String.raw`
'use strict';
(function(){
 const deny=['fetch','XMLHttpRequest','WebSocket','EventSource','WebTransport','RTCPeerConnection','webkitRTCPeerConnection',
 'RTCDataChannel','Worker','SharedWorker','BroadcastChannel','AudioWorkletNode','open','showOpenFilePicker','showSaveFilePicker',
 'showDirectoryPicker','requestFileSystem','webkitRequestFileSystem','FileReader','indexedDB','caches','localStorage','sessionStorage','Audio','showModalDialog','print','alert','prompt','confirm'];
 for(const k of deny)try{Object.defineProperty(window,k,{value:undefined,writable:false,configurable:false})}catch{}
 for(const k of ['sendBeacon','mediaDevices','serviceWorker','serial','usb','hid','bluetooth','presentation','geolocation','clipboard','storage','gpu','credentials','canShare','share']){
   try{Object.defineProperty(navigator,k,{value:undefined,writable:false,configurable:false});}catch{}
 }
 for(const name of ['dragover','drop','paste','submit'])addEventListener(name,e=>e.preventDefault(),true);
 addEventListener('click',e=>{if(e.target instanceof Element&&e.target.closest('a,area,input,form'))e.preventDefault()},true);
 window.opener=null;
})();
`;
const shell=(theme:'paper'|'chalk')=>theme==='paper'
 ? 'color-scheme:light;color:#152f28;background:#f3efdf;--ink:#152f28;--mint:#176c58;--gold:#92561a;--muted:#4c685d'
 : 'color-scheme:dark;color:#f7f2e6;background:#142e29;--ink:#f7f2e6;--mint:#9be3cd;--gold:#ffda85;--muted:#abc0b7';
function documentFor(lecture:Lecture,theme:'paper'|'chalk'){
  const js=lecture.js;
  const csp="default-src 'none'; script-src "+hash(harden)+' '+hash(js)+
    "; style-src 'unsafe-inline'; img-src 'none'; font-src 'none'; connect-src 'none'; object-src 'none'; base-uri 'none'; frame-src 'none'; child-src 'none'; worker-src 'none'; form-action 'none'; media-src 'none'; manifest-src 'none'";
  return '<!doctype html><html lang="en"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+csp+
    '"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Minima Experimental Lecture</title>'+
    '<style>:root{'+shell(theme)+';font:18px/1.55 system-ui}*{box-sizing:border-box}body{margin:0;padding:clamp(18px,5vw,60px)}'+
    'h1,h2,h3{font-family:Georgia,serif;font-weight:400;line-height:1.13}svg{max-width:100%;height:auto}'+lecture.css+
    '</style><script>'+harden+'</script><body>'+cleanHtml(lecture.html)+'<script>'+js+'</script></body></html>';
}
export function createLectureHost(parent:()=>BrowserWindow|undefined){
  let window:BrowserWindow|undefined;
  let ownerId:string|undefined;
  const partition='minima-lecture-'+randomUUID();
  let initialized=false; let allowedDocument="";
  let busy=false;
  let queued:{id:string;frame:LectureFrame}|undefined;
  let stats={readyMs:0,frames:0,maxFrameMs:0,lastCue:-1};

  function dispose(){
    const w=window;
    window=undefined;ownerId=undefined;queued=undefined;
    if(w&&!w.isDestroyed())w.destroy();
  }
  async function open(id:string, lecture:Lecture, theme:'paper'|'chalk'){
    dispose();
    const custodian=parent();
    if(!custodian||custodian.isDestroyed())throw Error('Board unavailable');
    const isolated=session.fromPartition(partition,{cache:false});
    if(!initialized){
      initialized=true;
      isolated.webRequest.onBeforeRequest((info,cb)=>cb({cancel:info.url!==allowedDocument||info.resourceType!=='mainFrame'}));
      isolated.enableNetworkEmulation({offline:true});
      isolated.setPermissionRequestHandler((_wc,_permission,cb)=>cb(false));
      isolated.setPermissionCheckHandler(()=>false);
      isolated.setDevicePermissionHandler(()=>false);
      isolated.on('will-download',e=>e.preventDefault());
      await isolated.setProxy({mode:'fixed_servers',proxyRules:'http=127.0.0.1:1;https=127.0.0.1:1',proxyBypassRules:'<-loopback>'});
    }
    const {workArea}=screen.getDisplayMatching(custodian.getBounds());
    const width=Math.min(940,workArea.width-40);
    const height=Math.min(700,Math.floor(workArea.height*.76));
    const w=new BrowserWindow({parent:custodian,title:'Minima | Experimental Lecture',width,height,show:false,
      autoHideMenuBar:true,backgroundColor:theme==='paper'?'#f3efdf':'#142e29',
      x:workArea.x+workArea.width-width-16,y:workArea.y+12,
      webPreferences:{session:isolated,sandbox:true,contextIsolation:true,nodeIntegration:false,nodeIntegrationInSubFrames:false,
        nodeIntegrationInWorker:false,webSecurity:true,webviewTag:false,devTools:false,navigateOnDragDrop:false,
        spellcheck:false,backgroundThrottling:false}});
    window=w;ownerId=id;stats={readyMs:0,frames:0,maxFrameMs:0,lastCue:-1};
    const wc=w.webContents;
    wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
    wc.setWindowOpenHandler(()=>({action:'deny'}));
    wc.on('will-navigate',e=>e.preventDefault());
    wc.on('will-frame-navigate',e=>e.preventDefault());
    wc.on('will-redirect',e=>e.preventDefault());
    wc.on('will-attach-webview',e=>e.preventDefault());
    w.on('page-title-updated',e=>e.preventDefault());
    wc.on('render-process-gone',()=>{if(window===w)dispose();});
    w.on('unresponsive',()=>{if(window===w)dispose();});
    w.on('closed',()=>{if(window===w){window=undefined;ownerId=undefined;queued=undefined;}});
    const start=performance.now();
    let watchdog:ReturnType<typeof setTimeout>|undefined;
    try{
      allowedDocument='data:text/html;charset=utf-8,'+encodeURIComponent(documentFor(lecture,theme));
      await Promise.race([
                (async()=>{
          await w.loadURL(allowedDocument);
          if(!(await wc.executeJavaScript('typeof window.renderLecture==="function"')))throw Error('No lecture clock receiver.');
        })(),
        new Promise<never>((_,reject)=>{watchdog=setTimeout(()=>reject(Error('Lecture could not load safely')),4000);}),
      ]);
      stats.readyMs=Math.round(performance.now()-start);
      w.showInactive();
      return {readyMs:stats.readyMs};
    }catch(error){if(window===w)dispose();throw error;}
    finally{clearTimeout(watchdog);allowedDocument="";}
  }
  async function frame(id:string,frame:LectureFrame){
    if(id!==ownerId||!window||window.isDestroyed())return;
    queued={id,frame};
    if(busy)return;
    busy=true;
    try{
      while(queued&&window&&!window.isDestroyed()){
        const job=queued;queued=undefined;
        if(job.id!==ownerId)continue;
        const w:BrowserWindow=window;const start=performance.now();
        let timer:ReturnType<typeof setTimeout>|undefined;
        try{
          // Only the validated numeric UI clock crosses into the guest.
          await Promise.race([
            w.webContents.executeJavaScript('void (typeof window.renderLecture==="function"&&window.renderLecture('+JSON.stringify(job.frame)+'))'),
            new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('Lecture frame timed out')),1800);}),
          ]);
          if(window!==w)continue;
          stats.frames++;
          stats.maxFrameMs=Math.max(stats.maxFrameMs,Math.round(performance.now()-start));
          stats.lastCue=job.frame.cue;
        }catch{if(window===w)dispose();}
        finally{clearTimeout(timer);}
      }
    }finally{busy=false;}
  }
  app.once('before-quit',dispose);
  return {open,frame,dispose,stats:(id:string)=>id===ownerId?{...stats}:undefined};
}
