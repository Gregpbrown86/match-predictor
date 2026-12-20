// Replays past seasons: node backtest.mjs [league]. Each season is predicted by
// a model trained only on the seasons before it. Missing players are taken from each
// team's previous game, because who really played is only known afterwards; "with
// hindsight" shows the score when that is used anyway. The NFL test does use the
// quarterback who started, as teams normally name him before the game.
import { join } from 'node:path';
import { currentSeason, DATA_DIR, FIRST_SEASON, loadPastAbsences, loadResults, readJson, writeJson } from './lib/data.mjs';
import { fairOdds, loadNbaHistory, loadNflHistory } from './lib/espn.mjs';
import { LEAGUES } from './lib/leagues.mjs';
import { addKnownMissing, buildRows, pick, probabilities, train } from './lib/model.mjs';
import { band, LIKELY_TIE, TIE_MARGIN } from './lib/settings.mjs';
import { buildTwoWay, chances, trainTwoWay } from './lib/twoway.mjs';

const FROM = 2018;
const pct = (x) => `${(100 * x).toFixed(1)}%`;

function score(set, probs, choose) {
  let right = 0, loss = 0, ties = 0, tiesRight = 0;
  for (const r of set) {
    const p = probs(r), c = choose(p);
    right += c === r.y; loss -= Math.log(p[r.y]);
    if (c === 1) { ties++; tiesRight += r.y === 1; }
  }
  return { n: set.length, accuracy: right / set.length, logLoss: loss / set.length, ties, tiesRight };
}
const show = (name, s) => console.log(name.padEnd(34), pct(s.accuracy), 'log loss', s.logLoss.toFixed(4), `n ${s.n}`, s.ties ? `ties called ${s.ties} (${pct(s.tiesRight / s.ties)} right)` : '');

async function soccer(league, warnings) {
  const seasons = Array.from({ length: currentSeason() - FIRST_SEASON + 1 }, (_, i) => FIRST_SEASON + i);
  const matches = (await Promise.all(seasons.map((s) => loadResults(s, warnings, league)))).flat();
  const rows = addKnownMissing(buildRows(matches, league.id === 'epl' ? await loadPastAbsences(warnings) : null).rows);
  const tested = [];
  for (const season of seasons.filter((s) => s >= FROM)) {
    const model = train(rows.filter((r) => r.season < season));
    for (const r of rows.filter((x) => x.season === season && x.market)) {
      tested.push({
        ...r, app: probabilities(model, r.f, r.market, r.known), own: probabilities(model, r.f, null, r.known),
        appHindsight: probabilities(model, r.f, r.market, r.missing), ownHindsight: probabilities(model, r.f, null, r.missing),
        appPlain: probabilities(model, r.f, r.market), ownPlain: probabilities(model, r.f, null),
      });
    }
  }
  const at = (m) => (p) => pick(p, m);
  console.log('Tie margin trade-off:');
  for (const m of [-1, 0, 0.04, 0.06, 0.08, 0.1, 0.12]) show(`  margin ${m}`, score(tested, (r) => r.app, at(m)));
  console.log('Absence effect:', train(rows).absence, train(rows).absenceWithOdds);
  return { withOdds: tested, all: tested, choose: at(TIE_MARGIN), chooseOwn: at(TIE_MARGIN), favourite: at(-1) };
}

// Past NBA odds are only available one game at a time, so test on an even sample.
async function addNbaOdds(games) {
  const file = join(DATA_DIR, 'cache', 'nba-odds-sample.json'), saved = await readJson(file, {});
  const sample = games.filter((g) => g.season >= FROM).filter((_, i) => i % 8 === 0);
  const work = sample.filter((g) => !(g.id in saved));
  let failed = 0, reason = '';
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let g; (g = work.shift());) {
      try {
        const res = await fetch(`https://sports.core.api.espn.com/v2/sports/basketball/leagues/nba/events/${g.id}/competitions/${g.id}/odds`, { signal: AbortSignal.timeout(30_000) });
        if (!res.ok) throw new Error(res.status);
        const fair = (await res.json()).items.filter((o) => !/live/i.test(o.provider.name)).map((o) => fairOdds([o.homeTeamOdds?.moneyLine, o.awayTeamOdds?.moneyLine])).filter(Boolean);
        saved[g.id] = fair.length ? [0, 1].map((k) => fair.reduce((s, f) => s + f[k], 0) / fair.length) : null;
      } catch (err) { failed++; reason = err.message; }
    }
  }));
  await writeJson(file, saved);
  for (const g of sample) g.market = saved[g.id] ?? null;
  console.log(`NBA odds sample: ${sample.filter((g) => g.market).length} of ${sample.length} games, ${failed} failed ${reason}`);
}

