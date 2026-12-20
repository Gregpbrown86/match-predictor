// Fetches and caches raw data: results, odds, fixtures, players.
import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clubName } from './leagues.mjs';

export const DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'data');
const CACHE = join(DATA_DIR, 'cache');
const FPL = 'https://fantasy.premierleague.com/api';
const MIN = 60_000;

// Every source's spelling -> one name used throughout the app.
const ALIASES = {
  'Manchester City': 'Man City', 'Manchester United': 'Man United', 'Man Utd': 'Man United',
  Spurs: 'Tottenham', 'Coventry City': 'Coventry', 'Hull City': 'Hull', 'Ipswich Town': 'Ipswich',
  'Sheffield Utd': 'Sheffield United', 'Leeds United': 'Leeds', 'Newcastle United': 'Newcastle',
};
export const canon = (name) => ALIASES[name] ?? name;

export async function writeJson(file, value) {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(value));
  await rename(tmp, file);
}

export async function readJson(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')); } catch { return fallback; }
}

async function download(url) {
  const res = await fetch(url, {
    headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(40_000),
  });
  if (!res.ok) throw new Error(`${res.status} from ${new URL(url).host}`);
  return res.text();
}

// Returns cached text if younger than maxAge. If a download fails, falls back
// to an older copy and records that in `warnings`.
// shrink: turns the download into the (smaller) text worth keeping.
// steady: a source that only changes about once a day, so launches reuse it.
const ageLimit = new AsyncLocalStorage();
// Lowers every changing source's maximum age while `work` runs. Finished
// seasons never change, so they are always read from disk.
export const withOldestAllowed = (ms, work) => ageLimit.run(ms, work);

export async function cached(key, url, maxAge, warnings = [], { shrink, steady } = {}) {
  if (maxAge !== Infinity && !steady) maxAge = Math.min(maxAge, ageLimit.getStore() ?? Infinity);
  const file = join(CACHE, key);
  let age = Infinity;
  try { age = Date.now() - (await stat(file)).mtimeMs; } catch { /* not cached */ }
  if (age < maxAge) return readFile(file, 'utf8');
  try {
    const raw = await download(url);
    const text = shrink ? shrink(raw) : raw;
    await mkdir(CACHE, { recursive: true });
    await writeFile(file, text);
    return text;
  } catch (err) {
    if (age === Infinity) throw new Error(`Could not load ${key}: ${err.message}`);
    warnings.push(`${key} could not be refreshed (${err.message}); using a copy ${Math.round(age / MIN / 60)}h old`);
    return readFile(file, 'utf8');
  }
}

export function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const header = rows.shift().map((h) => h.replace(/^(\uFEFF|ï»¿)/, ''));
  return rows.filter((r) => r.length > 1)
    .map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}

const isoDate = (d) => {
  const [day, month, year] = d.split('/');
  return `${year.length === 2 ? `20${year}` : year}-${month}-${day}`;
};

// Bookmaker odds -> probabilities with the bookmaker's margin removed.
function marketOf(r) {
  for (const [h, d, a] of [['AvgH', 'AvgD', 'AvgA'], ['BbAvH', 'BbAvD', 'BbAvA'], ['B365H', 'B365D', 'B365A']]) {
    const inv = [r[h], r[d], r[a]].map((x) => 1 / Number(x));
    if (inv.every((x) => Number.isFinite(x) && x > 0)) {
      const sum = inv[0] + inv[1] + inv[2];
      return inv.map((x) => x / sum);
    }
  }
  return null;
}

// A season is named by its starting year: 2026 = 2026-27.
export const currentSeason = (now = new Date()) => now.getFullYear() - (now.getMonth() < 6 ? 1 : 0);
const two = (y) => String(y % 100).padStart(2, '0');
export const FIRST_SEASON = 2005;

const nameFor = (league) => (league.clubs ? (n) => clubName(league, n) : canon);

export async function loadResults(season, warnings, league) {
  const name = nameFor(league);
  const code = two(season) + two(season + 1);
  const maxAge = season === currentSeason() ? 60 * MIN : Infinity;
  const key = league.div === 'E0' ? `results-${code}.csv` : `results-${league.div}-${code}.csv`;
  let text;
  try { text = await cached(key, `https://www.football-data.co.uk/mmz4281/${code}/${league.div}.csv`, maxAge, warnings); } catch (err) {
    if (season !== currentSeason()) throw err;
    return []; // a new season's file appears only after its first matches
  }
  const num = (x) => (x === '' || x === undefined ? null : Number(x));
  return parseCsv(text).filter((r) => r.HomeTeam && r.FTHG !== '').map((r) => ({
    season, date: isoDate(r.Date), home: name(r.HomeTeam), away: name(r.AwayTeam),
    hg: Number(r.FTHG), ag: Number(r.FTAG), hst: num(r.HST), ast: num(r.AST), market: marketOf(r),
  }));
}

export async function loadUpcomingOdds(warnings, league) {
  const name = nameFor(league);
  const text = await cached('odds.csv', 'https://www.football-data.co.uk/fixtures.csv', 60 * MIN, warnings);
  return new Map(parseCsv(text).filter((r) => r.Div === league.div)
    .map((r) => [`${name(r.HomeTeam)}|${name(r.AwayTeam)}`, marketOf(r)]));
}

