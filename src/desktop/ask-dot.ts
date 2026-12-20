import { installPilotActivity } from './pilot-activity-ipc';
import { installPilotVoice } from './pilot-voice-ipc';
import {createLectureHost} from './experimental-lecture-host';
import {lectureFrameSchema,readLectureReply} from '../core/experimental-lecture';
import { installStudioExport } from './studio-export';
import { createDailyReports,normalizeReportReply } from './daily-report';
import { createDailyReportAuth,DAILY_REPORT_NONEXPIRING,refreshDailyReportAuth } from './daily-report-auth';
import type { DailyReportAuthorization } from './daily-report-auth';
import { voiceSendSchema } from '../core/pilot-voice';
import { cloudflareTurnSchema } from '../core/reasoning';
import { createCloudflareReasoning, readCloudflareCredentials } from './cloudflare-reasoning';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { app, BrowserWindow, ipcMain, powerMonitor, screen, shell } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import { ASK_DOT_CHANNEL_TEST, ASK_DOT_MAX, SLACK_REDIRECT, SLACK_SCOPES, slackTarget } from '../core/ask-dot';
import { pilotRequest, PILOT_PROMPT_MAX } from '../core/ask-dot-board';
import type { AskDotResult, AskDotStatus } from '../core/ask-dot';
import { memoryClearSchema, memoryDeleteSchema, memoryEditSchema, memorySearchSchema } from '../core/knowledge-memory';
import { askSlackMemory } from './knowledge-slack';
import type { KnowledgeMemoryStore } from './knowledge-memory';
import { askDotError, askSlackDot, makeSlackApi, SlackError, verifyPrivateSlackPilot, verifySlackOwner } from './slack-api';

const configPath = () => join(app.getPath('userData'), 'ask-dot.json');
export const askDotEnabled = () => existsSync(configPath()) || (!app.isPackaged && process.env.MINIMA_ASK_DOT === '1');

function localTarget() {
  try { return slackTarget(JSON.parse(readFileSync(configPath(), 'utf8'))); }
  catch { return undefined; }
}

function awaitSlackCode(state: string, link: URL, signal: AbortSignal): Promise<string> {
  const redirect = new URL(SLACK_REDIRECT);
  return new Promise((resolve, reject) => {
    function done(code?: string, error?: Error) {
      signal.removeEventListener('abort', stop);
      server.close();
      server.closeAllConnections();
      if (code) resolve(code);
      else reject(error ?? new Error('Authorization ended.'));
    }
    const stop = () => done(undefined, new SlackError(signal.reason instanceof DOMException && signal.reason.name === 'TimeoutError' ? 'oauth_timeout' : 'oauth_cancelled'));
    const server = createServer((req, res) => {
      const reply = (status: number, message: string) => {
        res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
        res.end(message);
      };
      const url = new URL(req.url?.startsWith('/') ? req.url : '/', redirect);
      if (req.method !== 'GET' || req.headers.host !== redirect.host || url.pathname !== redirect.pathname) {
        reply(404, 'Not found.');
        return;
      }
      if (url.searchParams.get('state') !== state) {
        reply(400, 'This is not the active Minima authorization.');
        return;
      }
      const code = url.searchParams.get('code');
      if (!code || code.length > 512 || url.searchParams.has('error')) {
        reply(400, 'Slack authorization cancelled. Return to Minima.');
        res.once('finish', () => done(undefined, new SlackError('oauth_cancelled')));
        return;
      }
      reply(200, 'Slack authorization received. Return to Minima to check the connection.');
      res.once('finish', () => done(code));
    });
    server.once('error', () => done(undefined, new SlackError('oauth_port')));
    if (signal.aborted) { stop(); return; }
    signal.addEventListener('abort', stop, { once: true });
    server.listen(Number(redirect.port), '127.0.0.1', () => {
      if (!signal.aborted) void shell.openExternal(link.toString()).catch(() => done(undefined, new SlackError('oauth_browser')));
    });
  });
}