async function twoWay(league, warnings) {
  const history = await (league.id === 'nba' ? loadNbaHistory : loadNflHistory)(warnings);
  if (league.id === 'nba') await addNbaOdds(history.games);
  const rows = addKnownMissing(buildTwoWay(league.sport, history.games, history.absences).rows);
  const tested = [];
  for (let season = FROM; season <= currentSeason(); season++) {
    const model = trainTwoWay(league.sport, rows.filter((r) => r.season < season));
    const none = { ...model, absence: [0, 0], absenceWithOdds: [0, 0] };
    for (const r of rows.filter((x) => x.season === season)) {
      const fair = { ...r, missing: r.known };
      tested.push({
        ...r, y: r.y ? 0 : 2, app: r.market && chances(model, fair, r.market), own: chances(model, fair, null),
        appHindsight: r.market && chances(model, r, r.market), ownHindsight: chances(model, r, null),
        appPlain: r.market && chances(none, r, r.market), ownPlain: chances(none, r, null), market: r.market && [r.market[0], 0, r.market[1]],
      });
    }
  }
  const full = trainTwoWay(league.sport, rows);
  console.log('weights', full);
  const choose = (p) => (p[0] >= p[2] ? 0 : 2), withOdds = tested.filter((r) => r.market);
  return { withOdds, all: tested, choose, chooseOwn: choose, favourite: choose };
}

for (const league of LEAGUES.filter((l) => !process.argv[2] || l.id === process.argv[2])) {
  console.log(`\n=== ${league.name}`);
  const warnings = [];
  const t = await (league.twoWay ? twoWay : soccer)(league, warnings);
  const final = score(t.withOdds, (r) => r.app, t.choose), own = score(t.all, (r) => r.own, t.chooseOwn), book = score(t.withOdds, (r) => r.market, t.favourite);
  show('APP', final); show('Before odds are published', own); show('Bookmaker favourite', book);
  if (t.all.some((r) => r.missing)) {
    show('APP, with hindsight', score(t.withOdds, (r) => r.appHindsight, t.choose)); show('APP, no player news', score(t.withOdds, (r) => r.appPlain, t.choose));
    show('Before odds, with hindsight', score(t.all, (r) => r.ownHindsight, t.chooseOwn)); show('Before odds, no player news', score(t.all, (r) => r.ownPlain, t.chooseOwn));
  }
  const bands = {};
  for (const r of t.withOdds) {
    const c = t.choose(r.app), b = (bands[band(r.app, c, league.twoWay)] ??= { n: 0, right: 0 });
    b.n++; b.right += c === r.y;
  }
  const likely = t.withOdds.filter((r) => r.app[1] >= LIKELY_TIE);
  const likelyTies = league.twoWay ? null : { n: likely.length, right: likely.filter((r) => r.y === 1).length, usual: t.withOdds.filter((r) => r.y === 1).length / t.withOdds.length };
  const alwaysHome = t.all.filter((r) => r.y === 0).length / t.all.length;
  console.log('Always home', pct(alwaysHome), 'actual ties', pct(t.all.filter((r) => r.y === 1).length / t.all.length), Object.entries(bands).map(([k, b]) => `${k} ${pct(b.right / b.n)} of ${b.n}`).join(', '), warnings);
  await writeJson(join(DATA_DIR, league.id === 'epl' ? 'backtest.json' : `backtest-${league.id}.json`), {
    made: new Date().toISOString(), ...final, noOdds: own.accuracy, noOddsN: own.n, bookmaker: book.accuracy, alwaysHome, from: FROM, bands, likelyTies,
  });
}
