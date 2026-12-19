import { setTimeout as sleep } from 'node:timers/promises';
import { ASK_DOT_MAX } from '../core/ask-dot';
import type { SlackTarget } from '../core/ask-dot';

type Method = 'auth.test' | 'oauth.v2.access' | 'chat.postMessage' | 'conversations.replies' | 'conversations.info' | 'conversations.members';
type Payload = Record<string, unknown>;

export class SlackError extends Error {
  constructor(readonly code: string, readonly waitMs = 0) {
    super(code);
  }
}

export function makeSlackApi(fetcher = fetch) {
  return async (method: Method, params: Record<string, string>, token?: string, signal?: AbortSignal): Promise<Payload> => {
    const read = method.startsWith('conversations.');
    const url = new URL('https://slack.com/api/' + method);
    if (read) url.search = new URLSearchParams(params).toString();
    const timeout = AbortSignal.timeout(9000);
    const res = await fetcher(url, {
      method: read ? 'GET' : 'POST',
      headers: token ? { Authorization: 'Bearer ' + token } : {},
      ...(read ? {} : { body: new URLSearchParams(params) }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      redirect: 'error',
    }).catch(() => { throw new SlackError('network'); });
    if (res.status === 429) {
      const wait = Number(res.headers.get('retry-after'));
      throw new SlackError('rate_limited', Number.isFinite(wait) && wait > 0 ? wait * 1000 : 60_000);
    }
    if (!res.ok) throw new SlackError('network');
    const data: unknown = await res.json().catch(() => undefined);
    if (!data || typeof data !== 'object') throw new SlackError('network');
    const payload = data as Payload;
    if (payload.ok !== true) {
      const code = payload.error;
      throw new SlackError(typeof code === 'string' && /^[a-z_]{1,45}$/.test(code) ? code : 'unknown');
    }
    return payload;
  };
}

export type SlackApi = ReturnType<typeof makeSlackApi>;
const timestamp = /^\d{9,12}\.\d{6}$/;

export async function verifySlackOwner(api: SlackApi, target: SlackTarget, token: string) {
  const user = await api('auth.test', {}, token);
  if (user.team_id !== target.teamId || user.user_id !== target.ownerId || user.bot_id) {
    throw new SlackError('wrong_account');
  }
}

export async function askSlackDot(
  api: SlackApi, target: SlackTarget, token: string, input: unknown, signal: AbortSignal,
  wait: (ms: number, stop: AbortSignal) => Promise<void> = (ms, stop) => sleep(ms, undefined, { signal: stop }),
  accept: (reply:string)=>boolean = ()=>true,
): Promise<string> {
  if (typeof input !== 'string' || input.length > ASK_DOT_MAX || !input.trim()) throw new SlackError('bad_prompt');
  signal.throwIfAborted();
  // Plain text prevents Slack mentions, Markdown injection and link unfurls.
  const channel = target.pilotChannelId ?? target.dmId;
  const text = input.trim().replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  let post: Payload;
  try {
    post = await api('chat.postMessage', {
      channel, text, mrkdwn: 'false', link_names: 'false', unfurl_links: 'false', unfurl_media: 'false',
    }, token, signal);
  } catch (error) {
    if (error instanceof SlackError && error.code === 'network') throw new SlackError('delivery_unknown');
    throw error;
  }
  if (post.channel !== channel || typeof post.ts !== 'string' || !timestamp.test(post.ts)) {
    throw new SlackError('delivery_unknown');
  }
  const root = post.ts;
  let cursor = '';
  let delay = 3500;
  // The IPC also has a hard deadline. Neither timeouts nor polling errors resend.
  for (let i = 0; i < 32; i++) {
    await wait(delay, signal);
    signal.throwIfAborted();
    delay = 3500;
    try {
      const body = await api('conversations.replies', {
        channel, ts: root, oldest: root, inclusive: 'false', limit: '15',
        ...(cursor ? { cursor } : {}),
      }, token, signal);
      if (Array.isArray(body.messages)) {
        for (const item of body.messages) {
          if (item && item.user === target.dotId && item.thread_ts === root
            && typeof item.ts === 'string' && timestamp.test(item.ts) && item.ts > root
            && typeof item.text === 'string' && item.text.trim() && accept(item.text.slice(0,40_000))) return item.text.slice(0, 40_000);
        }
      }
      const meta = body.response_metadata;
      cursor = meta && typeof meta === 'object' && 'next_cursor' in meta && typeof meta.next_cursor === 'string'
        ? meta.next_cursor.slice(0, 1000) : '';
    } catch (error) {
      if (error instanceof SlackError && error.code === 'rate_limited') {
        delay = Math.max(3500, error.waitMs);
      } else if (!(error instanceof SlackError) || error.code !== 'network') {
        throw error;
      }
    }
  }
  throw new SlackError('reply_timeout');
}

export function askDotError(error: unknown, fallback: string) {
  const code = error instanceof SlackError ? error.code : '';
  switch (code) {
    case 'wrong_account': return 'Use the Slack account and workspace configured for this private relay.';
    case 'bad_prompt': return 'Enter a text prompt of 1 to 2,000 characters.';
    case 'missing_scope': return 'Slack did not grant the history permission for this conversation. Check Slack user scopes and reconnect.';
    case 'invalid_auth': case 'token_expired': case 'token_revoked': return 'Slack authorization expired. Reconnect Ask Dot.';
    case 'not_in_channel': case 'channel_not_found': return 'Slack could not access the configured private Dot DM.';
    case 'delivery_unknown': return 'Send could not be confirmed. Check the Slack DM before sending again.';
    case 'rate_limited': return 'Slack is rate-limiting requests. Try again later.';
    case 'reply_timeout': return 'No reply arrived in time. The prompt was sent; check your Slack DM.';
    default: return fallback;
  }
}


/** Before sending any memory context, verify the pinned Slack channel is still private and owner-only. */
export async function verifyPrivateSlackPilot(api: SlackApi, target: SlackTarget, token: string, signal: AbortSignal) {
  const channel = target.pilotChannelId;
  if (!channel) throw new SlackError('memory_channel_not_private');
  const [info, memberPage] = await Promise.all([
    api('conversations.info', { channel }, token, signal),
    api('conversations.members', { channel, limit:'20' }, token, signal),
  ]);
  const infoChannel = info.channel;
  const members = memberPage.members;
  const cursor = memberPage.response_metadata;
  if (!infoChannel || typeof infoChannel !== 'object') throw new SlackError('memory_channel_not_private');
  const c = infoChannel as Record<string,unknown>;
  if (c.id !== channel || c.is_private !== true || c.is_ext_shared !== false || c.is_org_shared !== false
    || c.is_pending_ext_shared === true || c.is_shared === true || c.is_archived === true
    || !Array.isArray(members) || members.length !== 2 || !members.includes(target.ownerId) || !members.includes(target.dotId)
    || (cursor && typeof cursor === 'object' && 'next_cursor' in cursor && cursor.next_cursor)) {
    throw new SlackError('memory_channel_not_private');
  }
}