// Reads recent headlines and turns them into two signals:
//  1. players reported injured or doubtful whom the official list still shows as fit
//  2. off-pitch trouble or good news at a club
import { cached, importance } from './data.mjs';
import { HEADLINE_NAMES } from './leagues.mjs';

const MAX_AGE = 5 * 24 * 3600_000;
const FULL_NAME = {
  'Man City': 'Manchester City', 'Man United': 'Manchester United', Tottenham: 'Tottenham Hotspur',
  Newcastle: 'Newcastle United', Leeds: 'Leeds United', Coventry: 'Coventry City', Hull: 'Hull City',
  Ipswich: 'Ipswich Town', "Nott'm Forest": 'Nottingham Forest', Brighton: 'Brighton Hove Albion',
  Chelsea: 'Chelsea FC', Arsenal: 'Arsenal FC', Liverpool: 'Liverpool FC', Everton: 'Everton FC',
  Fulham: 'Fulham FC', Brentford: 'Brentford FC', Bournemouth: 'AFC Bournemouth', Sunderland: 'Sunderland AFC',
};
const NICKNAMES = {
  'Man City': ['Man City', 'Manchester City'], 'Man United': ['Man United', 'Man Utd', 'Manchester United'],
  Tottenham: ['Tottenham', 'Spurs'], "Nott'm Forest": ["Nott'm Forest", 'Nottingham Forest', 'Forest'],
  'Aston Villa': ['Aston Villa', 'Villa'], 'Crystal Palace': ['Crystal Palace', 'Palace'],
  Wolves: ['Wolves', 'Wolverhampton'],
};
const nicknames = (team) => NICKNAMES[team] ?? HEADLINE_NAMES[team] ?? [team];

// "Injury update", "injury latest" and "injury crisis" name players without
// saying they are out, so the word "injury" alone is not enough.
const OUT = /\b(injured|(carrying|suffer(s|ed)?|picks? up|with) an? (\w+ )?injury|injury (blow|concern|scare|worry|doubt|setback|layoff|lay-off|problem)|ruled out|sidelined|doubt(ful)?|setback|limp(s|ed)|surgery|suspended|banned|(to|will|could|may|might) miss|misses (out|training)|out for (the|at least|up to|several|\w+ (weeks|months|games|matches)))\b/i;
const BACK = /\b(returns?|returned|back in|back from|fit again|fit to|recover(s|ed)|boost|available|comeback|in contention|eases|allays|plays down|no injury|avoids?)\b/i;
const IGNORE = /\b(women('s)?|female|wsl|u21s?|u18s?|under-21s?|academy|fantasy|fpl)\b/i;
const PAST = /\b(nearly|almost|years? (ago|on)|months? (ago|on)|former|ex-\w+|once|history|anniversary)\b/i;
const TROUBLE = /\b(sacked|sacks|faces? the sack|close .{0,30} sack|bust-up|unrest|dressing room (split|row)|transfer request|wants out|fan protests?|points deduction|investigation)\b/i;
const GOOD = /\b(signs new (deal|contract)|agrees new (deal|contract)|takeover (agreed|complete))\b/i;
const unescape = (s) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  .replace(/[‘’]/g, "'").trim();
const tag = (xml, name) => unescape((xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`)) ?? [])[1] ?? '');

export function parseFeed(xml, defaultSource, now = Date.now()) {
  return [...xml.matchAll(/<item[\s>][\s\S]*?<\/item>/g)].map(([item]) => {
    const source = tag(item, 'source') || defaultSource;
    let title = tag(item, 'title');
    if (source && title.endsWith(` - ${source}`)) title = title.slice(0, -source.length - 3);
    return { title, source, link: tag(item, 'link'), when: Date.parse(tag(item, 'pubDate')) };
  }).filter((n) => n.title && n.when > now - MAX_AGE && n.when < now + 3600_000 && /^https?:\/\//.test(n.link) && !IGNORE.test(n.title));
}

const plain = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const mentions = (text, name) => new RegExp(`(^|[^\\p{L}])${escapeRe(plain(name))}($|[^\\p{L}])`, 'u').test(plain(text));
const namesTeam = (title, team) => nicknames(team).some((n) => mentions(title, n));

// "M.Salah" -> "Salah". Two-letter leftovers are too ambiguous to search for.
const searchName = (p) => p.search ?? p.name.replace(/^(\p{Lu}\p{Ll}*\.)+\s*/u, '');

// perSearch: how many teams share one search. Google refuses too many in a row.
export async function loadNews(teams, warnings, { feeds, perSearch = 1 }) {
  const sorted = [...teams].sort(), groups = [];
  while (sorted.length) groups.push(sorted.splice(0, perSearch));
  const jobs = [
    ...feeds.map(([key, url, source]) => ({ key, url, source, team: null })),
    ...groups.map((group) => ({
      key: `news-${group.map((t) => plain(t).replace(/\W/g, '')).join('-')}.xml`, team: group.length === 1 ? group[0] : null, source: '',
      url: `https://news.google.com/rss/search?q=${encodeURIComponent(`(${group.map((t) => `"${FULL_NAME[t] ?? t}"`).join(' OR ')}) (injury OR "team news" OR doubt OR rumour OR sacked OR manager) when:5d`)}&hl=en-GB&gl=GB&ceid=GB:en`,
    })),
  ];
  const items = [];
  let failed = 0;
  const work = [...jobs];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let job; (job = work.shift());) {
      try {
        const problems = [];
        const xml = await cached(job.key, job.url, 15 * 60_000, problems, { steady: true });
        failed += problems.length;
        for (const n of parseFeed(xml, job.source)) items.push({ ...n, team: job.team });
      } catch { failed++; }
    }
  }));
  if (failed) warnings.push(`${failed} of ${jobs.length} headline searches could not be refreshed, so some recent news may be missing`);
  return items;
}

