import { randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { classifyYoutube } from '../core/youtube-classifier';
import type { YoutubeClassification } from '../core/youtube-classifier';

export const FOCUS_BROWSER_PORT = 48613;
export type FocusBrowser = 'chrome' | 'edge';
export type BrowserCategory = 'shorts' | 'watch' | 'home' | 'other';
export type BrowserVisit = { browser: FocusBrowser; domain: string; category: BrowserCategory; target: string; resourceKey: string; classification?: YoutubeClassification };
type Options = {
  secret: string;
  extensionIds: readonly string[];
  port?: number;
  getForegroundBrowser: () => string | undefined | null;
  onVisit: (visit: BrowserVisit | null) => void;
  shouldBlock: (visit: BrowserVisit) => boolean;
  wantsYoutubeMetadata?: (visit: BrowserVisit) => boolean;
  correction?: (resourceKey: string) => 'educational' | 'distracting' | undefined;
  onAllow?: (visit: BrowserVisit, minutes: number) => boolean;
  onCorrect?: (visit: BrowserVisit) => boolean;
};

function browserName(name: string | null | undefined): FocusBrowser | undefined {
  switch (name?.toLowerCase()) {
    case 'chrome': case 'chrome.exe': return 'chrome';
    case 'edge': case 'msedge.exe': return 'edge';
    default: return undefined;
  }
}

export async function startFocusBrowser(options: Options) {
  const secret = Buffer.from(options.secret);
  const origins = new Set(options.extensionIds.filter(id => /^[a-p]{32}$/.test(id)).map(id => 'chrome-extension://' + id));
  if (secret.length < 32 || !origins.size) throw new Error('Browser pairing requires a secret and an approved extension ID.');
  let active: FocusBrowser | undefined;
  let expires = 0;
  type Block = { key: string; origin: string; visit: BrowserVisit };
  let block: Block | undefined;
  const verdicts = new Map<string, {value: YoutubeClassification; expires: number}>();
  let metadataGrant: { key: string; origin: string; browser: FocusBrowser; resource: string; expires: number } | undefined;
  function invalidate() {
    block = undefined;
    metadataGrant = undefined;
    if (active) {
      active = undefined;
      options.onVisit(null);
    }
  }
  const server = createServer({ requestTimeout: 3000, headersTimeout: 2500, keepAliveTimeout: 1000 }, (req, res) => {
    const origin = req.headers.origin;
    const host = req.headers.host;
    res.setHeader('Cache-Control', 'no-store');
    function response(status: number, blocked = false, overrideKey?: string, canCorrect = false, metadataKey?: string) {
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify({ block: blocked, ...(overrideKey && { overrideKey }), ...(canCorrect && { canCorrect }), ...(metadataKey && { metadataKey }) }));
    }
    if (!origin || !origins.has(origin) || host !== '127.0.0.1:' + addressPort() || (req.url !== '/v1/tab' && req.url !== '/v1/allow' && req.url !== '/v1/correct')) return response(403);
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
    const sent = Buffer.from(req.headers.authorization ?? '');
    const expected = Buffer.concat([Buffer.from('Bearer '), secret]);
    if (req.method !== 'POST' || !req.headers['content-type']?.startsWith('application/json') ||
      sent.length !== expected.length || !timingSafeEqual(sent, expected)) return response(403);
    let body = '';
    req.setEncoding('utf8');
    req.on('error', () => { if (!res.headersSent) response(400); });
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 1024) req.destroy();
    });
    req.on('end', () => {
      try {
        const report = JSON.parse(body);
        const browser = browserName(report.browser);
        if (!browser || browser !== browserName(options.getForegroundBrowser())) {
          if (req.url !== '/v1/tab') return response(403);
          return response(200);
        }
        if (expires && Date.now() >= expires) invalidate();
        if (req.url !== '/v1/tab') {
          if (!block || block.origin !== origin || block.visit.browser !== browser ||
            Date.now() >= expires || report.key !== block.key || !options.shouldBlock(block.visit)) return response(403);
          const visit = block.visit;
          const applied = req.url === '/v1/correct'
            ? visit.resourceKey.startsWith('youtube:') && visit.classification === 'distracting' && options.onCorrect?.(visit)
            : Number.isInteger(report.minutes) && report.minutes >= 1 && report.minutes <= 30 && options.onAllow?.(visit, report.minutes);
          if (!applied) return response(403);
          block = undefined;
          return response(200);
        }
        const { domain, category, youtube } = report;
        if (typeof domain !== 'string' || domain.length > 253 ||
          !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(domain) ||
          !['shorts', 'watch', 'home', 'other'].includes(category)) {
          invalidate();
          return response(200);
        }
        const target = domain + '/' + category;
        const visit: BrowserVisit = { browser, domain, category, target, resourceKey: target };
        let metadataKey: string | undefined;
        if (domain === 'youtube.com' || domain.endsWith('.youtube.com')) {
          visit.classification = 'uncertain';
          if ((category === 'watch' || category === 'shorts') && youtube && typeof youtube === 'object' &&
            typeof youtube.videoId === 'string' && /^[A-Za-z0-9_-]{11}$/.test(youtube.videoId)) {
            visit.resourceKey = 'youtube:' + youtube.videoId;
            if (options.wantsYoutubeMetadata?.(visit)) {
              const saved = options.correction?.(visit.resourceKey);
              const cached = verdicts.get(visit.resourceKey);
              let predicted = cached && Date.now() < cached.expires ? cached.value : undefined;
              if (!saved && !predicted) {
                if (metadataGrant && metadataGrant.resource === visit.resourceKey && metadataGrant.origin === origin &&
                  metadataGrant.browser === browser && metadataGrant.key === youtube.metadataKey && Date.now() < metadataGrant.expires &&
                  typeof youtube.title === 'string' && youtube.title.length >= 1 && youtube.title.length <= 200 &&
                  (youtube.channel === undefined || typeof youtube.channel === 'string' && youtube.channel.length <= 120)) {
                  predicted = classifyYoutube({ title: youtube.title, channel: youtube.channel });
                  if (verdicts.size >= 128) verdicts.delete(verdicts.keys().next().value ?? '');
                  verdicts.set(visit.resourceKey, {value: predicted, expires: Date.now() + (predicted === 'uncertain' ? 30_000 : 600_000)});
                } else if (youtube.title === undefined && youtube.channel === undefined) {
                  metadataKey = randomUUID();
                }
              }
              visit.classification = saved === 'educational' ? 'productive' : saved || predicted || 'uncertain';
            }
          }
        }
        metadataGrant = metadataKey ? {key: metadataKey, origin, browser, resource: visit.resourceKey, expires: Date.now() + 5000} : undefined;
        active = browser;
        expires = Date.now() + 5000;
        options.onVisit(visit);
        const blocked = options.shouldBlock(visit);
        if (!blocked) { block = undefined; return response(200, false, undefined, false, metadataKey); }
        if (block?.visit.resourceKey !== visit.resourceKey || block.origin !== origin || block.visit.browser !== browser) {
          block = { key: randomUUID(), origin, visit };
        }
        const canCorrect = !!options.onCorrect && visit.resourceKey.startsWith('youtube:') && visit.classification === 'distracting';
        return response(200, true, options.onAllow || canCorrect ? block.key : undefined, canCorrect, metadataKey);
      } catch {
        return response(400);
      }
    });
  });
  function addressPort() {
    const address = server.address();
    return typeof address === 'object' && address ? address.port : options.port ?? FOCUS_BROWSER_PORT;
  }
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen({ host: '127.0.0.1', port: options.port ?? FOCUS_BROWSER_PORT, exclusive: true }, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  const watchdog = setInterval(() => {
    if (!active) return;
    try {
      if (Date.now() >= expires || browserName(options.getForegroundBrowser()) !== active) invalidate();
    } catch { invalidate(); }
  }, 500);
  watchdog.unref();
  return { port: addressPort(), close() {
    clearInterval(watchdog);
    server.close();
    server.closeAllConnections();
    invalidate();
  } };
}
