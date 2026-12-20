import { app, dialog, Menu, nativeImage, Tray } from 'electron';
import { mkdirSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { installAskDot } from './ask-dot';
import { startDesktopCompanion } from './desktop-companion';
import { studioDefaults } from '../core/studio-settings';
import { createKnowledgeMemory } from './knowledge-memory';
import { seedKnowledgeFolders } from './knowledge-folders';

const NAME = 'Minima Board';
const preload = join(__dirname, '../preload/index.cjs');
const renderer = join(__dirname, '../renderer/index.html');
const trayPng = 'iVBORw0KGgoAAAANSUhEUgAAABgAAAAYCAYAAADgdz34AAAAjElEQVR4nN2TSwqAMAxEew/P4t6LeUoP04IgiCaTyacgFrLq9L3Qpq19YS3b2qWaAi2ReeEuSRROSbJwKKmCqxLmUD/2s6wMFGiAC44k9z21ewnwhFuZ1zWhoHSQyagCreNIBj6wdd9Mxpwga2KszLQ/IP6FqfB/CColIrxKAuFZCQWPSlxwVpaCVq0BVLrHrEvKH3UAAAAASUVORK5CYII=';
let tray: Tray | undefined;
let database: DatabaseSync | undefined;
let openBoard: ReturnType<typeof installAskDot> | undefined;

let companion: ReturnType<typeof startDesktopCompanion> | undefined;
function open() {
  if(companion)companion.openBoard();
  else openBoard?.();
}

function activate() {
  if(companion)companion.activate();
  else openBoard?.();
}

function localDevUrl(): string | undefined {
  if (app.isPackaged || !process.env.ELECTRON_RENDERER_URL) return undefined;
  const url = new URL(process.env.ELECTRON_RENDERER_URL);
  if (url.origin !== 'http://127.0.0.1:5190' || url.username || url.password) {
    throw Error('Minima Board only loads its trusted loopback development server.');
  }
  return url.href;
}

function start() {
  if (process.platform === 'win32') app.setAppUserModelId('app.minima.board');
  Menu.setApplicationMenu(null);
  const db = new DatabaseSync(join(app.getPath('userData'), 'board-knowledge.sqlite'));
  database = db;
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000;');
  seedKnowledgeFolders(db);
  const knowledge = createKnowledgeMemory(db);

  const icon = nativeImage.createFromBuffer(Buffer.from(trayPng, 'base64'));
  tray = new Tray(icon);
  tray.setToolTip(NAME);
  const devUrl = localDevUrl();
  openBoard = installAskDot(preload, renderer, devUrl, () => knowledge, (active) => {
    tray?.setToolTip(active ? NAME + ' | Activity monitoring on' : NAME);
  }, true, open => companion?.setBoardOpen(open));
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open private board', click: open },
    { label: 'Show Goku', click: () => companion?.resume() },
    { label: 'Disable blocking', click: () => openBoard?.disableBlocking() },
    { type: 'separator' },
    { label: 'Quit '+NAME, click: () => app.quit() },
  ]));
  tray.on('click', activate);
  openBoard.startBackground();
  const getPreferences=()=>openBoard?.companionPrefs()??studioDefaults;
  companion = startDesktopCompanion({preload,renderer,devUrl,getPreferences,openBoard:draft=>openBoard?.(draft)});
  if(!getPreferences().showCompanion)open();
}

app.setName(NAME);
const requestedTestProfile = !app.isPackaged ? process.env.MINIMA_TEST_PROFILE : undefined;
const profile = requestedTestProfile && isAbsolute(requestedTestProfile)
  ? requestedTestProfile : join(app.getPath('appData'), NAME);
mkdirSync(profile, { recursive: true });
app.setPath('userData', profile);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', activate);
  app.on('activate', activate);
  // The tray remains available when the private board closes.
  app.on('window-all-closed', () => {});
  app.on('will-quit', () => {
    tray?.destroy();
    database?.close();
  });
  void app.whenReady().then(start).catch(() => {
    dialog.showErrorBox(NAME, 'Minima Board could not start. Check that its local profile is writable.');
    app.quit();
  });
}
