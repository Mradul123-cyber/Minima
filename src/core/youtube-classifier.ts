export type YoutubeClassification = 'productive' | 'distracting' | 'uncertain';
export type YoutubeMetadata = { title: string; channel?: string };

const learningFormat = /\b(?:tutorial|lecture|course|lesson|workshop|walkthrough|explained|how to|learn(?:ing)?|training|guide|class\s*(?:10|11|12)|chapter\s*\d+|past paper|exam prep|for beginners|practice problems|step by step)\b/u;
const education = /\b(?:jee|neet|ncert|math(?:ematics)?|calculus|algebra|geometry|trigonometry|statistics|physics|chemistry|biology|history|geography|economics|science|programming|python|javascript|typescript|excel|blender|guitar|piano|cooking|photography|drawing|painting|fitness|accounting|finance|grammar|vocabulary|interview prep|engineering|robotics|soldering|repair)\b/u;
const learningChannel = /\b(?:khan academy|crash course|crashcourse|mit opencourseware|freecodecamp(?: org)?|3blue1brown|nptel|physics wallah|vibrant academy|organic chemistry tutor)\b/u;
const entertainment = /\b(?:funny moments|funny clips|best memes|meme compilation|prank(?:s| compilation)?|try not to laugh|official music video|official lyric video|celebrity gossip|daily vlog|funniest moments|anime edit|fan edit|movie clips|movie trailer)\b/u;
const ambiguousStudy = /\b(?:study with me|study music|background music|white noise|asmr)\b/u;

export function classifyYoutube({ title, channel }: YoutubeMetadata): YoutubeClassification {
  const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const heading = normalize(title.slice(0, 200));
  const creator = normalize((channel || '').slice(0, 120));
  if (!heading || ambiguousStudy.test(heading)) return 'uncertain';
  const format = learningFormat.test(heading);
  const subject = education.test(heading);
  const evidenceFor = (format && subject) || (learningChannel.test(creator) && (format || subject));
  const evidenceAgainst = entertainment.test(heading);
  if (evidenceAgainst && (evidenceFor || format)) return 'uncertain';
  if (evidenceFor) return 'productive';
  if (evidenceAgainst) return 'distracting';
  return 'uncertain';
}
