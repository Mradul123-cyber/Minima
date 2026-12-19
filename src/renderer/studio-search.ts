import type { StudioPage } from './AskDotStudio';

type Anchor = { readonly kind: 'text' | 'heading' | 'aria'; readonly label: string };
type Entry = readonly [string, string, string?, Anchor?];
export type StudioSearchItem = { key: string; page: StudioPage; label: string; keywords: string; section?: string; anchor?: Anchor };
const heading = (label: string): Anchor => ({ kind: 'heading', label });
const aria = (label: string): Anchor => ({ kind: 'aria', label });
const text = (label: string): Anchor => ({ kind: 'text', label });
const labels = {
  general: [
    ['Edit profile','Profile','name initials color class grade exam year',aria('Edit profile')],
    ['Target exam','General','jee main mains advanced both tests syllabus',heading('Target exam')],
    ['Everyday preferences','General','general defaults basics',heading('Everyday preferences')],
    ['New conversations','Everyday preferences','new chat automatic manual topic'],
    ['Enter to send','Everyday preferences','enter ctrl enter shift enter newline submit',aria('Enter to send')],
    ['Resume last conversation','Everyday preferences','continue reopen last saved conversation startup',aria('Resume last conversation')],
    ['Launch at startup','Everyday preferences','start windows sign in launch login',aria('Launch at startup')],
    ['Keyboard shortcuts','Everyday preferences','hotkeys keys ctrl k f11 reload ctrl shift r',aria('Keyboard shortcuts')],
  ],
  appearance: [
    ['Study board','Appearance','board looks design',heading('Study board')],
    ['Theme','Study board','light dark blackboard whiteboard ivory emerald settings theme board theme color',aria('Theme')],
    ['Lesson text size','Study board','font zoom reading large extra large',aria('Lesson text size')],
    ['Chalk sketches','Study board','welcome art drawings annotations illustration',aria('Chalk sketches')],
    ['Companion & dock','Appearance','floating goku orb pet dock',heading('Companion & dock')],
    ['Show companion','Companion & dock','visibility floating pet goku',aria('Show companion')],
    ['Companion style','Companion & dock','pet orbit nova pearl character appearance',aria('Companion style')],
    ['Companion size','Companion & dock','small medium large character',aria('Companion size')],
    ['Dock position','Companion & dock','left right bottom place',aria('Dock position')],
    ['Animations','Companion & dock','motion reduced animations disable',aria('Animations')],
  ],
  voice: [
    ['Teaching voice','Voice & teaching','aarav mira narration sound preview tts',heading('Teaching voice')],
    ['Aarav','Teaching voice','male voice narration preview',aria('Preview Aarav')],
    ['Mira','Teaching voice','female voice narration preview',aria('Preview Mira')],
    ['Spoken language','Speech','hinglish hindi english voice language audio',aria('Spoken language')],
    ['Playback speed','Speech','speed 0.5x 2x audio rate slower faster narration',aria('Playback speed')],
    ['Teaching mode','Speech','static live narration read aloud reveal answer',aria('Teaching mode')],
    ['Device voice typing','Voice input','microphone mic windows dictation speech input device settings',aria('Device voice typing')],
    ['Voice activity','Voice & teaching','usage cache credits cost narration stats advanced',text('Voice activity (advanced)')],
  ],
  memory: [
    ['Global and chapter memory','Memory','chapters global learning knowledge graph subject',aria('Memory scope')],
    ['Search concepts','Memory','tag topic find recall knowledge graph',aria('Search concepts')],
    ['Memory type','Memory','weak points strong points goals mistake misconception categories filter',aria('Memory type')],
    ['Clear memories','Memory','delete erase memory data',aria('Clear memories')],
  ],
  focus: [
    ['Activity monitoring','Focus','turn on off tracking continuous screen time',aria('Activity monitoring')],
    ['Distraction reminders','Focus','notifications break alert nudge',aria('Distraction reminders')],
    ['Clock tick sound','Focus','timer countdown ticking volume daily time',aria('Clock tick sound')],
    ['Block distractions','Focus','block restrict apps and websites override',aria('Block distractions')],
    ['Strict block','Focus','daily shared 30 minute website limit lock',aria('Strict block')],
    ['Manage distractions','Focus','always distracting smart monitoring youtube list',heading('Manage distractions')],
    ['Add distraction','Manage distractions','website app youtube add rule',text('Add distraction')],
  ],
  'daily-report': [
    ['Generate daily reports','Daily Report','enable disable yesterday study recap dot report sharing',aria('Generate daily reports')],
    ['Report time','Daily Report','schedule daily report generation local hour',aria('Report time')],
    ['Report date','Daily Report','previous day report history yesterday dates',aria('Report date')],
  ],
  activity: [
    ['Activity range','Activity','day week month date daily weekly monthly report',aria('Activity range')],
    ['Productive time','Activity','usage chart activity graph',heading('Productive time')],
    ['Edit goal','Activity','daily productive goal duration target minutes',text('Edit goal')],
    ['Apps & websites','Activity','app site usage time domain browsers',heading('Apps & websites')],
    ['Distraction insights','Activity','distracting time platform times distracted longest distraction peak distraction hour',heading('Distraction insights')],
  ],
  privacy: [
    ['Activity access','Privacy & permissions','consent tracking authorization device settings',heading('Activity access')],
    ['App activity permission','Activity access','tracking foreground apps applications observe permissions',aria('App activity permission')],
    ['Website activity permission','Activity access','active sites track browser browser integration optional extension focus link chrome edge install setup manage website access manage access',aria('Website activity permission')],
    ['Private windows','Activity access','include private windows incognito inprivate browser activity tracking',aria('Private windows')],
    ['Data controls','Privacy & permissions','retention exclude storage clear data settings',heading('Data controls')],
    ['Activity retention','Data controls','60 days delete age inactivity logs'],
    ['Never track list','Data controls','exclude exclusions apps urls domains privacy allowlist',text('Edit never track list')],
    ['Clear activity history','Data controls','erase remove recorded activity',text('Clear history')],
    ['Revoke all activity access','Data controls','disable turn off permissions access',text('Revoke all activity access')],
  ],
  connections: [
    ['Slack','Learning companion','authorize disconnect connect chat dot relay private slack',heading('Slack')],
    ['Vibrant Academy','Coaching platforms','coaching provider notes integration'],
  ],
  storage: [
    ['Clear all chats','Personal data','delete all conversations history erase local chats',text('Clear all chats')],
    ['Manage storage','Storage & data','files categories storage cleanup',heading('Manage storage')],
    ['Clear voice cache','Manage storage','delete recordings audio speech cached clear',text('Clear voice cache')],
    ['Export memories','Personal data','export knowledge graph download learning profile json',text('Export memories')],
    ['Restore backup','Personal data','import recover restore local Minima backup',text('Restore backup')],
    ['Full backup','Personal data','export settings chats memories encrypted backup',text('Full backup')],
    ['Manage memories','Personal data','edit remove delete knowledge graph'],
    ['Manage activity history','Personal data','delete retention activity history'],
  ],
  about: [
    ['Installed version','About Minima','version app software build release'],
    ['Keyboard help','About Minima','keyboard shortcuts ctrl k f11 esc'],
    ['Your data','Privacy & credits','what collected data collection privacy personal settings enable permissions',aria('Your data')],
    ['Licences and credits','Privacy & credits','licenses fonts inter lora caveat manrope lucide artwork copyright',aria('Licences and credits')],
  ],
} satisfies Record<StudioPage, readonly Entry[]>;

