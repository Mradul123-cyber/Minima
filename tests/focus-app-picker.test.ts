import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appChoices } from '../src/desktop/focus-app-picker';
import { DEFAULT_ACTIVITY_SETTINGS,decideActivity } from '../src/core/pilot-activity';

test('app discovery collapses duplicate paths but retains distinct installations',()=>{
  const primary='C:\\Games\\A\\Game.exe',secondary='C:\\Games\\B\\Game.exe';
  assert.deepEqual(appChoices([
    {path:primary,name:'Game Deluxe'}, {path:primary.toLowerCase(),name:'game'},
    {path:secondary,name:'Game Classic'}, {path:'C:\\Windows\\explorer.exe',name:'Explorer'},
    {path:'C:\\Apps\\chrome.exe',name:'Chrome'}, {path:'C:\\Apps\\x.url',name:'Web'},
    {path:'\\\\server\\file.exe',name:'Remote'},
  ]),[{path:secondary.toLowerCase(),name:'Game Classic'},{path:primary.toLowerCase(),name:'Game Deluxe'}]);
});

test('same executable name cannot select the wrong exact-path distraction rule',()=>{
  const settings={...DEFAULT_ACTIVITY_SETTINGS,enabled:true,blocking:true,
    permissions:{...DEFAULT_ACTIVITY_SETTINGS.permissions,applications:true},rules:[
      {id:'one',kind:'app' as const,target:'C:\\Games\\A\\Game.exe',mode:'always' as const},
      {id:'two',kind:'app' as const,target:'C:\\Games\\Second\\Game.exe',mode:'always' as const},
    ]};
  const event={at:Date.now(),kind:'app' as const,target:'game.exe',canBlockApp:true};
  const observe=(appPath:string)=>decideActivity(settings,{...event,appPath},{monitoring:true});
  assert.equal(observe('c:\\games\\a\\game.exe').ruleId,'one');
  assert.equal(observe('c:\\games\\second\\game.exe').ruleId,'two');
  assert.equal(observe('c:\\elsewhere\\game.exe').action,'none');
  assert.notEqual(observe('').classification,'distracting');
});
