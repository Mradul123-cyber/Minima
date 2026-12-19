import { BrowserWindow, screen } from 'electron';
import type { Rectangle } from 'electron';
import view from './focus-clock-view.html?raw';

export type FocusClockReading = {since:number;deadline:number;interval:number;sound:boolean;alarmUntil?:number;mode?:'daily'};
const size=170;
const clamp=(n:number,min:number,max:number)=>Math.min(Math.max(min,n),Math.max(min,max));

export function createFocusClockWindow(){
  let window:BrowserWindow|undefined, position:Rectangle|undefined, ready=false;
  let reading:FocusClockReading|undefined, signature='';
  function bounds():Rectangle {
    const area=position?screen.getDisplayMatching(position).workArea:screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    return {x:clamp(position?.x??area.x+area.width-size-48,area.x,area.x+area.width-size),
      y:clamp(position?.y??area.y+area.height-size-12,area.y,area.y+area.height-size),width:size,height:size};
  }
  function refresh(){
    const win=window, state=reading;
    if(!win||win.isDestroyed()||!ready)return;
    const key=JSON.stringify(state??null);
    if(key!==signature){
      signature=key;
      win.webContents.setAudioMuted(!(state?.sound||state?.alarmUntil&&state.alarmUntil>Date.now()));
      void win.webContents.executeJavaScript('window.setFocusClock?.('+key+')')
        .then(()=>{if(window===win&&reading){
          if(!win.isVisible()){win.setBounds(bounds());win.showInactive();}
          if(!win.isAlwaysOnTop())win.setAlwaysOnTop(true,'floating');
        }}).catch(()=>{signature='';});
    }
    if(!state&&win.isVisible())win.hide();
  }
  function open(){
    const win=new BrowserWindow({...bounds(),title:'Minima distraction clock',show:false,frame:false,transparent:true,
      thickFrame:false,hasShadow:false,resizable:false,minimizable:false,maximizable:false,fullscreenable:false,
      focusable:false,alwaysOnTop:true,skipTaskbar:true,
      webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,autoplayPolicy:'no-user-gesture-required'}});
    window=win;
    win.webContents.setAudioMuted(true);
    win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    win.webContents.on('will-navigate',e=>e.preventDefault());
    win.on('moved',()=>{if(!win.isDestroyed()){position=win.getBounds();const next=bounds();
      if(next.x!==position.x||next.y!==position.y)win.setBounds(next);}});
    win.on('closed',()=>{if(window===win){window=undefined;ready=false;signature='';}});
    void win.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(view))
      .then(()=>{if(window===win){ready=true;refresh();}})
      .catch(()=>{if(!win.isDestroyed())win.destroy();});
  }
  return {
    show(next?:FocusClockReading){
      reading=next;
      if(next&&!window){open();return;}
      refresh();
    },
    destroy(){reading=undefined;window?.destroy();},
  };
}
