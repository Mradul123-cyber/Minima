import assert from 'node:assert/strict';
import test from 'node:test';
import type { SlackTarget } from '../src/core/ask-dot';
import { decodeSlackText, PILOT_RESPONSE, readBoardReply } from '../src/core/ask-dot-board';
import type { MemoryEntry, MemoryOp, MemorySearch } from '../src/core/knowledge-memory';
import { askSlackMemory } from '../src/desktop/knowledge-slack';
import type { SlackMemoryAdapter } from '../src/desktop/knowledge-slack';
import { SlackError } from '../src/desktop/slack-api';
import type { SlackApi } from '../src/desktop/slack-api';

const target: SlackTarget = { clientId: '123.456', teamId: 'T12345678', ownerId: 'U12345678', dmId: 'D12345678', dotId: 'U87654321', pilotChannelId: 'C12345678' };
const root = '1780000000.000001';
const ts = (n: number) => '1780000000.' + String(n).padStart(6, '0');
const signal = () => new AbortController().signal;
const immediately = async () => {};
const fence = String.fromCharCode(96).repeat(3);
const card = { title: 'Tangent', blocks: [{type: 'prose', text: 'A < b & the graph is rising.'}] };
const readEnvelope = (text: string) => JSON.parse(decodeSlackText(text).slice(text.indexOf('\n') + 1));
const wire = (marker: string, body: object) => fence + ' ' + marker + ' ' + JSON.stringify(body) + ' ' + fence;
const message = (text: string, n: number, extra: Record<string, unknown> = {}) => ({text, ts:ts(n), thread_ts:root, user:target.dotId, ...extra});
const entry = (text: string, i = 1): MemoryEntry => ({
  id: 'm' + i, folderId:'global.goals', text, tags:['Derivatives'], observations:['Do not send this raw observation'], updatedAt:'2026-12-12',
});
const operations: MemoryOp[] = [{ op:'create', folderId:'global.goals', text:'Revise differentiation' }];
const stub = (options: Partial<SlackMemoryAdapter> = {}): SlackMemoryAdapter => ({
  verifyPrivate: async () => {},
  profile: () => [],
  search: () => ({ matches:[], relatedConcepts:[] }),
  apply: () => {},
  ...options,
});