export function installAskDot(preload: string, renderer: string, devUrl?: string, getKnowledge?: () => KnowledgeMemoryStore | undefined, activityIndicator?:(active:boolean)=>void, boardOnly=false, onBoardOpenChange?:(open:boolean)=>void) {
  let window: BrowserWindow | undefined;
  let dockDraft = "";
  let authorization: DailyReportAuthorization | undefined;
  let authorizationEpoch=0;
  let recoveringReportAuth:Promise<void>|undefined;
  let oauth: AbortController | undefined;
  let pending: AbortController | undefined;
  let channelTestSent = false;
  const api = makeSlackApi();
  const boardPilot = boardOnly || (!app.isPackaged && process.env.MINIMA_BOARD_PILOT === '1' && Boolean(process.env.MINIMA_TEST_PROFILE));

  function target() {
    const configured = localTarget();
    if (authorization && (!configured || JSON.stringify(configured) !== JSON.stringify(authorization.target) || authorization.expires <= Date.now())) {
      authorization = undefined;
    }
    return configured;
  }
  function status(): AskDotStatus {
    const configured = target();
    return !configured ? 'setup' : !authorization ? 'disconnected' : configured.pilotChannelId ? (boardPilot ? 'board-pilot' : 'channel-test') : 'connected';
  }
  function authorize(e: IpcMainInvokeEvent) {
    if (!window || window.isDestroyed() || e.sender !== window.webContents || e.senderFrame !== window.webContents.mainFrame) {
      throw new Error('Unauthorized window');
    }
  }
  function voiceOwner() {
    const configured=target();
    return configured ? configured.teamId+':'+configured.ownerId : 'local-private-board';
  }
  const voice=installPilotVoice(authorize,voiceOwner,()=>window);
  const lectureHost=createLectureHost(()=>window);
  const lectureId=(id:unknown):id is string=>typeof id==='string'&&/^[0-9a-f-]{36}$/u.test(id);
  ipcMain.handle('ask-dot:lecture-open',(e,id:unknown,raw:unknown,theme:unknown)=>{
    authorize(e);
    const lecture=typeof raw==='string'?readLectureReply(raw):undefined;
    if(!boardPilot||!lecture||!lectureId(id))throw Error('Invalid experimental lecture.');
    return lectureHost.open(id,lecture,theme==='paper'?'paper':'chalk');
  });
  ipcMain.handle('ask-dot:lecture-frame',(e,id:unknown,data:unknown)=>{
    authorize(e);
    const f=lectureFrameSchema.safeParse(data);
    if(lectureId(id)&&f.success)return lectureHost.frame(id,f.data);
  });
  ipcMain.handle('ask-dot:lecture-close',e=>{authorize(e);lectureHost.dispose();});
  ipcMain.handle('ask-dot:lecture-stats',(e,id:unknown)=>{authorize(e);return lectureId(id)?lectureHost.stats(id):undefined;});
  const activity=installPilotActivity(boardPilot,authorize,voiceOwner,()=>Boolean(window?.isVisible()&&window.isFocused()),activityIndicator,()=>{
    if(window?.isVisible()&&!window.isMinimized())window.minimize();
  },()=>disableReports());
  const credential=createDailyReportAuth(app.getPath('userData'));
  const reports=createDailyReports({
    path:join(app.getPath('userData'),'daily-report.sqlite'),
    owner:voiceOwner,
    load:(owner,date,start,end)=>({activity:activity.dailyReportData(date),updates:getKnowledge?.()?.dailyReportUpdates(owner,start,end)??[]}),
    canGenerate:()=>Boolean(target()?.pilotChannelId&&authorization?.memory),
    async connection(signal){
      await restoreReportAuthorization(signal);
      const destination=target(),session=authorization;
      if(!destination?.pilotChannelId||!session?.memory)return;
      return {owner:voiceOwner(),isCurrent:()=>Boolean(target()&&session===authorization),
        verify:stop=>verifyPrivateSlackPilot(api,destination,session.token,stop),
        send:(prompt,stop)=>askSlackDot(api,destination,session.token,prompt,stop,undefined,reply=>Boolean(normalizeReportReply(reply)))};
    },
  });
  async function restoreReportAuthorization(signal:AbortSignal=AbortSignal.timeout(15_000)){
    const destination=target();
    if(!boardPilot||!destination?.pilotChannelId||authorization?.memory||oauth||!reports.enabled())return;
    if(recoveringReportAuth)return recoveringReportAuth;
    const epoch=authorizationEpoch;
    const current=()=>!signal.aborted&&epoch===authorizationEpoch&&reports.enabled()&&JSON.stringify(destination)===JSON.stringify(target());
    recoveringReportAuth=(async()=>{
      try{
        const saved=await credential.read(destination);
        if(!saved?.memory||!current())return;
        const session=saved.expires>Date.now()+30_000?saved:await refreshDailyReportAuth(api,saved,destination,signal);
        if(!current())return;
        authorization=session;
        if(session!==saved)await credential.save(session);
      }catch{/* If Slack expires or revokes the connection, Connections can reauthorize it. */}
    })();
    try{await recoveringReportAuth;}finally{recoveringReportAuth=undefined;}
  }
  function runReport(force=false){if(boardPilot)void reports.kick(force).catch(()=>{/* Report failure cannot block Minima. */});}
  function disableReports(){
    authorizationEpoch++;
    reports.setEnabled(false);
    void credential.clear().catch(()=>{});
  }
  void app.whenReady().then(()=>{if(boardPilot)powerMonitor.on('resume',()=>runReport(true));});
  app.once('before-quit',()=>{authorizationEpoch++;reports.close();});
  ipcMain.handle('ask-dot:daily-report-read',(e,date?:unknown)=>{
    authorize(e);
    if(!boardPilot||date!==undefined&&typeof date!=='string')throw Error('Daily Report unavailable.');
    return reports.snapshot(date);
  });
  ipcMain.handle('ask-dot:daily-report-set-hour',(e,value:unknown)=>{
    authorize(e);if(!boardPilot)throw Error('Daily Report unavailable.');
    reports.setHour(value);runReport(true);return reports.snapshot();
  });
  ipcMain.handle('ask-dot:daily-report-set-enabled',async(e,value:unknown)=>{
    authorize(e);
    if(!boardPilot||typeof value!=='boolean')throw Error('Choose whether to enable Daily Report.');
    if(value){
      reports.setEnabled(true);
      if(target()&&authorization?.memory)await credential.save(authorization).catch(()=>false);
      runReport(true);
    }else disableReports();
    return reports.snapshot();
  });
  installStudioExport({authorize,window:()=>window,owner:voiceOwner,
    memories:owner=>{
      const knowledge=getKnowledge?.();
      if(!knowledge)throw new Error('Local Minima memory is unavailable.');
      return knowledge.exportSnapshot(owner);
    },
    backup:owner=>({...voice.backupSnapshot(owner),activity:activity.backupSettings()}),
    restore:(owner,payload)=>{
      const knowledge=getKnowledge?.();
      if(!knowledge||pending||oauth)throw new Error('Finish your reply or connection before restoring.');
      const undo:(()=>void)[]=[];
      try {
        undo.push(voice.restoreSnapshot(owner,payload.data));
        undo.push(activity.restoreSettings(payload.data.activity));
        knowledge.restoreSnapshot(owner,payload.memories);
      } catch {
        let rollbackFailed=false;
        for(const revert of undo.reverse())try {revert();} catch {rollbackFailed=true;}
        if(rollbackFailed)throw new Error('Restore stopped and rollback could not finish. Keep your backup file.');
        throw new Error('Restore could not be completed. Your previous data was retained.');
      }
      try {activity.start();} catch { /* Updated settings still load on the next start. */ }
    },
  });
  ipcMain.handle('ask-dot:status', async e => { authorize(e); await restoreReportAuthorization(); return status(); });
  ipcMain.handle('ask-dot:close', e => { authorize(e); window?.close(); });
  ipcMain.handle('ask-dot:take-dock-draft', e => {
    authorize(e);
    const draft = dockDraft;
    dockDraft = '';
    return draft;
  });
  function localMemory() {
    const knowledge = getKnowledge?.();
    if (!knowledge) throw new Error('Local Minima memory is unavailable.');
    // Local settings work before Slack setup. Configured accounts stay partitioned from the offline profile.
    return { knowledge, owner: voiceOwner() };
  }
  ipcMain.handle('ask-dot:memory-relay-status', async e => {
    authorize(e);await restoreReportAuthorization();
    return !boardPilot || !target()?.pilotChannelId ? 'off' : authorization?.memory ? 'connected' : 'needs-permission';
  });
  ipcMain.handle('ask-dot:memory-folders', e => {
    authorize(e);
    return localMemory().knowledge.listFolders();
  });
  ipcMain.handle('ask-dot:memory-search', (e, input: unknown) => {
    authorize(e);
    const filter = memorySearchSchema.parse(input);
    const { knowledge, owner } = localMemory();
    return knowledge.search(owner, filter);
  });
  ipcMain.handle('ask-dot:memory-edit', (e, input: unknown) => {
    authorize(e);
    if (pending) throw new Error('Wait for the current reply before editing memory.');
    const { id, text } = memoryEditSchema.parse(input);
    const { knowledge, owner } = localMemory();
    knowledge.edit(owner, id, text);
  });
  ipcMain.handle('ask-dot:memory-delete', (e, input: unknown) => {
    authorize(e);
    if (pending) throw new Error('Wait for the current reply before deleting memory.');
    const { id } = memoryDeleteSchema.parse(input);
    const { knowledge, owner } = localMemory();
    knowledge.delete(owner, id);
  });
  ipcMain.handle('ask-dot:memory-clear', (e, input: unknown) => {
    authorize(e);
    if (pending) throw new Error('Wait for the current reply before clearing memory.');
    const { folderId } = memoryClearSchema.parse(input);
    const { knowledge, owner } = localMemory();
    if (folderId && !knowledge.listFolders().some(f => f.id === folderId && f.kind === 'category'))
      throw new Error('Choose an active memory category.');
    knowledge.clear(owner, folderId);
  });
  ipcMain.handle('ask-dot:connect', async (e): Promise<AskDotResult> => {
    authorize(e);
    if (oauth || pending) return { ok: false, error: 'Ask Dot is busy.' };
    const destination = target();
    if (!destination) return { ok: false, error: 'Set up the local Slack app configuration first.' };
    const memory = boardPilot && Boolean(destination.pilotChannelId);
    if (memory && !getKnowledge?.()) return { ok:false, error:'Restart this private board to finish loading local memory.' };
    const controller = new AbortController();
    authorizationEpoch++;
    oauth = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(180_000)]);
    try {
      const state = randomBytes(32).toString('base64url');
      const verifier = randomBytes(32).toString('base64url');
      const link = new URL('https://slack.com/oauth/v2/authorize');
      link.search = new URLSearchParams({
        client_id: destination.clientId, scope: '', user_scope: destination.pilotChannelId ? (memory ? 'chat:write,groups:history,groups:read' : 'chat:write,groups:history') : SLACK_SCOPES, team: destination.teamId,
        redirect_uri: SLACK_REDIRECT, state, code_challenge_method: 'S256',
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      }).toString();
      const token = await api('oauth.v2.access', {
        client_id: destination.clientId, code: await awaitSlackCode(state, link, signal),
        code_verifier: verifier, redirect_uri: SLACK_REDIRECT,
      }, undefined, signal);
      const user = token.authed_user as { access_token?: unknown; id?: unknown; expires_in?: unknown; refresh_token?:unknown } | undefined;
      if (user?.id !== destination.ownerId || typeof user.access_token !== 'string') throw new SlackError('wrong_account');
      await verifySlackOwner(api, destination, user.access_token);
      if (memory) await verifyPrivateSlackPilot(api, destination, user.access_token, signal);
      signal.throwIfAborted();
      const expiry=typeof user.expires_in==='number'&&Number.isFinite(user.expires_in)&&user.expires_in>0
        ?Date.now()+Math.min(user.expires_in,43_200)*1000:DAILY_REPORT_NONEXPIRING;
      authorization={token:user.access_token,expires:expiry,target:destination,memory,
        ...(typeof user.refresh_token==='string'&&{refreshToken:user.refresh_token})};
      if(memory&&reports.enabled())await credential.save(authorization).catch(()=>false);
      runReport(true);
      return {ok:true,text:memory?'Private Slack relay connected.':'Slack connected.'};
    } catch (error) {
      const details: Record<string, string> = {
        memory_channel_not_private: 'Memory sharing requires a private Slack channel with only you and Dot.',
        invalid_scope: 'Add groups:read to the Slack app User Token Scopes, then try again.',
        oauth_port: 'Minima could not open the local Slack callback on port 17382.',
        oauth_browser: 'Minima could not open your default browser.',
        oauth_timeout: 'No Slack approval came back within three minutes.',
        oauth_cancelled: 'Slack authorization was cancelled or denied.',
        network: 'Minima could not reach Slack to finish authorization. Check your connection.',
        bad_redirect_uri: 'Slack did not accept Minima’s callback URL. Check the app’s Redirect URLs.',
        invalid_client_id: 'Slack did not recognize the configured Client ID.',
        invalid_code: 'Slack rejected the temporary authorization code. Reconnect to get a new one.',
        invalid_code_verifier: 'Slack rejected the PKCE exchange. Check that PKCE is enabled for the app.',
      };
      const code = error instanceof SlackError ? error.code : undefined;
      return { ok: false, error: (code && details[code]) || askDotError(error, code
        ? 'Slack could not finish authorization (' + code + ').' : 'Slack authorization did not finish.') };
    } finally {
      if (oauth === controller) oauth = undefined;
    }
  });
  ipcMain.handle('ask-dot:disconnect', e => {
    authorize(e);
    oauth?.abort();
    pending?.abort();
    reports.abort();authorizationEpoch++;
    authorization=undefined;
    void credential.clear().catch(()=>{});
    return status();
  });
  const cloudflare = createCloudflareReasoning({
    database: join(app.getPath('userData'), 'reasoning-usage.sqlite'),
    credentials: () => readCloudflareCredentials(join(app.getPath('userData'), 'cloudflare.env')),
  });
  ipcMain.handle('reasoning:cloudflare-info', e => {
    authorize(e);
    return boardPilot ? cloudflare.info() : {configured: false};
  });
  ipcMain.handle('reasoning:cloudflare-send', async (e, input: unknown): Promise<AskDotResult> => {
    authorize(e);
    if (!boardPilot) return {ok:false,error:'Cloudflare is unavailable on this board.'};
    const parsed = cloudflareTurnSchema.safeParse(input);
    if (!parsed.success) return {ok:false,error:'The Cloudflare question or recent context is invalid.'};
    if (pending || oauth) return {ok:false,error:'Minima is busy.'};
    const turn = parsed.data;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(150_000)]);
    pending = controller;
    try {
      const notes: string[] = [];
      if (turn.useMemory && getKnowledge?.()) {
        const {knowledge,owner} = localMemory();
        const terms = [...new Set(turn.question.toLowerCase().match(/[\p{L}][\p{L}-]{3,35}/gu) ?? [])]
          .filter(word => !['what','when','which','where','this','that','with','from','give','please','solve','explain','about','does','would','could','answer'].includes(word)).slice(0,6);
        const matches = new Map<string,string>();
        for (const term of terms) {
          for (const entry of knowledge.search(owner,{query:term,includeEvidence:false,limit:2}).matches)
            if (matches.size < 3) matches.set(entry.id,entry.text);
        }
        notes.push(...knowledge.profile(owner).filter(entry => entry.folderId === 'global.learning-preferences').slice(0,2).map(entry => entry.text), ...matches.values());
      }
      const directive = turn.voice.live ? {...turn.voice,language:voice.readPrefs(voiceOwner()).language} : undefined;
      return await cloudflare.send(turn,directive,notes,signal);
    } catch {
      return {ok:false,error:'Minima could not prepare the Cloudflare request.'};
    } finally {
      if (pending === controller) pending = undefined;
    }
  });
  ipcMain.handle('ask-dot:send', async (e, text: unknown, previous: unknown, firstTurn: unknown, voiceMode: unknown, experimental:unknown): Promise<AskDotResult> => {
    authorize(e);
    if (typeof text !== 'string' || text.length > ASK_DOT_MAX || !text.trim()) return { ok: false, error: 'Enter a text prompt of 1 to 2,000 characters.' };
    if (pending || oauth) return { ok: false, error: 'Ask Dot is busy.' };
    const destination = target();
    if (!authorization || !destination) return { ok: false, error: 'Connect Slack before sending.' };
    if(experimental===true&&(!boardPilot||!destination.pilotChannelId||!authorization.memory))
      return {ok:false,error:'Experimental lectures need the private Dot + Slack memory relay.'};
    const controller = new AbortController();
    const deadline = AbortSignal.timeout(authorization.memory ? 210_000 : 120_000);
    const signal = AbortSignal.any([controller.signal, deadline]);
    pending = controller;
    try {
      let request = text;
      if (destination.pilotChannelId) {
        if (boardPilot) {
          if (text.length > PILOT_PROMPT_MAX) return { ok: false, error: 'This board pilot accepts up to 1,250 characters.' };
          const selection=voiceSendSchema.safeParse(voiceMode);
          const voiceDirective=selection.success && selection.data.live ? {...selection.data,language:voice.readPrefs(voiceOwner()).language} : undefined;
          if (authorization.memory) {
            const { knowledge, owner } = localMemory();
            const token = authorization.token;
            const answer = await askSlackMemory(api, destination, token, text,
              typeof previous === 'string' ? previous.slice(0, 330) : undefined, firstTurn === true, {
                profile: () => knowledge.profile(owner),
                search: filter => {
                  if (!filter.folderQuery) return knowledge.search(owner, filter);
                  const query = filter.folderQuery.toLocaleLowerCase('en').trim();
                  const words = query.split(/\s+/);
                  const folders = knowledge.listFolders().filter(f => f.kind === 'chapter' && (!filter.subjectId || f.parentId === filter.subjectId))
                    .filter(f => {
                      const name = f.name.toLocaleLowerCase('en');
                      return words.every(word => name.includes(word) || f.id.includes(word));
                    })
                    .sort((a,b) => Number(b.name.toLocaleLowerCase('en') === query) - Number(a.name.toLocaleLowerCase('en') === query))
                    .slice(0,5);
                  return { matches:[], relatedConcepts:[], folders };
                },
                apply: (key, ops) => { knowledge.apply(owner, key, ops); },
                verifyPrivate: stop => verifyPrivateSlackPilot(api, destination, token, stop),
              }, signal, undefined, voiceDirective,experimental===true);
            return { ok:true, text:answer };
          }
          const payload = pilotRequest(text, typeof previous === 'string' ? previous.slice(0, 330) : undefined,voiceDirective);
          if (!payload) return { ok: false, error: 'This message is too long for the private relay.' };
          request = payload;
        } else {
          if (app.isPackaged || text !== ASK_DOT_CHANNEL_TEST || channelTestSent) return { ok: false, error: 'Only one approved channel test is available.' };
          channelTestSent = true;
        }
      }
      const reply = await askSlackDot(api, destination, authorization.token, request, signal);
      return { ok: true, text: reply };
    } catch (error) {
      if (error instanceof SlackError && ['invalid_auth','token_expired','token_revoked'].includes(error.code)) authorization = undefined;
      return { ok: false, error: deadline.aborted ? 'No reply arrived in time. Check Slack before sending again.'
        : error instanceof SlackError && error.code === 'memory_channel_not_private' ? 'Not sent: the memory relay requires a private channel with only you and Dot.' : askDotError(error, 'Could not fetch the reply. Check the private Slack thread before sending again.') };
    } finally {
      if (pending === controller) pending = undefined;
    }
  });
  const startBackground = () => {
    try{activity.start();}catch{/* Activity cannot block the teaching board. */}
    runReport();
  };
  const open = (draft?: string) => {
    if (!boardOnly && !askDotEnabled()) return;
    if (draft?.trim()) dockDraft = draft;
    startBackground();
    if (window && !window.isDestroyed()) {
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
      if(dockDraft)window.webContents.send('ask-dot:dock-draft');
      return;
    }
    const { width, height } = screen.getPrimaryDisplay().workAreaSize;
    const win = new BrowserWindow({
      title: 'Minima', width: Math.min(1430, width - 30), height: Math.min(900, height - 24), minWidth: 380, minHeight: 420, frame: false, backgroundColor: '#17342c',
      show: false, autoHideMenuBar: true,
      webPreferences: { preload, partition: 'minima-ask-dot', sandbox: true, contextIsolation: true,
        nodeIntegration: false, webSecurity: true, devTools: !app.isPackaged },
    });
    window = win;
    // Keep these shortcuts local to this board without the stock Electron menu.
    win.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || input.alt) return;
      const fullscreen = input.key === 'F11' && !input.control && !input.meta && !input.shift;
      const primaryModifier = process.platform === 'darwin' ? input.meta && !input.control : input.control && !input.meta;
      const reload = input.key.toLowerCase() === 'r' && primaryModifier;
      if (!fullscreen && !reload) return;
      event.preventDefault();
      if (input.isAutoRepeat) return;
      if (fullscreen) {
        win.setFullScreen(!win.isFullScreen());
        return;
      }
      if (win.webContents.isLoadingMainFrame()) return;
      oauth?.abort();
      pending?.abort();
      voice.stopAll();
      if (input.shift) win.webContents.reloadIgnoringCache();
      else win.webContents.reload();
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', e => e.preventDefault());
    win.webContents.on('will-attach-webview', e => e.preventDefault());
    win.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    win.webContents.session.setPermissionCheckHandler(() => false);
    win.on('show', () => onBoardOpenChange?.(true));
    win.once('ready-to-show', () => win.show());
    win.once('closed', () => { window = undefined; oauth?.abort(); pending?.abort(); voice.stopAll(); onBoardOpenChange?.(false); });
    const load = () => {
      if (!devUrl) return win.loadFile(renderer, { query: { view: 'ask-dot' } });
      const url = new URL(devUrl);
      url.searchParams.set('view', 'ask-dot');
      return win.loadURL(url.toString());
    };
    void load().catch(() => { if (!win.isDestroyed()) win.close(); });
  };
  return Object.assign(open,{disableBlocking:activity.disableBlocking,startBackground,companionPrefs:()=>{
    try { return voice.readStudio(voiceOwner()); } catch { return null; }
  }});
}
