// Brings everything together into one prediction per fixture.
import { join } from 'node:path';
import {
  currentSeason, DATA_DIR, FIRST_SEASON, importance, loadFpl, loadPastAbsences, loadResults,
  loadUpcomingOdds, readJson, writeJson,
} from './data.mjs';
import { loadEspnSoccer, loadNbaHistory, loadNbaNow, loadNflHistory, loadNflNow } from './espn.mjs';
import { leagueById } from './leagues.mjs';
import { buildRows, lean, outcome, pick, probabilities, train } from './model.mjs';
import { loadNews, readNews } from './news.mjs';
import { band, LIKELY_TIE, tieMargin } from './settings.mjs';
import { buildTwoWay, chances, parts, trainTwoWay } from './twoway.mjs';

const DAY = 24 * 3600_000;
// Off-pitch mood has no history to test against, so its effect is kept tiny.
const MOOD_EFFECT = 0.04;
const RUMOUR_WINDOW = 8 * DAY; // today's rumours say little about later matches

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

// Reads "Expected back 27 Dec" or "Suspended until 26 Dec".
export function returnDate(news, now) {
  const m = news?.match(/(?:back|until)\s+(\d{1,2})\s+([A-Za-z]{3})/i);
  const month = m ? MONTHS.indexOf(m[2].toLowerCase()) : -1;
  if (month < 0) return null;
  const year = now.getUTCFullYear();
  const d = new Date(Date.UTC(year, month, Number(m[1])));
  // Dates carry no year: pick the one nearest to now.
  if (d - now > 200 * DAY) d.setUTCFullYear(year - 1);
  else if (now - d > 165 * DAY) d.setUTCFullYear(year + 1);
  return d;
}

// Probability that a player misses a match at `kickoff`.
export function chanceOut(p, kickoff, now) {
  if (p.status === 'a') return 0;
  const back = returnDate(p.news, now);
  if (back && back <= kickoff) return p.status === 's' ? 0 : 0.4; // due back, but may not be match fit
  if (back) return 1;
  if (p.status === 'd') return 1 - (p.chance ?? 50) / 100;
  return 1;
}

const CHANCE_OUT = { Out: 1, 'Injured Reserve': 1, Suspension: 1, Doubtful: 0.9, Questionable: 0.35, 'Day-To-Day': 0.4 };
// Probability that a player on the NBA or NFL injury list misses a game on `date`.
export function listedOut(injury, date) {
  const chance = CHANCE_OUT[injury.status] ?? 0.5;
  // Return dates are estimates, so a player due back is still not certain to play.
  return injury.back && injury.back < date ? Math.min(chance, 0.4) : chance;
}
// Sources spell names differently: "Ja'Marr Chase Jr." and "JaMarr Chase".
export const sameName = (s) => s.normalize('NFD').replace(/[^A-Za-z ]/g, '').replace(/ (jr|sr|ii|iii|iv)$/i, '').toLowerCase().trim();

export function teamNews(team, players, news, kickoff, now, date) {
  const squad = players.filter((p) => p.team === team);
  const doubts = kickoff - now < RUMOUR_WINDOW ? news.get(team)?.doubts : null;
  let total = 0, gone = 0;
  const absent = [];
  for (const p of squad) {
    const w = p.weight ?? importance(p.share, p.price);
    total += w;
    const rumour = doubts?.get(p.name);
    const out = p.status === 'a' ? rumour?.chanceOut ?? 0 : p.injury ? listedOut(p.injury, date) : chanceOut(p, kickoff, now);
    gone += w * out;
    if (out > 0 && p.share >= 0.15) {
      absent.push({ name: p.name, out, weight: w * out, rumour: !!rumour, note: rumour ? `reported by ${rumour.outlets} outlet${rumour.outlets > 1 ? 's' : ''}: "${rumour.title}"` : p.news });
    }
  }
  absent.sort((a, b) => b.weight - a.weight);
  return { missing: total ? gone / total : 0, absent };
}

const learned = new Map(); // league id -> { key, model, ratings }
function learn(league, key, build) {
  if (learned.get(league.id)?.key !== key) learned.set(league.id, { key, ...build() });
  return learned.get(league.id);
}

const reasons = (home, away, news, g) => ({
  absences: away.missing - home.missing, homeMissing: home.missing, awayMissing: away.missing,
  homeOut: home.absent.slice(0, 6), awayOut: away.absent.slice(0, 6),
  homeNews: news.get(g.home).headlines, awayNews: news.get(g.away).headlines,
});