test('correlates retrieval and final reply; bounds cross-thread data and hides operations', async () => {
  let rid = '';
  let checks = 0;
  let polls = 0;
  let contextPosted = false;
  const writes: Array<{ method: string; params: Record<string,string> }> = [];
  const searched: MemorySearch[] = [];
  const applied: Array<{ key:string; ops:MemoryOp[] }> = [];
  const api: SlackApi = async (method, params) => {
    assert.equal(params.channel, target.pilotChannelId);
    writes.push({ method, params });
    if (method === 'chat.postMessage' && !params.thread_ts) {
      assert.equal(checks, 1);
      assert.equal(params.mrkdwn, 'false');
      assert.equal(params.unfurl_links, 'false');
      assert.ok(params.text?.startsWith('MINIMA_KG_REQUEST_V1\n'));
      assert.ok((params.text ?? '').includes('&lt;@U5678&gt;'));
      assert.ok(!(params.text ?? '').includes('raw observation'));
      const req = readEnvelope(params.text ?? '');
      rid = req.rid;
      assert.ok(/^[0-9a-f-]{36}$/.test(rid));
      assert.equal(req.question, 'Explain <@U5678> slopes');
      assert.equal(req.context.length, 330);
      assert.ok(req.profile.length <= 5 && req.profile.length > 0);
      assert.ok(JSON.stringify(req.profile).length <= 750);
      return { channel:target.pilotChannelId, ts:root };
    }
    if (method === 'chat.postMessage') {
      assert.equal(checks, 2);
      assert.equal(params.thread_ts, root);
      assert.ok(params.text?.startsWith('MINIMA_KG_CONTEXT_V1\n'));
      assert.ok(!(params.text ?? '').includes('raw observation'));
      const context = readEnvelope(params.text ?? '');
      assert.equal(context.rid, rid);
      assert.equal(context.qid, 'q-1');
      assert.ok(context.matches.length <= 4 && context.matches.length > 0);
      assert.ok(context.relatedConcepts.length <= 4);
      assert.ok(JSON.stringify(context).length < 1050);
      contextPosted = true;
      return { channel:target.pilotChannelId, ts:ts(15) };
    }
    assert.equal(method, 'conversations.replies');
    assert.equal(params.ts, root);
    const good = wire('MINIMA_KG_SEARCH_V1', {rid,qid:'q-1',filter:{concept:'Derivative',related:true,limit:20}});
    if (++polls === 1) return {messages:[
      message(good,2,{user:target.ownerId}), message(good,3,{thread_ts:ts(0)}), message(good,4,{edited:{ts:ts(5)}}),
      message(good,6,{files:[{id:'file'}]}), message(good,1), message(good,7,{team:'T99999999'}),
      message(wire('MINIMA_KG_SEARCH_V1',{rid:'stale',qid:'q-1',filter:{concept:'Derivative'}}),8),
      message(wire('MINIMA_KG_SEARCH_V1',{rid,qid:'q-broad',filter:{scope:'global'}}),9),
      message(good,10),
      message(good,11),
    ]};
    assert.ok(contextPosted);
    return {messages:[
      message(wire('MINIMA_KG_FINAL_V1',{rid:'wrong',board:card,ops:operations}),16),
      message(wire('MINIMA_KG_FINAL_V1',{rid,board:{title:'Broken'},ops:operations}),17),
      message(wire('MINIMA_KG_FINAL_V1',{rid,board:card,ops:operations}),18),
    ]};
  };
  const mem = stub({
    verifyPrivate: async () => { checks++; },
    profile: () => Array.from({length:8}, (_, i) => entry('Practice & retain the idea',i)),
    search: f => { searched.push(f); return {matches:Array.from({length:9}, (_, i) => entry('A'.repeat(250),i)),relatedConcepts:Array(8).fill('B'.repeat(60))}; },
    apply: (key,ops) => { applied.push({key,ops}); },
  });
  const result = await askSlackMemory(api,target,'token','Explain <@U5678> slopes','P'.repeat(990),true,mem,signal(),immediately);
  assert.ok(result.startsWith(PILOT_RESPONSE));
  assert.deepEqual(readBoardReply(result),{card});
  assert.deepEqual(searched,[{concept:'Derivative',related:true,limit:4}]);
  assert.deepEqual(applied,[{key:target.pilotChannelId + ':' + root + ':' + rid,ops:operations}]);
  assert.equal(writes.filter(x => x.method === 'chat.postMessage').length,2);
  assert.equal(checks,3);
});

