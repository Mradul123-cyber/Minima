import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createDailyReportAuth, refreshDailyReportAuth, DAILY_REPORT_NONEXPIRING } from '../src/desktop/daily-report-auth';
import type { SlackTarget } from '../src/core/ask-dot';
import type { SlackApi } from '../src/desktop/slack-api';

const target = { clientId:'123.456', teamId:'T123456789', ownerId:'U123456789', dmId:'D123456789',
  dotId:'U987654321', pilotChannelId:'C123456789' } satisfies SlackTarget;
const access = 'xoxe.xoxp-rotation-fixture';
const refresh = 'xoxe-refresh-fixture';
const authorization = { token:access, refreshToken:refresh, expires:DAILY_REPORT_NONEXPIRING, target, memory:true };

function testEncryption(){
  const key = randomBytes(32);
  return {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (input:string) => {
      const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm',key,iv);
      const data = Buffer.concat([cipher.update(input,'utf8'),cipher.final()]);
      return Buffer.concat([iv,cipher.getAuthTag(),data]);
    },
    decryptStringAsync: async (input:Buffer) => {
      const cipher = createDecipheriv('aes-256-gcm',key,input.subarray(0,12));
      cipher.setAuthTag(input.subarray(12,28));
      return {result:Buffer.concat([cipher.update(input.subarray(28)),cipher.final()]).toString('utf8')};
    },
  };
}

test('encrypted daily credentials survive reopening, bind to the exact configured channel, and clear', async () => {
  const folder = await mkdtemp(join(tmpdir(),'minima-daily-auth-'));
  try {
    const encryption = testEncryption();
    const make = () => createDailyReportAuth(folder,async()=>encryption);
    assert.equal(await make().save(authorization),true);
    const [file] = await readdir(folder);
    assert.ok(file);
    assert.ok(!(await readFile(join(folder,file))).includes(access));
    assert.deepEqual(await make().read(target),authorization);
    assert.equal(await make().read({...target,pilotChannelId:'C987654321'}),undefined);
    assert.equal(await make().save({...authorization,memory:false}),false);
    await make().clear();
    assert.deepEqual(await readdir(folder),[]);
  } finally { await rm(folder,{recursive:true,force:true}); }
});

test('missing encryption fails closed and revoking during a pending write removes the credential', async () => {
  const folder = await mkdtemp(join(tmpdir(),'minima-daily-auth-'));
  try {
    const unavailable = createDailyReportAuth(folder,async()=>undefined);
    assert.equal(await unavailable.save(authorization),false);
    assert.deepEqual(await readdir(folder),[]);
    const secure = createDailyReportAuth(folder,async()=>testEncryption());
    const save = secure.save(authorization);
    await secure.clear();
    assert.equal(await save,false);
    assert.deepEqual(await readdir(folder),[]);
  } finally { await rm(folder,{recursive:true,force:true}); }
});

test('refresh uses PKCE without a client secret and verifies the user and workspace', async () => {
  const calls: Array<[string,Record<string,string>,string?]> = [];
  const fresh = 'xoxe.xoxp-fresh-fixture', nextRefresh = 'xoxe-fresh-fixture';
  const api: SlackApi = async (method,params,token) => {
    calls.push([method,params,token]);
    return method==='oauth.v2.access'
      ? { authed_user:{access_token:fresh,refresh_token:nextRefresh,id:target.ownerId,expires_in:43_200,token_type:'user'} }
      : { team_id:target.teamId,user_id:target.ownerId };
  };
  const signal = new AbortController().signal;
  const result = await refreshDailyReportAuth(api,authorization,target,signal);
  assert.equal(result.token,fresh);
  assert.equal(result.refreshToken,nextRefresh);
  assert.deepEqual(calls,[
    ['oauth.v2.access',{grant_type:'refresh_token',client_id:target.clientId,refresh_token:refresh},undefined],
    ['auth.test',{},fresh],
  ]);
  await assert.rejects(refreshDailyReportAuth(api,authorization,{...target,dotId:'U111111111'},signal),/invalid_auth/);
  await assert.rejects(refreshDailyReportAuth(async method=> method==='oauth.v2.access'
    ? { access_token:fresh,refresh_token:nextRefresh,expires_in:3600,token_type:'user'}
    : { team_id:target.teamId,user_id:target.dotId },authorization,target,signal),/wrong_account/);
});
