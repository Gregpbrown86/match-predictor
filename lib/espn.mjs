// Fixtures, odds, squads and injuries from ESPN, and NBA/NFL history.
import { cached, currentSeason, parseCsv } from './data.mjs';
import { clubName, NFL_TEAMS } from './leagues.mjs';

const ESPN = 'https://site.api.espn.com/apis/site/v2/sports';
const NBA_DATA = 'https://github.com/sportsdataverse/sportsdataverse-data/releases/download';
const NFL_DATA = 'https://github.com/nflverse/nflverse-data/releases/download';
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

// American odds such as "-148", 215 or "EVEN" -> probability before removing the margin.
export function impliedChance(odds) {
  const n = /^even$/i.test(odds) ? 100 : Number(odds);
  if (!Number.isFinite(n) || Math.abs(n) < 100) return null;
  return n < 0 ? -n / (100 - n) : 100 / (n + 100);
}
export function fairOdds(list) {
  const p = list.map(impliedChance);
  if (p.some((x) => x == null)) return null;
  const sum = p.reduce((a, b) => a + b, 0);
  return p.map((x) => x / sum);
}

const slimScoreboard = (text) => JSON.stringify(JSON.parse(text).events.map((e) => {
  const c = e.competitions[0], o = c.odds?.[0];
  const side = (s) => c.competitors.find((t) => t.homeAway === s);
  const line = (s) => o?.moneyline?.[s]?.close?.odds ?? o?.moneyline?.[s]?.open?.odds ?? o?.[`${s}TeamOdds`]?.moneyLine ?? null;
  const team = (t) => ({ id: t.team.id, name: t.team.displayName, score: Number(t.score) });
  return {
    id: e.id, kickoff: new Date(e.date).toISOString(), type: e.season?.type, week: e.week?.number ?? null, neutral: !!c.neutralSite,
    state: e.status.type.state, done: !!e.status.type.completed, off: /POSTPONED|CANCEL/.test(e.status.type.name),
    home: team(side('home')), away: team(side('away')), odds: [line('home'), o?.drawOdds?.moneyLine ?? null, line('away')],
  };
}));
const scoreboard = async (league, dates, warnings) => JSON.parse(await cached(`${league.id}-games-${dates}.json`,
  `${ESPN}/${league.espn}/scoreboard?dates=${dates}&limit=400`, 10 * MIN, warnings, { shrink: slimScoreboard }));

// This month and next month.
async function months(league, now, warnings) {
  const keys = [0, 1].map((i) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i, 1)).toISOString().slice(0, 7).replace('-', ''));
  return (await Promise.all(keys.map((k) => scoreboard(league, k, warnings)))).flat().filter((e) => !e.off);
}

// ESPN gives no matchday, so a new round starts when a club would play twice or
// after a break of more than three days. Fixtures must be in date order.
export function groupRounds(fixtures) {
  let round = 1, last = null, clubs = new Set();
  for (const f of fixtures) {
    if (clubs.has(f.home) || clubs.has(f.away) || (last && Date.parse(f.kickoff) - last > 3 * DAY)) { round++; clubs = new Set(); }
    f.round = round;
    clubs.add(f.home).add(f.away);
    last = Date.parse(f.kickoff);
  }
}

