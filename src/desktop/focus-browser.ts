import { timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';

export const FOCUS_BROWSER_PORT = 48613;
export type FocusBrowser = 'chrome' | 'edge';
export type BrowserCategory = 'shorts' | 'watch' | 'home' | 'other';
export type BrowserVisit = { browser: FocusBrowser; domain: string; category: BrowserCategory; target: string };
type Options = {
  secret: string;
  extensionIds: readonly string[];
  port?: number;
  getForegroundBrowser: () => string | undefined | null;
  onVisit: (visit: BrowserVisit | null) => void;
  shouldBlock: (visit: BrowserVisit) => boolean;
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
  function invalidate() {
    if (active) {
      active = undefined;
      options.onVisit(null);
    }
  }
  const server = createServer({ requestTimeout: 3000, headersTimeout: 2500, keepAliveTimeout: 1000 }, (req, res) => {
    const origin = req.headers.origin;
    const host = req.headers.host;
    res.setHeader('Cache-Control', 'no-store');
    function response(status: number, block = false) {
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify({ block }));
    }
    if (!origin || !origins.has(origin) || host !== '127.0.0.1:' + addressPort() || req.url !== '/v1/tab') return response(403);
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
        if (!browser || browser !== browserName(options.getForegroundBrowser())) return response(200);
        const { domain, category } = report;
        if (typeof domain !== 'string' || domain.length > 253 ||
          !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(domain) ||
          !['shorts', 'watch', 'home', 'other'].includes(category)) {
          invalidate();
          return response(200);
        }
        const visit: BrowserVisit = { browser, domain, category, target: domain + '/' + category };
        active = browser;
        expires = Date.now() + 5000;
        options.onVisit(visit);
        return response(200, options.shouldBlock(visit));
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