test('caps searches, returns matching folders, and ignores invalid mutations', async () => {
  let rid = '';
  const contexts: string[] = [];
  let attemptedMutation = false;
  const api: SlackApi = async (method, params) => {
    if (method === 'chat.postMessage') {
      const req = readEnvelope(params.text ?? '');
      if (!params.thread_ts) {
        assert.equal(req.profile, undefined);
        rid = req.rid;
      } else {
        contexts.push(req.qid);
        if (req.qid === 'b') {
          assert.deepEqual(req.folders,[{id:'ioc.coordination',name:'Coordination Compounds',parentId:'ioc'}]);
          assert.deepEqual(req.matches[0].observations,['Second','Third']);
        }
      }
      return { channel:target.pilotChannelId, ts:params.thread_ts ? ts(20+contexts.length) : root };
    }
    return {messages:[
      message(wire('MINIMA_KG_SEARCH_V1',{rid,qid:'a',filter:{concept:'A topic'}}),2),
      message(wire('MINIMA_KG_SEARCH_V1',{rid,qid:'a',filter:{concept:'A topic'}}),3),
      message(wire('MINIMA_KG_SEARCH_V1',{rid,qid:'b',filter:{folderQuery:'coordination',includeEvidence:true}}),4),
      message(wire('MINIMA_KG_SEARCH_V1',{rid,qid:'c',filter:{concept:'C topic'}}),5),
      message(wire('MINIMA_KG_FINAL_V1',{rid,board:'Plain answer',ops:[{op:'sql',text:'unsafe'}]}),30),
    ]};
  };
  const out = await askSlackMemory(api,target,'token','Question',undefined,false,stub({
    profile: () => { assert.fail('Profile on follow-up'); },
    search: f => ({matches:f.includeEvidence ? [{...entry('Observed pattern'),observations:['First','Second','Third']}] : [],relatedConcepts:[],...(f.folderQuery ? {folders:[{id:'ioc.coordination',name:'Coordination Compounds',parentId:'ioc',kind:'chapter',position:2}]} : {})}),
    apply: () => { attemptedMutation = true; },
  }),signal(),immediately);
  assert.equal(out,'Plain answer');
  assert.deepEqual(contexts,['a','b']);
  assert.equal(attemptedMutation,false);
});

test('checks privacy before any question or profile reaches Slack', async () => {
  let outbound = 0;
  const api: SlackApi = async () => { outbound++; return {}; };
  await assert.rejects(askSlackMemory(api,target,'token','Question',undefined,true,stub({
    verifyPrivate: async () => { throw new SlackError('private_channel_required'); },
    profile: () => [entry('Private goal')],
  }),signal(),immediately),/private_channel_required/);
  assert.equal(outbound,0);
});

test('changed membership prevents a search context from being disclosed', async () => {
  let rid = '';
  let checks = 0;
  let sends = 0;
  const api: SlackApi = async (method, params) => {
    if (method === 'chat.postMessage') { sends++; rid = readEnvelope(params.text ?? '').rid; return {channel:target.pilotChannelId,ts:root}; }
    return { messages:[message(wire('MINIMA_KG_SEARCH_V1',{rid,qid:'a',filter:{concept:'Calculus'}}),7)] };
  };
  await assert.rejects(askSlackMemory(api,target,'token','Question',undefined,false,stub({
    verifyPrivate: async () => { if (++checks > 1) throw new SlackError('private_channel_required'); },
    search: () => ({matches:[entry('Private memory')],relatedConcepts:[]}),
  }),signal(),immediately),/private_channel_required/);
  assert.equal(sends,1);
});

test('backs off on read rate-limits, handles reply pagination, never resends writes', async () => {
  let posts = 0;
  let reads = 0;
  const waits: number[] = [];
  const api: SlackApi = async (method, params) => {
    if (method === 'chat.postMessage') { posts++; return {channel:target.pilotChannelId,ts:root}; }
    if (++reads === 1) throw new SlackError('rate_limited',60_000);
    if (reads === 2) return {messages:[],response_metadata:{next_cursor:'second'}};
    assert.equal(params.cursor,'second');
    return {messages:[message('Here is MINIMA_KG_FINAL_V1 {malformed}',2),message('Legacy teaching reply',3)]};
  };
  const outcome = await askSlackMemory(api,target,'token','Question',undefined,false,stub(),signal(),async ms => { waits.push(ms); });
  assert.equal(outcome,'Legacy teaching reply');
  assert.deepEqual(waits,[3500,60_000,3500]);
  assert.equal(posts,1);
  const failed: SlackApi = async () => { posts++; throw new SlackError('network'); };
  await assert.rejects(askSlackMemory(failed,target,'token','Question',undefined,false,stub(),signal(),immediately),/delivery_unknown/);
  assert.equal(posts,2);
});