// Same shape as loadFpl in data.mjs. These leagues have no free official injury
// list, so every player starts as available and only headlines change that.
export async function loadEspnSoccer(league, gamesPlayed, warnings) {
  const events = await months(league, new Date(), warnings);
  const name = (t) => clubName(league, t.name);
  const ids = new Map(events.flatMap((e) => [e.home, e.away]).map((t) => [name(t), t.id]));
  const fixtures = events.map((e) => ({
    id: `${name(e.home)}|${name(e.away)}`, kickoff: e.kickoff, home: name(e.home), away: name(e.away), started: e.state !== 'pre', finished: e.done,
    hg: e.done ? e.home.score : null, ag: e.done ? e.away.score : null, market: fairOdds(e.odds),
  })).sort((a, b) => a.kickoff.localeCompare(b.kickoff));
  groupRounds(fixtures.filter((f) => !f.started));
  const squads = await Promise.all([...ids].map(async ([team, id]) => {
    try {
      return JSON.parse(await cached(`${league.id}-squad-${id}.json`, `${ESPN}/${league.espn}/teams/${id}/roster`, DAY, warnings, {
        steady: true,
        shrink: (text) => JSON.stringify((JSON.parse(text).athletes ?? []).map((a) => {
          const stats = Object.fromEntries((a.statistics?.splits?.categories ?? []).flatMap((c) => c.stats).map((s) => [s.name, s.value]));
          return { name: a.displayName, last: a.lastName, apps: stats.appearances ?? 0, subs: stats.subIns ?? 0, goals: stats.totalGoals ?? 0 };
        })),
      })).map((p) => ({
        name: p.name, search: p.last || p.name, team, status: 'a', news: '', chance: null, price: 50 + 3 * p.goals,
        share: Math.min(1, Math.max(0, p.apps - 0.6 * p.subs) / Math.max(1, gamesPlayed.get(team) ?? p.apps)),
      }));
    } catch (err) { warnings.push(err.message); return []; }
  }));
  return { teams: [...ids.keys()], players: squads.flat(), fixtures };
}

// For each game: the share of each team's recent playing value that did not play.
// rows: { game, date, team, home, player, played, value }
export function missingByGame(rows, window, minimum) {
  const teams = new Map();
  for (const r of rows) {
    if (!teams.has(r.team)) teams.set(r.team, new Map());
    const games = teams.get(r.team);
    if (!games.has(r.game)) games.set(r.game, { game: r.game, date: r.date, home: r.home, players: new Map() });
    games.get(r.game).players.set(r.player, r);
  }
  const out = new Map();
  for (const games of teams.values()) {
    const list = [...games.values()].sort((a, b) => a.date.localeCompare(b.date) || a.game.localeCompare(b.game));
    list.forEach((g, i) => {
      const recent = list.slice(Math.max(0, i - window), i);
      if (recent.length < minimum) return;
      const value = new Map();
      for (const past of recent) for (const [id, p] of past.players) value.set(id, (value.get(id) ?? 0) + p.value);
      let total = 0, gone = 0;
      for (const [id, v] of value) { total += v; if (!g.players.get(id)?.played) gone += v; }
      const pair = out.get(g.game) ?? [null, null];
      pair[g.home ? 0 : 1] = total ? gone / total : 0;
      out.set(g.game, pair);
    });
  }
  return [...out].filter(([, p]) => p[0] != null && p[1] != null);
}

// Each player's average recent value for the team they last played for.
export function recentValue(rows, window) {
  const latest = new Map(), games = new Map();
  for (const r of rows) {
    if (!games.has(r.team)) games.set(r.team, new Map());
    games.get(r.team).set(r.game, r.date);
    if (r.played && (latest.get(r.player)?.date ?? '') <= r.date) latest.set(r.player, { date: r.date, team: r.team });
  }
  const recent = new Map([...games].map(([t, g]) => [t, new Set([...g].sort((a, b) => b[1].localeCompare(a[1])).slice(0, window).map((x) => x[0]))]));
  const players = new Map();
  for (const r of rows) {
    if (latest.get(r.player)?.team !== r.team || !recent.get(r.team).has(r.game)) continue;
    const p = players.get(r.player) ?? { id: r.player, name: r.name, team: r.team, position: r.position, weight: 0, share: 0 };
    p.weight += r.value / recent.get(r.team).size;
    p.share += r.share / recent.get(r.team).size;
    players.set(r.player, p);
  }
  return [...players.values()];
}

// --- NBA. Seasons are named by starting year; the source names them by ending year. ---
export const NBA_FIRST = 2005, NBA_PLAYERS_FROM = 2014;
const nbaBox = (text) => parseCsv(text).filter((r) => Number(r.team_id) <= 30).map((r) => {
  const n = (k) => Number(r[k]) || 0;
  const min = n('minutes');
  // "Game Score", a standard one-number summary of a box score, plus credit for minutes.
  const score = n('points') + 0.4 * n('field_goals_made') - 0.7 * n('field_goals_attempted') - 0.4 * (n('free_throws_attempted') - n('free_throws_made'))
    + 0.7 * n('offensive_rebounds') + 0.3 * n('defensive_rebounds') + n('steals') + 0.7 * n('assists') + 0.7 * n('blocks') - 0.4 * n('fouls') - n('turnovers');
  return { game: r.game_id, date: r.game_date, team: r.team_id, home: r.home_away === 'home', player: r.athlete_id, name: r.athlete_display_name,
    played: min > 0, value: min > 0 ? Math.max(0, score) + 0.15 * min : 0, share: Math.min(1, min / 36) };
});
const etDate = (iso) => new Date(Date.parse(iso) - 5 * HOUR).toISOString().slice(0, 10);

