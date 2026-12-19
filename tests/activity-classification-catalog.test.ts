import assert from 'node:assert/strict';
import {test} from 'node:test';
import {catalogById,catalogDistractingHosts,catalogSeedVersion,catalogWeb,catalogWindows,catalogYouTube} from '../src/core/activity-classification-catalog';
import {groupActivityUsage,type UsageSegment} from '../src/core/activity-usage-groups';

test('bundled classification source uses exact hosts and safe domain boundaries',()=>{
  assert.equal(catalogSeedVersion,2);
  assert.equal(catalogWeb('  DISCORD.COM.  ')?.classification,'distracting');
  assert.equal(catalogWeb('www.discord.gg')?.id,'discord');
  assert.equal(catalogWeb('unknown.discord.com'),undefined);
  assert.equal(catalogWeb('student.vibrantacademy.com')?.classification,'productive');
  assert.equal(catalogWeb('vibrantacademy.com.bad.example'),undefined);
  assert.equal(catalogWeb('myvibrantacademy.com'),undefined);
  assert.equal(catalogWeb('https://example.org/discord.com'),undefined);
  assert.equal(catalogWeb('discord.com#fragment'),undefined);
  assert.ok(catalogDistractingHosts.includes('ptb.discord.com'));
  assert.ok(!catalogDistractingHosts.includes('www.discord.com'));
  assert.ok(!catalogDistractingHosts.includes('vibrantacademy.com'));
});

test('Windows catalog requires a whole normalized display name; smart scope is only YouTube',()=>{
  assert.equal(catalogWindows('  DISCORD   Canary ')?.id,'discord');
  assert.equal(catalogWindows('Discord.exe'),undefined);
  assert.equal(catalogWindows('Not Discord'),undefined);
  assert.equal(catalogWindows('Electron'),undefined);
  assert.equal(catalogById('minima')?.classification,'productive');
  assert.equal(catalogYouTube('www.YOUTUBE.com.'),true);
  assert.equal(catalogYouTube('youtu.be'),false);
  assert.equal(catalogYouTube('x.youtube.com'),false);
  assert.equal(catalogWeb('m.youtube.com')?.classification,'uncertain');
});

test('catalog group keeps website aliases and uniquely resolved Windows sources distinct',()=>{
  const r=(kind:UsageSegment['kind'],target:string,startAt:number,rest:Partial<UsageSegment>={}):UsageSegment=>
    ({date:'2026-12-18',kind,target,startAt,endAt:startAt+10,classification:'distracting',...rest});
  const result=groupActivityUsage([
    r('site','discord.com',0),r('site','discord.gg',10),
    r('app','discordcanary.exe',20,{appKey:'canary',catalogId:'discord'}),
    r('app','discordcanary.exe',30,{appKey:'canary'}),
    r('app','electron.exe',40,{appKey:'other',appLabel:'Discord'}),
  ]);
  assert.equal(result.length,2);
  assert.equal(result[0]?.id,'product:catalog:discord');
  assert.equal(result[0]?.durationMs,40);
  assert.deepEqual(result[0]?.sources.map(s=>[s.kind,s.target,s.durationMs]),[
    ['app','discordcanary.exe',20],['site','discord.com',10],['site','discord.gg',10],
  ]);
  assert.equal(result[1]?.id,'app:key:other');
});