// The next few rounds that have not started.
function comingUp(fixtures, now, count = 3) {
  const upcoming = fixtures.filter((f) => !f.started && new Date(f.kickoff) > now).sort((a, b) => a.kickoff.localeCompare(b.kickoff));
  const rounds = [...new Set(upcoming.map((f) => f.round))].slice(0, count);
  return upcoming.filter((f) => rounds.includes(f.round));
}

// The other football leagues have no free player history, so reported absences
// count as much as they were measured to in the Premier League.
const BORROWED_ABSENCE = { absence: { k: 0.33 }, absenceWithOdds: { k: 0.23 } };

async function soccer(league, now, season, warnings) {
  const epl = league.id === 'epl';
  const seasons = Array.from({ length: season - FIRST_SEASON + 1 }, (_, i) => FIRST_SEASON + i);
  const [history, absences, odds] = await Promise.all([
    Promise.all(seasons.map((s) => loadResults(s, warnings, league))), epl ? loadPastAbsences(warnings) : null,
    loadUpcomingOdds(warnings, league).catch((e) => { warnings.push(e.message); return new Map(); }),
  ]);
  const matches = history.flat(), played = new Map();
  for (const m of matches.filter((x) => x.season === season)) for (const t of [m.home, m.away]) played.set(t, (played.get(t) ?? 0) + 1);
  const live = epl ? await loadFpl(warnings) : await loadEspnSoccer(league, played, warnings);
  const news = readNews(await loadNews(live.teams, warnings, league), live.teams, live.players);

  // The results file lags a few days, so add recent scores from the fixture list.
  const known = new Set(matches.filter((m) => m.season === season).map((m) => `${m.home}|${m.away}`));
  for (const f of live.fixtures) {
    if (f.finished && f.hg != null && !known.has(`${f.home}|${f.away}`)) {
      matches.push({ season, date: f.kickoff.slice(0, 10), home: f.home, away: f.away, hg: f.hg, ag: f.ag, hst: null, ast: null, market: null });
    }
  }
  const { model, ratings } = learn(league, matches.length, () => {
    const built = buildRows(matches, absences);
    return { model: { ...train(built.rows), ...(epl ? {} : BORROWED_ABSENCE) }, ratings: built.ratings };
  });
  const everPlayed = new Set(matches.flatMap((m) => [m.home, m.away]));
  for (const t of live.teams) if (!everPlayed.has(t)) warnings.push(`No past results found for ${t}, so its picks are less certain`);

  const games = comingUp(live.fixtures, now).map((f) => {
    const kickoff = new Date(f.kickoff);
    const market = odds.get(`${f.home}|${f.away}`) ?? f.market ?? null;
    const x = ratings.features(f.home, f.away);
    const home = teamNews(f.home, live.players, news, kickoff, now);
    const away = teamNews(f.away, live.players, news, kickoff, now);
    const mood = kickoff - now < RUMOUR_WINDOW ? news.get(f.home).mood - news.get(f.away).mood : 0;
    const p = probabilities(model, x, market, [home.missing, away.missing], MOOD_EFFECT * mood);
    const { strength, form } = lean(model, x);
    return { ...f, p, choice: pick(p, tieMargin(!!market, league.id)), why: { strength, form, market, mood, ...reasons(home, away, news, f) } };
  });
  return { games, results: matches.filter((m) => m.season === season) };
}

