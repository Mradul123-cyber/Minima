import assert from 'node:assert/strict';
import test from 'node:test';
import { slackTarget } from '../src/core/ask-dot';
import type { SlackTarget } from '../src/core/ask-dot';
import { askSlackDot, makeSlackApi, SlackError, verifySlackOwner } from '../src/desktop/slack-api';
import type { SlackApi } from '../src/desktop/slack-api';

const target: SlackTarget = {
  clientId: '123.456', teamId: 'T12345678', ownerId: 'U12345678', dmId: 'D12345678', dotId: 'U87654321',
};
const root = '1780000000.000001';
const mockSignal = () => new AbortController().signal;
const immediately = async () => {};

test('accepts only a distinct owner and Dot in a configured Slack DM', () => {
  assert.deepEqual(slackTarget(target), target);
  assert.equal(slackTarget({ ...target, dmId: 'C12345678' }), undefined);
  assert.equal(slackTarget({ ...target, ownerId: target.dotId }), undefined);
});

test('refuses a token issued for another workspace, account, or bot', async () => {
  const credentials: SlackApi = async () => ({ user_id: target.ownerId, team_id: target.teamId });
  await verifySlackOwner(credentials,target,'test');
  for (const shape of [{ user_id: target.dotId }, { team_id: 'T00000000' }, { bot_id:'B12345678' }]) {
    await assert.rejects(verifySlackOwner(async () => ({ user_id: target.ownerId, team_id: target.teamId, ...shape }),target,'test'),/wrong_account/);
  }
});

test('posts exactly once, disables mentions and returns only Dot’s reply in that new thread', async () => {
  const seen: string[] = [];
  const api: SlackApi = async (method, args) => {
    seen.push(method);
    if (method === 'chat.postMessage') {
      assert.equal(args.channel,target.dmId);
      assert.equal(args.text,'one &lt;@U12345678&gt; &amp; two');
      assert.equal(args.mrkdwn,'false');
      assert.equal(args.unfurl_links,'false');
      assert.equal(args.thread_ts,undefined);
      return { channel:target.dmId, ts:root };
    }
    assert.equal(args.ts,root);
    assert.equal(args.channel,target.dmId);
    const base = { ts:'1780000000.000010', thread_ts:root, user:target.dotId };
    return { messages:[
      { ...base,user:target.ownerId,text:'not Dot' },
      { ...base,thread_ts:'1780000000.000000',text:'wrong thread' },
      { ...base,ts:root,text:'parent' },
      { ...base,text:'DOT SUCCESS' },
    ] };
  };
  assert.equal(await askSlackDot(api,target,'test','one <@U12345678> & two',mockSignal(),immediately),'DOT SUCCESS');
  assert.deepEqual(seen,['chat.postMessage','conversations.replies']);
});

test('backs off on 429 and follows pagination without reposting', async () => {
  let reads = 0;
  const waits: number[] = [];
  const api: SlackApi = async (method, params) => {
    if (method === 'chat.postMessage') return { channel:target.dmId, ts:root };
    if (++reads === 1) throw new SlackError('rate_limited',60_000);
    if (reads === 2) return { messages:[], response_metadata:{ next_cursor:'page-2' } };
    assert.equal(params.cursor,'page-2');
    return { messages:[{ user:target.dotId,thread_ts:root,ts:'1780000000.000012',text:'paged' }] };
  };
  assert.equal(await askSlackDot(api,target,'test','hello',mockSignal(),async ms => { waits.push(ms); }), 'paged');
  assert.deepEqual(waits,[3500,60_000,3500]);
});

test('invalid prompts are never sent; uncertain sends are never retried', async () => {
  let calls=0;
  const api: SlackApi = async () => { calls++; throw new SlackError('network'); };
  await assert.rejects(askSlackDot(api,target,'test','x'.repeat(2001),mockSignal(),immediately),/bad_prompt/);
  assert.equal(calls,0);
  await assert.rejects(askSlackDot(api,target,'test','ping',mockSignal(),immediately),/delivery_unknown/);
  assert.equal(calls,1);
});

test('keeps the Slack bearer token in the header and refuses redirects',async () => {
  const fetcher: typeof fetch = async (url,init) => {
    assert.equal(String(url),'https://slack.com/api/conversations.replies?channel=D12345678');
    assert.deepEqual(init?.headers,{ Authorization:'Bearer dummy-token' });
    assert.equal(init?.redirect,'error');
    return new Response(JSON.stringify({ok:true,messages:[]}));
  };
  await makeSlackApi(fetcher)('conversations.replies',{channel:target.dmId},'dummy-token');
});

test('uses the private channel for both posting and exact-thread readback in pilot mode', async () => {
  const channel = 'C12345678';
  const api: SlackApi = async (method, params) => {
    assert.equal(params.channel,channel);
    if (method === 'chat.postMessage') return { channel, ts:root };
    assert.equal(params.ts,root);
    return { messages:[{ user:target.dotId, thread_ts:root, ts:'1780000000.000011', text:'channel reply' }] };
  };
  assert.equal(await askSlackDot(api,{ ...target, pilotChannelId:channel },'test','one',mockSignal(),immediately),'channel reply');
});