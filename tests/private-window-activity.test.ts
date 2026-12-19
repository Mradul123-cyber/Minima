import assert from 'node:assert/strict';
import {test} from 'node:test';
import {activitySettingsSchema,DEFAULT_ACTIVITY_SETTINGS,privateWebsiteAllowed} from '../src/core/pilot-activity';
import {focusBrowserRelease,DEV_FOCUS_ID} from '../src/desktop/focus-browser-release';
import {createFocusBrowser,type BrowserVisit} from '../src/desktop/focus-browser';

test('private website activity uses browser approval and active website monitoring and respects Minima’s independent pause',()=>{
  const settings=activitySettingsSchema.parse({...DEFAULT_ACTIVITY_SETTINGS,enabled:true,permissions:{applications:true,browser:true,sharing:'ask'}});
  assert.equal(privateWebsiteAllowed(settings,false,true),false);
  assert.equal(privateWebsiteAllowed(settings,true,false),false);
  assert.equal(privateWebsiteAllowed(settings,true,true),true);
  settings.permissions.privateWeb=false;
  assert.equal(privateWebsiteAllowed(settings,true,true),false);
  assert.equal(settings.permissions.browser,true);
  settings.permissions.privateWeb=true;
  assert.equal(privateWebsiteAllowed(settings,true,true),true);
  settings.permissions.browser=false;
  assert.equal(privateWebsiteAllowed(settings,true,true),false);
});

test('private permission links target the exact trusted extension in each browser',()=>{
  const dev=focusBrowserRelease(false,'empty-path');
  assert.deepEqual(dev.extensionDetails,{chrome:'chrome://extensions/?id='+DEV_FOCUS_ID,edge:'edge://extensions/?id='+DEV_FOCUS_ID});
  assert.deepEqual(focusBrowserRelease(true,'no-release-config').extensionDetails,{});
});

test('private tabs use the normal policy when authorized, but cannot reuse normal grants or approve sites',()=>{
  const visits:Array<BrowserVisit|null>=[];
  let approvals=0;
  const endpoint=createFocusBrowser({getForegroundBrowser:()=> 'chrome.exe',onVisit:visit=>visits.push(visit),
    shouldBlock:()=>true,wantsFavicon:()=>true, onFavicon:()=>true,
    sitePermissions:()=>{approvals++;return {};},
  });
  const origin='chrome-extension://'+'a'.repeat(32);
  const base={browser:'chrome',domain:'example.com',category:'other',canBlock:true};
  try{
    const call=(path:string,payload:object)=>endpoint.handle(origin,path,{browser:'chrome',...payload});
    const regular=call('tab',base).body as {block:boolean;overrideKey:string};
    const incognito=call('tab',{...base,private:true}).body as {block:boolean;overrideKey:string};
    assert.equal(regular.block,true);
    assert.equal(incognito.block,true);
    assert.notEqual(regular.overrideKey,incognito.overrideKey);
    assert.equal(visits.filter(Boolean).length,2);
    assert.equal(visits.length,2);
    assert.equal(call('correct',{key:incognito.overrideKey}).status,403);
    assert.equal(call('site-permissions',{private:true,action:'poll'}).status,403);
    assert.equal(approvals,0);
    assert.equal(call('site-permissions',{action:'poll'}).status,200);
    assert.equal(approvals,1);
  }finally{endpoint.close();}
});
