import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classificationAppPath, createFocusClassificationApps, resolveFocusClassifications } from '../src/desktop/focus-classification-apps';

const discord='C:\\Program Files\\Discord\\Discord.exe';
const otherDiscord='D:\\Portable\\Discord.exe';
const chrome='C:\\Program Files\\Google\\Chrome\\chrome.exe';
const steam='C:\\Program Files\\Steam\\Steam.exe';
const kik='C:\\Games\\Kick.exe';

test('verified app identity matches the exact installed display name, not path or title fragments', () => {
  const matches=resolveFocusClassifications([
    {path:discord,name:'  DISCORD \t PTB  '.replace('\t',' ')},
    {path:steam,name:'Steam Manager'},
    {path:kik,name:'Completely Different'},
    {path:chrome,name:'Discord Canary'},
    {path:'C:\\Games\\Electron.exe',name:'Minecraft'},
    {path:'C:\\Games\\javaw.exe',name:'Minecraft Launcher'},
  ]);
  assert.equal(matches.get(discord.toLowerCase())?.id,'discord');
  assert.equal(matches.get(discord.toLowerCase())?.classification,'distracting');
  assert.equal(matches.size,1);
  assert.equal(classificationAppPath('\\\\server\\steam.exe'),undefined);
  assert.equal(classificationAppPath('C:\\Somewhere\\..\\Steam.exe'),undefined);
});

test('ambiguous install labels and conflicting aliases cannot assign a distraction', () => {
  assert.equal(resolveFocusClassifications([
    {path:discord,name:'Discord'},{path:otherDiscord,name:'Discord'},{path:steam,name:'Steam'},
  ]).size,1);
  assert.equal(resolveFocusClassifications([
    {path:discord,name:'Discord'},{path:discord,name:'Steam'},
  ]).size,0);
  assert.equal(resolveFocusClassifications([
    {path:discord,name:'Discord'},{path:chrome,name:'Discord'},
  ]).size,0);
  assert.equal(resolveFocusClassifications([
    {path:discord,name:'Discord'},{path:discord.toLowerCase(),name:'Discord'},
  ]).size,1);
});

test('installed package labels bind to package ID, never to a shared process',async()=>{
  const appId='Discord.Example_abc123!App';
  const apps=createFocusClassificationApps(async()=>[{appId,name:'Discord'}]);
  await apps.refresh();
  assert.equal(apps.get('C:\\Windows\\ApplicationFrameHost.exe',appId.toUpperCase())?.id,'discord');
  assert.equal(apps.get('C:\\Windows\\ApplicationFrameHost.exe'),undefined);
  assert.equal(apps.get(discord,'Discord.Example_def456!App'),undefined);
  assert.deepEqual(apps.entries(),[]);
});

test('app scans coalesce, expire, and discard an in-flight result after clear',async()=>{
  let time=0, calls=0;
  let finish:(rows:unknown)=>void=()=>{};
  const apps=createFocusClassificationApps(()=>{
    calls++;
    return new Promise(resolve=>{finish=resolve;});
  },()=>time);
  const first=apps.refresh();
  assert.equal(first,apps.refresh());
  await Promise.resolve();
  finish([{path:discord,name:'Discord'}]);
  await first;
  assert.equal(apps.entries().length,1);
  await apps.refresh();
  assert.equal(calls,1);
  time+=60_000;
  const pending=apps.refresh();
  await Promise.resolve();
  assert.equal(calls,2);
  apps.clear();
  finish([{path:discord,name:'Discord'}]);
  await pending;
  assert.equal(apps.entries().length,0);
});