export async function loadNbaHistory(warnings) {
  const now = currentSeason(), seasons = Array.from({ length: now - NBA_FIRST + 1 }, (_, i) => NBA_FIRST + i);
  const optional = (season) => (err) => { if (season !== now) throw err; return '[]'; }; // a new season's file appears late
  const schedules = await Promise.all(seasons.map(async (s) => JSON.parse(await cached(`nba-results-${s}.json`,
    `${NBA_DATA}/espn_nba_schedules/nba_schedule_${s + 1}.csv`, s === now ? 6 * HOUR : Infinity, warnings, {
      steady: true,
      shrink: (text) => JSON.stringify(parseCsv(text).filter((r) => ['2', '3', '5'].includes(r.season_type) && Number(r.home_id) <= 30 && Number(r.away_id) <= 30)
        .map((r) => ({ id: r.game_id || r.id, season: s, date: r.game_date || etDate(r.date), home: r.home_id, away: r.away_id, homeName: r.home_display_name, awayName: r.away_display_name,
          hg: Number(r.home_score), ag: Number(r.away_score), neutral: r.neutral_site === 'true', done: r.status_type_completed === 'true' && Number(r.home_score) > 0 }))),
    }).catch(optional(s)))));
  const absences = new Map();
  for (const s of seasons.filter((x) => x >= NBA_PLAYERS_FROM && x < now)) {
    const list = JSON.parse(await cached(`nba-absences-${s}.json`, `${NBA_DATA}/espn_nba_player_boxscores/player_box_${s + 1}.csv`, Infinity, warnings,
      { shrink: (text) => JSON.stringify(missingByGame(nbaBox(text), 10, 5)) }));
    for (const [game, pair] of list) absences.set(game, pair);
  }
  const all = schedules.flat();
  const names = new Map(all.flatMap((g) => [[g.home, g.homeName], [g.away, g.awayName]])); // later seasons overwrite: today's names
  return { names, absences, games: all.filter((g) => g.done).map((g) => ({ ...g, home: names.get(g.home), away: names.get(g.away), market: null })) };
}

export async function loadNbaNow(league, history, warnings) {
  const now = new Date();
  // The daily results file can lag, so fill the gap since its last game day by day.
  const last = history.games.reduce((m, g) => (g.date > m ? g.date : m), '');
  const start = Math.max(Date.parse(last) || 0, now - 10 * DAY), days = [];
  for (let t = start; t <= +now + 5 * DAY; t += DAY) days.push(new Date(t - 5 * HOUR).toISOString().slice(0, 10).replaceAll('-', ''));
  const events = (await Promise.all([...new Set(days)].map((d) => scoreboard(league, d, warnings)))).flat();
  const rows = JSON.parse(await cached(`nba-players-now.json`, `${NBA_DATA}/espn_nba_player_boxscores/player_box_${currentSeason() + 1}.csv`, 6 * HOUR, warnings, {
    steady: true, shrink: (text) => JSON.stringify(recentValue(nbaBox(text), 10)),
  }).catch(() => '[]'));
  const fixtures = [...new Map(events.filter((e) => !e.off && [2, 3, 5].includes(e.type) && Number(e.home.id) <= 30 && Number(e.away.id) <= 30).map((e) => [e.id, e])).values()]
    .map((e) => ({ ...toFixture(e), date: etDate(e.kickoff), round: etDate(e.kickoff) }));
  return { fixtures, players: rows.map((p) => ({ ...p, team: history.names.get(p.team) })), injuries: await loadInjuries(league, warnings) };
}

