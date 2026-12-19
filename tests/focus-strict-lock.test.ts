import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_ACTIVITY_SETTINGS,strictPreservesRules } from '../src/core/pilot-activity';
import { createStrictUnlock,strictPasswordMatches,strictPasswordVerifier } from '../src/desktop/focus-strict-lock';

test('strict unlock requires one monotonic minute and cancellation resets it',()=>{
  let elapsed=500,wall=10_000;const lock=createStrictUnlock(()=>elapsed,()=>wall);
  assert.equal(lock.canTry(),false);assert.equal(lock.wallDeadline(),undefined);
  lock.start();assert.equal(lock.wallDeadline(),70_000);
  wall+=500_000;elapsed+=59_999;assert.equal(lock.canTry(),false);
  elapsed++;assert.equal(lock.canTry(),true);
  lock.delayAttempt();assert.equal(lock.canTry(),false);elapsed+=1500;assert.equal(lock.canTry(),true);
  lock.reset();assert.equal(lock.canTry(),false);
});

test('strict unlock uses a salted verifier and rejects a wrong or malformed password',()=>{
  const pass='fixture-password-for-lock';const verifier=strictPasswordVerifier(pass);
  assert.notEqual(verifier,strictPasswordVerifier(pass));
  assert.ok(!verifier.includes(pass));assert.equal(strictPasswordMatches(pass,verifier),true);
  assert.equal(strictPasswordMatches('incorrect-password',verifier),false);
  assert.equal(strictPasswordMatches(pass,'invalid'),false);
  assert.throws(()=>strictPasswordVerifier('short'),/8 to 128/);
});

test('strict distraction list can grow but cannot delete or change existing entries',()=>{
  const rule={id:'video',kind:'site',target:'youtube.com',mode:'smart'} as const;
  const other={id:'discord',kind:'app',target:'discord.exe',mode:'always'} as const;
  const before={...DEFAULT_ACTIVITY_SETTINGS,rules:[rule,other]};
  assert.equal(strictPreservesRules(before,{...before,rules:[]}),false);
  assert.equal(strictPreservesRules(before,{...before,rules:[rule]}),false);
  assert.equal(strictPreservesRules(before,{...before,rules:[{...rule,target:'example.org'},other]}),false);
  assert.equal(strictPreservesRules(before,{...before,rules:[{...rule,mode:'always'},other]}),false);
  assert.equal(strictPreservesRules(before,{...before,rules:[rule,other,{...rule,id:'more',target:'example.org',mode:'always'}]}),true);
});