// Teams, players with injury status, every fixture, and recent minutes per player.
export async function loadFpl(warnings) {
  const [boot, fixtures] = (await Promise.all([
    cached('fpl-players.json', `${FPL}/bootstrap-static/`, 15 * MIN, warnings),
    cached('fpl-fixtures.json', `${FPL}/fixtures/`, 10 * MIN, warnings),
  ])).map((t) => JSON.parse(t));
  const teamName = new Map(boot.teams.map((t) => [t.id, canon(t.name)]));

  const rounds = boot.events.filter((e) => e.finished || e.is_current).slice(-8);
  const live = await Promise.all(rounds.map((e) => cached(`fpl-round-${currentSeason()}-${e.id}${e.data_checked ? '-final' : ''}.json`,
    `${FPL}/event/${e.id}/live/`, e.data_checked ? Infinity : 30 * MIN, warnings)));
  const minutes = new Map(); // player id -> total minutes over those rounds
  const teamGames = new Map(); // team id -> games finished in those rounds
  for (const text of live) {
    for (const el of JSON.parse(text).elements) minutes.set(el.id, (minutes.get(el.id) ?? 0) + el.stats.minutes);
  }
  const ids = new Set(rounds.map((e) => e.id));
  for (const f of fixtures) {
    if (!ids.has(f.event) || !f.finished_provisional) continue;
    for (const t of [f.team_h, f.team_a]) teamGames.set(t, (teamGames.get(t) ?? 0) + 1);
  }

  return {
    teams: [...teamName.values()],
    players: boot.elements.filter((p) => !p.removed).map((p) => ({
      name: p.web_name, team: teamName.get(p.team), status: p.status, news: p.news,
      chance: p.chance_of_playing_next_round, price: p.now_cost,
      share: Math.min(1, (minutes.get(p.id) ?? 0) / (90 * Math.max(1, teamGames.get(p.team) ?? 1))),
    })),
    fixtures: fixtures.filter((f) => f.kickoff_time).map((f) => ({
      id: f.id, round: f.event, kickoff: f.kickoff_time, home: teamName.get(f.team_h), away: teamName.get(f.team_a),
      started: !!f.started, finished: !!f.finished_provisional, hg: f.team_h_score, ag: f.team_a_score,
    })),
  };
}

// How much a player matters: share of recent minutes x how far their price
// sits above a squad filler (prices are in tenths of a million).
export const importance = (share, price) => share * Math.max(5, price - 35);

const ABSENCE_SEASONS = [2020, 2021, 2022, 2023, 2024, 2025];

// For past matches: the fraction of each team's important players who did not
// play a minute. Used only to measure how much absences really matter.
export async function loadPastAbsences(warnings) {
  const file = join(CACHE, 'absences-v1.json');
  const saved = await readJson(file, null);
  if (saved) return new Map(saved);
  const out = new Map();
  for (const season of ABSENCE_SEASONS) {
    const label = `${season}-${two(season + 1)}`;
    const rows = parseCsv(await cached(`players-${label}.csv`,
      `https://raw.githubusercontent.com/vaastav/Fantasy-Premier-League/master/data/${label}/gws/merged_gw.csv`, Infinity, warnings));
    const games = new Map(); // fixture|side -> appearances
    for (const r of rows) {
      if (!r.kickoff_time || r.position === 'AM') continue;
      const key = `${r.fixture}|${r.was_home === 'True' ? 'H' : 'A'}`;
      if (!games.has(key)) games.set(key, { fixture: r.fixture, when: r.kickoff_time, names: {}, players: new Map() });
      const g = games.get(key);
      g.names[r.team] = (g.names[r.team] ?? 0) + 1;
      g.players.set(r.element, { min: Number(r.minutes), price: Number(r.value) });
    }
    const byTeam = new Map(), byFixture = new Map();
    for (const [key, g] of games) {
      // A transferred player can carry the wrong club, so take the majority.
      const team = canon(Object.entries(g.names).sort((a, b) => b[1] - a[1])[0][0]);
      const side = key.endsWith('H') ? 'home' : 'away';
      if (!byTeam.has(team)) byTeam.set(team, []);
      byTeam.get(team).push(g);
      const f = byFixture.get(g.fixture) ?? {};
      byFixture.set(g.fixture, { ...f, [side]: { team, g } });
    }
    for (const list of byTeam.values()) {
      list.sort((a, b) => a.when.localeCompare(b.when));
      list.forEach((g, i) => {
        const recent = list.slice(Math.max(0, i - 8), i);
        if (recent.length < 4) { g.missing = null; return; }
        const load = new Map();
        for (const past of recent) for (const [id, p] of past.players) {
          const l = load.get(id) ?? { min: 0, price: p.price };
          load.set(id, { min: l.min + p.min, price: p.price });
        }
        let total = 0, gone = 0;
        for (const [id, l] of load) {
          const w = importance(l.min / (90 * recent.length), l.price);
          total += w;
          if (!(g.players.get(id)?.min > 0)) gone += w;
        }
        g.missing = total ? gone / total : 0;
      });
    }
    for (const { home, away } of byFixture.values()) {
      if (!home || !away || home.g.missing == null || away.g.missing == null) continue;
      out.set(`${season}|${home.team}|${away.team}`, [home.g.missing, away.g.missing]);
    }
  }
  await writeJson(file, [...out]);
  return out;
}