// --- NFL ---
const NFL_PLAYERS_FROM = 2013;
const snapRows = (text) => parseCsv(text).map((r) => {
  const share = Math.max(Number(r.offense_pct) || 0, Number(r.defense_pct) || 0);
  return { game: r.game_id, date: `${r.season}-${String(r.week).padStart(2, '0')}`, team: NFL_TEAMS[r.team] ?? r.team, home: NFL_TEAMS[r.game_id.split('_')[3]] === (NFL_TEAMS[r.team] ?? r.team),
    player: r.pfr_player_id || r.player, name: r.player, position: r.position, played: share > 0 || Number(r.st_snaps) > 0, value: r.position === 'QB' ? 0 : share, share };
});
export async function loadNflHistory(warnings) {
  const now = currentSeason();
  const rows = JSON.parse(await cached('nfl-results.json', 'https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv', 60 * MIN, warnings, {
    shrink: (text) => JSON.stringify(parseCsv(text).map((r) => ({
      id: r.espn || r.game_id, key: r.game_id, season: Number(r.season), date: r.gameday, home: NFL_TEAMS[r.home_team], away: NFL_TEAMS[r.away_team],
      hg: Number(r.home_score), ag: Number(r.away_score), done: r.home_score !== '', neutral: r.location === 'Neutral',
      homeQb: r.home_qb_name || null, awayQb: r.away_qb_name || null, market: fairOdds([r.home_moneyline || NaN, r.away_moneyline || NaN]),
    }))),
  }));
  const absences = new Map();
  for (let s = NFL_PLAYERS_FROM; s < now; s++) {
    for (const [game, pair] of JSON.parse(await cached(`nfl-absences-${s}.json`, `${NFL_DATA}/snap_counts/snap_counts_${s}.csv`, Infinity, warnings,
      { shrink: (text) => JSON.stringify(missingByGame(snapRows(text), 6, 3)) }))) absences.set(game, pair);
  }
  return { games: rows.filter((g) => g.done), planned: new Map(rows.filter((g) => !g.done).map((g) => [g.id, g])), absences: new Map(rows.filter((g) => absences.has(g.key)).map((g) => [g.id, absences.get(g.key)])) };
}
export async function loadNflNow(league, history, warnings) {
  const players = JSON.parse(await cached('nfl-players-now.json', `${NFL_DATA}/snap_counts/snap_counts_${currentSeason()}.csv`, 6 * HOUR, warnings,
    { steady: true, shrink: (text) => JSON.stringify(recentValue(snapRows(text), 6)) }).catch(() => '[]'));
  const teams = new Set(Object.values(NFL_TEAMS));
  const fixtures = (await months(league, new Date(), warnings)).filter((e) => e.type >= 2 && teams.has(e.home.name) && teams.has(e.away.name)).map((e) => {
    const plan = history.planned.get(e.id);
    return { ...toFixture(e), date: etDate(e.kickoff), round: e.type === 2 ? e.week : 100 + e.week, roundLabel: e.type === 3 ? `Playoffs ${e.week}` : null,
      market: fairOdds([e.odds[0], e.odds[2]]) ?? plan?.market ?? null, homeQb: plan?.homeQb ?? null, awayQb: plan?.awayQb ?? null };
  });
  return { fixtures, players, injuries: await loadInjuries(league, warnings) };
}

const toFixture = (e) => ({ id: e.id, kickoff: e.kickoff, home: e.home.name, away: e.away.name, neutral: e.neutral, started: e.state !== 'pre', finished: e.done,
  hg: e.done ? e.home.score : null, ag: e.done ? e.away.score : null, market: fairOdds([e.odds[0], e.odds[2]]) });

async function loadInjuries(league, warnings) {
  return JSON.parse(await cached(`${league.id}-injuries.json`, `${ESPN}/${league.espn}/injuries`, 15 * MIN, warnings, {
    shrink: (text) => JSON.stringify(JSON.parse(text).injuries.flatMap((t) => t.injuries.filter((x) => x.status !== 'Active').map((x) => ({
      team: t.displayName, id: x.athlete.links?.[0]?.href.match(/\/id\/(\d+)/)?.[1] ?? null, name: x.athlete.displayName, position: x.athlete.position?.abbreviation,
      status: x.status, back: x.details?.returnDate ?? null, note: x.shortComment ?? [x.details?.type, x.details?.detail].filter(Boolean).join(', '),
    })))),
  }));
}