test('an authorized activity summary is pulled only when explicitly requested and strips raw data', async () => {
  let req: Record<string, unknown> = {};
  let reads = 0;
  let summaryReads = 0;
  let context: Record<string, unknown> | undefined;
  const api: SlackApi = async (method, params) => {
    if (method === 'chat.postMessage') {
      if (params.thread_ts) {
        assert.equal(params.thread_ts,root);
        context = readEnvelope(params.text ?? '');
        return {channel:target.pilotChannelId,ts:ts(11)};
      }
      req = readEnvelope(params.text ?? '');
      assert.equal(summaryReads,0);
      assert.equal(req.activitySummary,true);
      assert.equal(req.activity,undefined);
      return {channel:target.pilotChannelId,ts:root};
    }
    if (!reads++) return {messages:[
      message(wire('MINIMA_KG_SEARCH_V1',{rid:'wrong',qid:'other',filter:{activity:'today'}}),2),
      message(wire('MINIMA_KG_SEARCH_V1',{rid:req.rid,qid:'raw',filter:{activity:'today',titles:true}}),3),
      message(wire('MINIMA_KG_SEARCH_V1',{rid:req.rid,qid:'day',filter:{activity:'today'}}),4),
      message(wire('MINIMA_KG_SEARCH_V1',{rid:req.rid,qid:'week',filter:{activity:'week'}}),5),
    ]};
    return {messages:[message(wire('MINIMA_KG_FINAL_V1',{rid:req.rid,board:'Reach a concrete study milestone.'}),12)]};
  };
  const out = await askSlackMemory(api,target,'token','How can I focus?',undefined,false,stub({
    activitySummary: period => {
      summaryReads++;
      assert.equal(period,'today');
      return { observedMinutes:63, productiveMinutes:31.5, distractingMinutes:8, neutralMinutes:14,
        uncertainMinutes:9.5, confirmedFocusMinutes:28, switches:7, sites:['private.example'], windowTitles:['private note'] };
    },
    search: () => { assert.fail('Activity request reached memory search'); },
  }),signal(),immediately);
  assert.equal(out,'Reach a concrete study milestone.');
  assert.equal(summaryReads,1);
  assert.deepEqual(context,{rid:req.rid,qid:'day',matches:[],relatedConcepts:[],activity:{
    period:'today',observedMinutes:63,productiveMinutes:32,distractingMinutes:8,neutralMinutes:14,
    uncertainMinutes:10,confirmedFocusMinutes:28,switches:7,
  }});
});

test('no activity leaves Minima when sharing was not granted or was revoked while awaiting Dot', async () => {
  for (const enabled of [false,true]) {
    let rid = '';
    let reads = 0;
    let checks = 0;
    let summaryReads = 0;
    let allowed = enabled;
    const contexts: unknown[] = [];
    const api: SlackApi = async (method, params) => {
      if (method === 'chat.postMessage') {
        const req = readEnvelope(params.text ?? '');
        if (params.thread_ts) {
          contexts.push(req);
          return {channel:target.pilotChannelId,ts:ts(11)};
        }
        assert.equal(req.activitySummary, enabled ? true : undefined);
        rid = req.rid;
        return {channel:target.pilotChannelId,ts:root};
      }
      if (!reads++) return {messages:[message(wire('MINIMA_KG_SEARCH_V1',{rid,qid:'today',filter:{activity:'today'}}),4)]};
      return {messages:[message(wire('MINIMA_KG_FINAL_V1',{rid,board:'Study suggestion without activity.'}),12)]};
    };
    const out = await askSlackMemory(api,target,'token','Question',undefined,false,stub({
      verifyPrivate:async () => { if (++checks === 2) allowed = false; },
      ...(enabled ? {activitySummary: () => {
        summaryReads++;
        return allowed ? { history:['private data'] } : undefined;
      }} : {}),
    }),signal(),immediately);
    assert.equal(out,'Study suggestion without activity.');
    assert.equal(summaryReads,enabled ? 1 : 0);
    assert.deepEqual(contexts,[{rid,qid:'today',matches:[],relatedConcepts:[],activityUnavailable:true}]);
  }
});