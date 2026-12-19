import assert from 'node:assert/strict';
import test from 'node:test';
import { createFocusSiteApprovals, hostsForSiteApproval, SITE_APPROVAL_MS, SITE_APPROVAL_REVIEW_MS } from '../src/desktop/focus-site-permissions';
import { startFocusBrowser } from './focus-transport-fixture';
import { DEFAULT_ACTIVITY_SETTINGS, type ActivitySettings } from '../src/core/pilot-activity';

const origin='chrome-extension://'+'a'.repeat(32), alternate='chrome-extension://'+'b'.repeat(32);
const saved:ActivitySettings={...DEFAULT_ACTIVITY_SETTINGS,permissions:{applications:false,browser:true,sharing:'never'},rules:[
  {id:'one',kind:'site',target:'discord.com',mode:'always'},
  {id:'two',kind:'site',target:'youtube.com',mode:'smart'},
  {id:'three',kind:'app',target:'sample.exe',mode:'always'},
  {id:'four',kind:'site',target:'127.0.0.1',mode:'always'},
]};
test('only saved website rules and exact public hostnames can be included',()=>{
  assert.deepEqual(hostsForSiteApproval(saved,['one','two']),['discord.com','www.youtube.com','youtube.com']);
  assert.equal(hostsForSiteApproval(saved,['three']),undefined);
  assert.equal(hostsForSiteApproval(saved,['four']),undefined);
  assert.equal(hostsForSiteApproval(saved,['not-saved']),undefined);
  assert.equal(hostsForSiteApproval({...saved,excludeSites:['discord.com']},['one']),undefined);
  assert.equal(hostsForSiteApproval({...saved,permissions:{...saved.permissions,browser:false}},['one']),undefined);
});

test('approval matches browser and claimant, accepts only the requested subset, and expires or cancels',()=>{
  let at=10_000,settings=saved;
  const queue=createFocusSiteApprovals(()=>settings,()=>at);
  assert.equal(queue.request('chrome',['one','two']),true);
  assert.deepEqual(queue.handle('edge',origin,{action:'poll'}),{});
  const claim=queue.handle('chrome',origin,{action:'poll'})?.request;
  assert.ok(claim);
  assert.equal(queue.status()?.state,'pending');
  assert.deepEqual(queue.handle('chrome',origin,{action:'poll'}),{request:claim});
  assert.deepEqual(queue.handle('chrome',alternate,{action:'poll'}),{});
  assert.equal(queue.handle('chrome',alternate,{action:'read',id:claim.id}),undefined);
  assert.equal(queue.handle('chrome',origin,{action:'complete',id:claim.id,granted:['not-requested.example']}),undefined);
  assert.deepEqual(queue.handle('chrome',origin,{action:'read',id:claim.id}),{request:claim});
  assert.equal(queue.status()?.state,'confirm');
  assert.equal(queue.status()?.expiresAt,at+SITE_APPROVAL_REVIEW_MS);
  assert.deepEqual(queue.handle('chrome',origin,{action:'poll'}),{});
  assert.deepEqual(queue.handle('chrome',origin,{action:'complete',id:claim.id,granted:['discord.com']}),{});
  assert.deepEqual(queue.status()?.granted,['discord.com']);
  assert.equal(queue.handle('chrome',origin,{action:'complete',id:claim.id,granted:['youtube.com']}),undefined);
  assert.deepEqual(queue.handle('chrome',origin,{action:'complete',id:claim.id,granted:['discord.com']}),{});
  assert.equal(queue.request('chrome',['one']),true);
  at+=SITE_APPROVAL_MS;
  assert.equal(queue.status()?.state,'expired');
  assert.equal(queue.request('chrome',['one']),true);
  settings={...saved,rules:saved.rules.slice(1)};
  assert.deepEqual(queue.handle('chrome',origin,{action:'poll'}),{});
  assert.equal(queue.status()?.state,'expired');
  queue.reset();assert.equal(queue.status(),undefined);
});

test('end-to-end native approval authenticates origin and can work without foreground tracking',async()=>{
  const queue=createFocusSiteApprovals(()=>saved);
  const secret='f'.repeat(42);
  const browser=await startFocusBrowser({port:0,secret,extensionIds:['a'.repeat(32)],getForegroundBrowser:()=>undefined,onVisit:()=>assert.fail('No tracking'),
    shouldBlock:()=>false,sitePermissions:(kind,origin,payload)=>queue.handle(kind,origin,payload)});
  try{
    assert.equal(queue.request('chrome',['one']),true);
    async function call(body:object,from=origin,key=secret){
      const r=await browser.call('site-permissions',{browser:'chrome',...body},from,key);
      return {status:r.status,body:await r.json() as {request?:{id:string;sites:string[]}}};
    }
    assert.equal((await call({action:'poll'},alternate)).status,403);
    assert.equal((await call({action:'poll'},origin,'wrong')).status,403);
    const claim=(await call({action:'poll'})).body.request;
    assert.deepEqual(claim?.sites,['discord.com']);
    assert.equal((await call({action:'read',id:claim?.id})).status,200);
    assert.equal((await call({action:'complete',id:claim?.id,granted:['discord.com']})).status,200);
    assert.equal(queue.status()?.state,'complete');
  }finally{browser.close();}
});
test('closing the approval cancels it, while an open review gets time to finish',()=>{
  let at=10_000, applied=0;
  const queue=createFocusSiteApprovals(()=>saved,()=>at,{onPresent(){},onApproved(){applied++;return 1;}});
  assert.ok(queue.request('chrome',['one']));
  let id=queue.handle('chrome',origin,{action:'poll'})?.request?.id;
  assert.ok(id);
  at+=SITE_APPROVAL_MS-1;
  assert.ok(queue.handle('chrome',origin,{action:'read',id}));
  at+=SITE_APPROVAL_MS+1;
  assert.equal(queue.isActive(),true,'Browser gets a fresh review window after opening');
  assert.equal(queue.handle('edge',origin,{action:'cancel',id}),undefined);
  assert.deepEqual(queue.handle('chrome',origin,{action:'cancel',id}),{});
  assert.equal(queue.status()?.state,'cancelled');
  assert.equal(queue.handle('chrome',origin,{action:'complete',id,granted:['discord.com']}),undefined);
  assert.ok(queue.request('chrome',['one']));
  id=queue.handle('chrome',origin,{action:'poll'})?.request?.id;
  assert.ok(queue.handle('chrome',origin,{action:'read',id}));
  assert.deepEqual(queue.handle('chrome',origin,{action:'complete',id,granted:['discord.com']}),{});
  assert.deepEqual(queue.handle('chrome',origin,{action:'complete',id,granted:['discord.com']}),{});
  assert.equal(applied,1);
});
