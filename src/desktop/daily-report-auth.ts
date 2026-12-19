import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { slackTarget, type SlackTarget } from '../core/ask-dot';
import { SlackError, type SlackApi } from './slack-api';

export const DAILY_REPORT_NONEXPIRING = Number.MAX_SAFE_INTEGER;
export type DailyReportAuthorization = {
  token: string;
  expires: number;
  target: SlackTarget;
  memory: boolean;
  refreshToken?: string;
};
type Encryption = {
  isAsyncEncryptionAvailable(): Promise<boolean>;
  encryptStringAsync(text: string): Promise<Buffer>;
  decryptStringAsync(ciphertext: Buffer): Promise<{result: string; shouldReEncrypt?: boolean}>;
};
const limit = 16_384;
const validToken = (value: unknown): value is string =>
  typeof value === 'string' && /^(?:xoxe\.)?xoxp-[a-zA-Z0-9._-]{1,3970}$/u.test(value);
const validRefresh = (value: unknown): value is string =>
  typeof value === 'string' && /^xoxe-[a-zA-Z0-9._-]{1,3970}$/u.test(value);
const sameTarget = (a: SlackTarget, b: SlackTarget) =>
  a.clientId === b.clientId && a.teamId === b.teamId && a.ownerId === b.ownerId &&
  a.dmId === b.dmId && a.dotId === b.dotId && a.pilotChannelId === b.pilotChannelId;

function storedAuth(value: unknown): DailyReportAuthorization | undefined {
  if (!value || typeof value !== 'object') return;
  const { v, token, expires, target, memory, refreshToken } = value as Record<string, unknown>;
  const destination = slackTarget(target);
  if (v !== 1 || !destination?.pilotChannelId || memory !== true || !validToken(token) ||
    typeof expires !== 'number' || !Number.isSafeInteger(expires) || expires <= 0 ||
    (refreshToken !== undefined && !validRefresh(refreshToken))) return;
  return { token, expires, target: destination, memory: true, ...(refreshToken ? { refreshToken } : {}) };
}

async function electronEncryption(): Promise<Encryption|undefined> {
  // Windows DPAPI and macOS Keychain only. Never persist via Linux's possible basic_text storage.
  if (process.platform !== 'win32' && process.platform !== 'darwin') return;
  const { safeStorage } = await import('electron');
  if (await safeStorage.isAsyncEncryptionAvailable()) return safeStorage;
}

export function createDailyReportAuth(userDataPath: string, encryption = electronEncryption) {
  // Outside backups/exports and never exposed to renderer IPC.
  const file = join(userDataPath,'daily-report-slack-auth.bin');
  let tail = Promise.resolve(), revision = 0;
  function queue<T>(fn: () => Promise<T>): Promise<T> {
    const result = tail.then(fn);
    tail = result.then(()=>{},()=>{});
    return result;
  }
  return {
    save(auth: DailyReportAuthorization): Promise<boolean> {
      const current = revision;
      return queue(async () => {
        const checked = storedAuth({ ...auth, v: 1 });
        if (!checked || current !== revision) return false;
        const temporary = file+'.'+randomUUID()+'.tmp';
        try {
          const crypto = await encryption();
          if (!crypto || !await crypto.isAsyncEncryptionAvailable() || current !== revision) return false;
          const encrypted = await crypto.encryptStringAsync(JSON.stringify({ v:1, ...checked }));
          if (!encrypted.length || encrypted.length > limit || current !== revision) return false;
          await writeFile(temporary, encrypted, { mode: 0o600, flag:'wx' });
          if (current !== revision) return false;
          await rename(temporary,file);
          return true;
        } catch { return false; }
        finally { await rm(temporary,{force:true}).catch(()=>{}); }
      });
    },
    read(target: SlackTarget): Promise<DailyReportAuthorization|undefined> {
      const current = revision;
      return queue(async () => {
        try {
          const size = (await stat(file)).size;
          if (size < 1 || size > limit || current !== revision) return;
          const crypto = await encryption();
          if (!crypto || !await crypto.isAsyncEncryptionAvailable()) return;
          const bytes = await readFile(file);
          if (!bytes.length || bytes.length > limit) return;
          const { result } = await crypto.decryptStringAsync(bytes);
          if (typeof result !== 'string' || result.length > limit || current !== revision) return;
          const auth = storedAuth(JSON.parse(result));
          if (auth && sameTarget(auth.target,target)) return auth;
        } catch { /* Unavailable or damaged credentials require reconnecting. */ }
      });
    },
    clear(): Promise<void> {
      revision++;
      return queue(()=>rm(file,{force:true}));
    },
  };
}

export async function refreshDailyReportAuth(api: SlackApi, auth: DailyReportAuthorization,
  target: SlackTarget, signal: AbortSignal): Promise<DailyReportAuthorization> {
  if (!auth.memory || !target.pilotChannelId || !sameTarget(auth.target,target) || !validRefresh(auth.refreshToken))
    throw new SlackError('invalid_auth');
  signal.throwIfAborted();
  // The loopback PKCE public client never stores or submits a client secret.
  const response = await api('oauth.v2.access',{
    grant_type: 'refresh_token', client_id: target.clientId, refresh_token: auth.refreshToken,
  },undefined,signal);
  const raw = response.authed_user;
  const user = raw && typeof raw === 'object' ? raw as Record<string,unknown> : response;
  const { access_token, refresh_token, expires_in, id, token_type } = user;
  if (!validToken(access_token) || !validRefresh(refresh_token) ||
    typeof expires_in !== 'number' || !Number.isFinite(expires_in) || expires_in <= 0 ||
    (id !== undefined && id !== target.ownerId) || (token_type !== undefined && token_type !== 'user'))
    throw new SlackError('invalid_auth');
  signal.throwIfAborted();
  const verified = await api('auth.test',{},access_token,signal);
  if (verified.team_id !== target.teamId || verified.user_id !== target.ownerId || verified.bot_id)
    throw new SlackError('wrong_account');
  signal.throwIfAborted();
  return { token:access_token, refreshToken:refresh_token, expires:Date.now()+Math.min(Math.floor(expires_in),43_200)*1000,
    target, memory:true };
}