async function american(league, now, season, warnings) {
  const nba = league.sport === 'nba';
  const history = await (nba ? loadNbaHistory : loadNflHistory)(warnings);
  const live = await (nba ? loadNbaNow : loadNflNow)(league, history, warnings);
  const played = [...history.games], known = new Set(played.map((g) => g.id));
  for (const f of live.fixtures) if (f.finished && !known.has(f.id)) played.push({ ...f, season, market: null });
  const { model, ratings } = learn(league, played.length, () => {
    const built = buildTwoWay(league.sport, played, history.absences);
    built.ratings.startSeason(season);
    return { model: trainTwoWay(league.sport, built.rows), ratings: built.ratings };
  });

  const listed = new Map(live.injuries.flatMap((i) => [[i.id, i], [`${i.team}|${sameName(i.name)}`, i]]));
  const players = live.players.map((p) => {
    const injury = (nba && listed.get(p.id)) || listed.get(`${p.team}|${sameName(p.name)}`);
    return { ...p, search: p.name, status: injury ? 'listed' : 'a', news: injury && `${injury.status}. ${injury.note}`, injury };
  });
  const upcoming = comingUp(live.fixtures, now);
  const teams = [...new Set(upcoming.flatMap((g) => [g.home, g.away]))];
  const news = readNews(teams.length ? await loadNews(teams, warnings, league) : [], teams, players);
  // Rest depends on games still to be played before this one.
  const lastBefore = (team, date) => live.fixtures.filter((x) => x.date < date && (x.home === team || x.away === team)).map((x) => x.date).sort().at(-1);

  // Chance that a backup quarterback starts. Adds the usual starter to the absences.
  const backupChance = (team, planned, side, date) => {
    const usual = nba ? null : ratings.usualStarter(team);
    if (!usual) return 0;
    const injury = listed.get(`${team}|${sameName(usual)}`);
    const out = Math.max(injury ? listedOut(injury, date) : 0, ratings.isBackup(team, planned) ? 1 : 0);
    side.absent = side.absent.filter((p) => sameName(p.name) !== sameName(usual));
    if (out) side.absent.unshift({ name: `${usual} (quarterback)`, out, weight: out, note: injury ? `${injury.status}. ${injury.note}` : `${planned} is listed to start` });
    return out;
  };

  const games = upcoming.map((f) => {
    const kickoff = new Date(f.kickoff);
    const x = ratings.features({ ...f, homeLast: lastBefore(f.home, f.date), awayLast: lastBefore(f.away, f.date) });
    const home = teamNews(f.home, players, news, kickoff, now, f.date);
    const away = teamNews(f.away, players, news, kickoff, now, f.date);
    const backup = [backupChance(f.home, f.homeQb, home, f.date), backupChance(f.away, f.awayQb, away, f.date)];
    const mood = kickoff - now < RUMOUR_WINDOW ? news.get(f.home).mood - news.get(f.away).mood : 0;
    const p = chances(model, { f: x, missing: [home.missing, away.missing], backup }, f.market, MOOD_EFFECT * mood);
    const { strength, form, rest } = parts(model, x);
    // Doubled to match the home-minus-away scale the page uses for football.
    const why = { strength: 2 * strength, form: 2 * form, rest: 2 * rest, market: f.market && [f.market[0], 0, f.market[1]], mood, ...reasons(home, away, news, f) };
    why.absences += 0.25 * (backup[1] - backup[0]);
    return { ...f, p, choice: p[0] >= p[2] ? 0 : 2, why };
  });
  return { games, results: played.filter((g) => g.season === season) };
}

export async function predict(id = 'epl') {
  const league = leagueById(id), warnings = [], now = new Date(), season = currentSeason(now);
  const { games, results } = await (league.twoWay ? american : soccer)(league, now, season, warnings);

  const file = join(DATA_DIR, id === 'epl' ? 'predictions.json' : `predictions-${id}.json`);
  const log = await readJson(file, {});
  for (const g of games) log[`${season}-${g.id}`] = { home: g.home, away: g.away, kickoff: g.kickoff, choice: g.choice, made: now.toISOString() };
  // Score earlier picks. A pick stops changing once its match kicks off.
  const pair = (r) => `${r.home}|${r.away}`;
  const scores = new Map(results.map((r) => [league.twoWay ? String(r.id) : pair(r), r]));
  const record = { played: 0, right: 0, recent: [] };
  for (const [key, entry] of Object.entries(log)) {
    if (!key.startsWith(`${season}-`) || entry.made >= entry.kickoff) continue;
    const r = scores.get(league.twoWay ? key.slice(5) : pair(entry));
    if (!r) continue;
    const ok = outcome(r) === entry.choice;
    record.played++; record.right += ok;
    record.recent.push({ home: entry.home, away: entry.away, hg: r.hg, ag: r.ag, choice: entry.choice, ok, kickoff: entry.kickoff });
  }
  record.recent = record.recent.sort((a, b) => b.kickoff.localeCompare(a.kickoff)).slice(0, 10);
  await writeJson(file, log);

  return {
    league: { id, name: league.name, twoWay: !!league.twoWay, roundName: league.roundName ?? null, officialInjuries: !!league.officialInjuries },
    made: now.toISOString(), record, warnings,
    games: games.map((g) => ({
      id: g.id, round: g.round, roundLabel: g.roundLabel ?? null, kickoff: g.kickoff, home: g.home, away: g.away,
      choice: g.choice, p: g.p, confidence: band(g.p, g.choice, league.twoWay), likelyTie: g.p[1] >= LIKELY_TIE, why: g.why,
    })),
    backtest: await readJson(join(DATA_DIR, id === 'epl' ? 'backtest.json' : `backtest-${id}.json`), null),
  };
}
