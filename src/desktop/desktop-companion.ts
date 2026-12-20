import { app, BrowserWindow, ipcMain, Menu, nativeTheme, screen, type IpcMainInvokeEvent } from 'electron';
import { fit, GOKU, GOKU_SHAPE, PANEL, panelNear, roundedShape, type Point, type Rect } from '../core/companion-geometry';
import { DOCK_DRAFT_LIMIT, type CompanionState } from '../core/desktop-companion';
import type { StudioPrefs } from '../core/studio-settings';
import { openNativeDictation } from './pilot-dictation';

export function startDesktopCompanion(options: {
  preload: string; renderer: string; devUrl?: string; openBoard: (draft?: string) => void;
  getPreferences: () => Pick<StudioPrefs,'showCompanion'|'companionSize'>;
}) {
  const primary = screen.getPrimaryDisplay().workArea;
  const scales = {small:.8,medium:1,large:1.2};
  let prefs=options.getPreferences();
  const size=()=>({width:Math.round(GOKU.width*scales[prefs.companionSize]),height:Math.round(GOKU.height*scales[prefs.companionSize])});
  let paused=false;
  let dockOpen = false;
  let dockReady = false;
  let dark = nativeTheme.shouldUseDarkColors;
  let faceLeft = false;
  let draft = '';
  let quitting = false;
  let boardOpen = false;
  let orbReady = false;
  let drag: { origin: Point; bounds: Rect; started: number; moved: boolean; timer: NodeJS.Timeout } | undefined;
  const shapeSupported = process.platform === 'win32' || process.platform === 'linux';

  function makeWindow(title: string, bounds: Rect, focusable: boolean) {
    const win = new BrowserWindow({
      ...bounds, title, show:false, frame:false, transparent:true, backgroundColor:'#00000000',
      alwaysOnTop:true, skipTaskbar:true, focusable, resizable:false, maximizable:false,
      minimizable:false, fullscreenable:false, hasShadow:false,
      webPreferences: { preload:options.preload, partition:'minima-companion', sandbox:true,
        contextIsolation:true, nodeIntegration:false, webSecurity:true, devTools:false,
        backgroundThrottling:false },
    });
    win.webContents.setWindowOpenHandler(() => ({action:'deny'}));
    win.webContents.on('will-navigate',event => event.preventDefault());
    win.webContents.on('will-attach-webview',event => event.preventDefault());
    win.webContents.session.setPermissionRequestHandler((_contents,_permission,done) => done(false));
    win.webContents.session.setPermissionCheckHandler(() => false);
    return win;
  }
  const orb = makeWindow('Minima Goku',fit({x:primary.x+28,y:primary.y+primary.height-size().height-24},size(),primary),true);
  const dock = makeWindow('Minima Dock',panelNear(orb.getBounds(),PANEL,primary),true);
  function state(): CompanionState { return { open:dockOpen, faceLeft, dark }; }
  function notify() {
    for (const win of [orb,dock]) if(!win.isDestroyed())win.webContents.send('minima-companion:state',state());
  }
  function positionDock() {
    if (orb.isDestroyed() || dock.isDestroyed()) return;
    const bounds=orb.getBounds();
    const target=panelNear(bounds,PANEL,screen.getDisplayMatching(bounds).workArea);
    const nextFace=dockOpen&&target.x+target.width/2 < bounds.x+bounds.width/2;
    dock.setBounds(target);
    if(shapeSupported) {
      dock.setShape(roundedShape(target,18));
      orb.setShape(GOKU_SHAPE.map(r=>{
        const rx=nextFace?GOKU.width-r.x-r.width:r.x;
        const x=Math.floor(rx*bounds.width/GOKU.width),y=Math.floor(r.y*bounds.height/GOKU.height);
        return {x,y,width:Math.ceil((rx+r.width)*bounds.width/GOKU.width)-x,height:Math.ceil((r.y+r.height)*bounds.height/GOKU.height)-y};
      }));
    }
    faceLeft=nextFace;
    notify();
  }
  function hideDock() {
    dockOpen=false;
    if(!dock.isDestroyed())dock.hide();
    positionDock();
  }
  function showDock() {
    if (boardOpen || !prefs.showCompanion || paused || dock.isDestroyed()) return;
    dockOpen=true;
    positionDock();
    if(dockReady){dock.show();dock.focus();}
  }
  function revealCompanion() {
    if (quitting || boardOpen || orb.isDestroyed()) return;
    prefs=options.getPreferences();
    if (!prefs.showCompanion || paused) {
      hideDock();
      orb.hide();
      return;
    }
    const b=orb.getBounds();
    const next=size();
    const anchor={x:b.x,y:b.y+b.height-next.height};
    orb.setBounds(fit(anchor,next,screen.getDisplayMatching(b).workArea));
    positionDock();
    if(orbReady)orb.showInactive();
  }
  function resume() {
    paused=false;
    revealCompanion();
  }
  orb.webContents.on('context-menu',()=>{
    if(boardOpen || paused || !prefs.showCompanion || quitting)return;
    Menu.buildFromTemplate([{label:'Hide Goku',click:()=>{
      paused=true;
      hideDock();
      orb.hide();
    }}]).popup({window:orb});
  });
  function setBoardOpen(open: boolean) {
    boardOpen=open;
    if (quitting || orb.isDestroyed()) return;
    if (open) {
      finishDrag(true);
      hideDock();
      orb.hide();
    } else revealCompanion();
  }
  function showBoard() {
    const question=draft;
    hideDock();
    options.openBoard(question);
    draft='';
    if(!dock.isDestroyed())dock.webContents.send('minima-companion:draft-cleared');
  }
  function activate() {
    if (boardOpen || !options.getPreferences().showCompanion) showBoard();
    else resume();
  }
  function click() {
    if(dockOpen)showBoard();
    else showDock();
  }
  function tickDrag() {
    if (!drag || orb.isDestroyed()) return;
    if (Date.now()-drag.started>60_000) {finishDrag(true);return;}
    const cursor=screen.getCursorScreenPoint();
    const dx=cursor.x-drag.origin.x,dy=cursor.y-drag.origin.y;
    if(!drag.moved&&Math.hypot(dx,dy)<5)return;
    drag.moved=true;
    const point={x:drag.bounds.x+dx,y:drag.bounds.y+dy};
    const b=fit(point,size(),screen.getDisplayNearestPoint(cursor).workArea);
    const now=orb.getBounds();
    if (b.x!==now.x||b.y!==now.y){orb.setBounds(b);positionDock();}
  }
  function finishDrag(cancel: boolean) {
    if (!drag) return;
    if (!cancel)tickDrag();
    if (!drag) return;
    const moved=drag.moved;
    clearInterval(drag.timer);
    drag=undefined;
    if(!cancel&&!moved)click();
  }
  function authorized(e: IpcMainInvokeEvent, win: BrowserWindow) {
    return !win.isDestroyed() && e.sender===win.webContents && e.senderFrame===win.webContents.mainFrame;
  }
  function check(e: IpcMainInvokeEvent, win: BrowserWindow) {
    if(!authorized(e,win))throw new Error('Unauthorized companion window');
  }
  function readDraft(value: unknown) {
    if(typeof value!=='string'||value.length>DOCK_DRAFT_LIMIT)throw new Error('Invalid dock draft');
    return value;
  }
  ipcMain.handle('minima-companion:state', e => {
    if(!authorized(e,orb)&&!authorized(e,dock))throw new Error('Unauthorized companion window');
    return state();
  });
  ipcMain.handle('minima-companion:click',e=>{check(e,orb);click();});
  ipcMain.handle('minima-companion:drag-start',e=>{
    check(e,orb);
    if(drag)return;
    drag={origin:screen.getCursorScreenPoint(),bounds:orb.getBounds(),started:Date.now(),moved:false,timer:setInterval(tickDrag,16)};
  });
  ipcMain.handle('minima-companion:drag-end',(e,cancel:unknown)=>{check(e,orb);finishDrag(cancel!==false);});
  ipcMain.handle('minima-companion:dismiss',e=>{check(e,dock);hideDock();});
  ipcMain.handle('minima-companion:save-draft',(e,value:unknown)=>{check(e,dock);if(dockOpen)draft=readDraft(value);});
  ipcMain.handle('minima-companion:open-board',(e,value:unknown)=>{
    check(e,dock);if(!dockOpen)return;
    draft=readDraft(value);
    showBoard();
  });
  ipcMain.handle('minima-companion:dictate',e=>{check(e,dock);return openNativeDictation(dock);});
  const updateTheme=()=>{dark=nativeTheme.shouldUseDarkColors;notify();};
  nativeTheme.on('updated',updateTheme);
  const relocate=()=>{
    if(orb.isDestroyed())return;
    const b=orb.getBounds();
    orb.setBounds(fit(b,size(),screen.getDisplayMatching(b).workArea));
    positionDock();
  };
  screen.on('display-metrics-changed',relocate);
  screen.on('display-removed',relocate);
  orb.once('ready-to-show',()=>{
    orbReady=true;
    positionDock();
    revealCompanion();
  });
  dock.once('ready-to-show',()=>{
    dockReady=true;
    if(dockOpen&&!quitting){dock.show();dock.focus();}
  });
  orb.on('close',e=>{if(!quitting){e.preventDefault();showBoard();}});
  dock.on('close',e=>{if(!quitting){e.preventDefault();hideDock();}});
  app.once('before-quit',()=>{
    quitting=true;
    finishDrag(true);
    nativeTheme.off('updated',updateTheme);
    screen.off('display-metrics-changed',relocate);
    screen.off('display-removed',relocate);
  });
  function load(win: BrowserWindow,view: string) {
    if(!options.devUrl)return win.loadFile(options.renderer,{query:{view}});
    const url = new URL(options.devUrl);
    url.searchParams.set('view',view);
    return win.loadURL(url.toString());
  }
  void Promise.all([load(orb,'minima-goku'),load(dock,'minima-dock')]).catch(()=>{
    if(!quitting)options.openBoard();
  });
  return {openBoard:showBoard,setBoardOpen,resume,activate};
}