export const studioSettingEntries: StudioSearchItem[] = Object.entries(labels).flatMap(([page, raw]) =>
  (raw as readonly Entry[]).map(([label,section,keywords='',anchor=text(label)],index) =>
    ({key:page+'-'+index,page:page as StudioPage,label,section,keywords,anchor})),
);
export const normalizeSettingText = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu,' ').trim();
export function rankStudioSearch(items: readonly StudioSearchItem[], query: string) {
  const normalized=normalizeSettingText(query);
  if (!normalized) return [];
  const terms=normalized.split(' ');
  return items.flatMap(item=>{
    const label=normalizeSettingText(item.label);
    const haystack=normalizeSettingText([item.label,item.section,item.keywords].filter(Boolean).join(' '));
    if(!terms.every(term=>haystack.includes(term)))return [];
    const score=(label===normalized?120:label.startsWith(normalized)?85:label.includes(normalized)?55:0)
      +terms.filter(term=>label.includes(term)).length*7 +(item.anchor?15:0);
    return [{item,score}];
  }).sort((a,b)=>b.score-a.score).map(({item})=>item).slice(0,24);
}

const rows = '.sg-pref,.sa-row,.sv-row,.studio-system-row,.activity-setting-row,.studio-row,fieldset';
export function resolveStudioAnchor(root: HTMLElement, entry: StudioSearchItem): { node: HTMLElement; highlight: HTMLElement } | undefined {
  const anchor=entry.anchor;
  if(!anchor)return;
  const match=normalizeSettingText(anchor.label);
  const headingNodes='h2,h3,h4';
  const textNodes='strong,label,summary,button,h2,h3,h4';
  const ariaNodes='[aria-label]';
  const select=anchor.kind==='aria'?ariaNodes:anchor.kind==='heading'?headingNodes:textNodes;
  const target=[...root.querySelectorAll<HTMLElement>(select)].find(element=>{
    if(!element.getClientRects().length)return false;
    const candidate=anchor.kind==='aria'?element.getAttribute('aria-label'):element.textContent;
    return normalizeSettingText(candidate??'')===match;
  });
  if(!target)return;
  const row = anchor.kind==='heading' ? undefined : target.closest<HTMLElement>(rows)??undefined;
  const control='button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary,a[href]';
  const node=target.matches(control)?target:row?.querySelector<HTMLElement>(control)??(anchor.kind==='aria'?target.querySelector<HTMLElement>(control):null)??target;
  return { node,highlight:row??target };
}