export function readNews(items, teams, players) {
  const out = new Map(teams.map((t) => [t, { doubts: new Map(), mood: 0, headlines: [] }]));
  for (const team of teams) {
    const result = out.get(team);
    const seen = new Set();
    const mine = items.filter((n) => {
      const key = n.title.toLowerCase();
      if (seen.has(key) || !(n.team === team || (n.team === null && namesTeam(n.title, team)))) return false;
      seen.add(key);
      return true;
    }).sort((a, b) => b.when - a.when);

    // Only players who matter and whom the official list calls fully fit.
    const watch = players.filter((p) => p.team === team && p.status === 'a' && p.share >= 0.35 && searchName(p).length >= 4);
    const evidence = new Map();
    let trouble = 0, good = 0;
    for (const n of mine) {
      let used = false;
      // Judge each clause alone, so "Smith returns but Jones ruled out" splits correctly.
      for (const clause of n.title.split(/[,;:|]| but | while | as | - | – /i)) {
        const bad = OUT.test(clause) && !BACK.test(clause);
        const back = BACK.test(clause);
        if (!bad && !back) continue;
        for (const p of watch) {
          if (!mentions(clause, searchName(p)) || !(namesTeam(n.title, team))) continue;
          const e = evidence.get(p.name) ?? { p, bad: new Set(), back: new Set(), item: n };
          (bad ? e.bad : e.back).add(n.source);
          if (bad) e.item = n;
          evidence.set(p.name, e);
          used = true;
        }
      }
      // Mood only counts when this is the one club in the headline.
      const others = teams.filter((t) => t !== team && namesTeam(n.title, t));
      if (namesTeam(n.title, team) && !others.length && !PAST.test(n.title)) {
        if (TROUBLE.test(n.title)) { trouble++; used = true; n.kind = 'bad'; }
        else if (GOOD.test(n.title)) { good++; used = true; n.kind = 'good'; }
      }
      if (used) result.headlines.push(n);
    }
    for (const [name, e] of evidence) {
      const net = e.bad.size - e.back.size;
      // One outlet = 25% chance of missing out; three or more independent ones = 60%.
      if (net > 0) result.doubts.set(name, { chanceOut: net >= 3 ? 0.6 : net === 2 ? 0.4 : 0.25, outlets: e.bad.size, title: e.item.title, weight: importance(e.p.share, e.p.price) });
    }
    result.mood = Math.max(-1, Math.min(1, (good - trouble) / 5));
    if (!result.headlines.length) result.headlines = mine.filter((n) => namesTeam(n.title, team));
    result.headlines = result.headlines.slice(0, 4).map(({ title, source, link, when, kind }) => ({ title, source, link, when, kind }));
  }
  return out;
}
