import type { ReactNode } from 'react';

// Original line art; the page titles remain Minima's existing copy.
const scenes: Partial<Record<string, ReactNode>> = {
  memory: <><path d="m24 66 34-38 22 52 46-28-68-24m68 24 49-29 23 52-72-23m49-29 60 16-37 36M24 66l56 14" strokeWidth="1.55"/><circle cx="24" cy="66" r="5" stroke="none" fill="currentColor"/><circle cx="58" cy="28" r="5" stroke="none" fill="var(--accent)"/><circle cx="80" cy="80" r="5" stroke="none" fill="currentColor"/><circle cx="126" cy="52" r="9" stroke="none" fill="var(--accent)"/><circle cx="175" cy="23" r="5" stroke="none" fill="currentColor"/><circle cx="198" cy="75" r="5" stroke="none" fill="var(--accent)"/><circle cx="235" cy="39" r="5" stroke="none" fill="currentColor"/><circle cx="126" cy="52" r="16" stroke="var(--accent)" strokeDasharray="4 5"/></>,
  focus: <><g transform="rotate(9 130 55)"><path d="M100 13h61v7h-61ZM100 91h61v7h-61ZM106 21Q104 41 126 55Q102 76 106 90M155 21Q156 40 134 55Q157 73 155 90" strokeWidth="2.5"/><path fill="var(--accent)" fillOpacity=".4" stroke="var(--accent)" d="M115 34q8 4 31 0-5 11-16 17ZM112 86q6-5 18-10 14 6 19 10Z"/><path d="M130 54v18" strokeDasharray="1 5" stroke="var(--accent)"/></g><path d="M78 27Q21 27 31 69q5 21 45 11M182 71q36 6 47-15t-28-22" strokeDasharray="4 7"/></>,
  'daily-report': <><rect x="90" y="18" width="80" height="74" rx="6"/><path d="M90 40h80m-60-28v15m39-15v15"/><path d="m111 62 11 11 25-24" stroke="var(--accent)" strokeWidth="3"/><path d="M37 68h31m125-22h29m-23 38h36" strokeDasharray="3 6"/></>,
  activity: <><path d="M19 80H244M32 96V14m-4 5 4-7 4 7M236 75l9 5-9 4"/><path d="M36 67Q56 66 77 45T132 44T177 42L224 14m-13 0h14l-5 14" stroke="var(--accent)" strokeWidth="2.4"/><path d="M63 57v22m38-46v46m56-25v25m30-41v41m33-57v57" strokeDasharray="3 6"/></>,
  privacy: <><path d="M132 9q16 17 39 18 1 55-39 71-42-16-42-71 25-2 42-18Z M132 18q13 12 31 15-1 43-31 57-32-15-34-57 21-5 34-15Z"/><path d="m114 54 12 12 27-29" strokeWidth="3.5" stroke="var(--accent)"/><path d="M35 50h31m-18-9h21m129 13h27m-32 10h15"/></>,
  connections: <><g transform="rotate(-31 130 55)" strokeWidth="2.8"><rect x="64" y="33" rx="21" width="74" height="42"/><rect x="122" y="33" rx="21" width="74" height="42" stroke="var(--accent)"/><path d="M101 54h60"/></g><path d="M45 30Q12 72 46 91m171-14q37-41 1-63" strokeDasharray="4 6"/></>,
  storage: <><path d="M63 35h137L183 89H53Z" fill="currentColor" fillOpacity=".14"/><path d="M56 89 42 22h42l10 10h33M91 34 87 9h65l22 24M105 19h34m-33 7h25"/><path d="M127 43v33m-13-13 13 13 14-13" stroke="var(--accent)" strokeWidth="3"/></>,
};

export default function StudioSectionArtwork({ page }: { page: string }) {
  const scene = scenes[page];
  if (!scene) return null;
  return <svg className="studio-section-art" aria-hidden="true" viewBox="0 0 260 110" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    {scene}
    <path fill="var(--accent)" stroke="none" d="M22 13q1 6 6 7-5 1-6 7-1-6-6-7 5-1 6-7Zm216 68q1 5 5 6-4 1-5 6-1-5-5-6 4-1 5-6ZM66 89q1 3 3 4-2 1-3 4-1-3-3-4 2-1 3-4Z"/>
  </svg>;
}
