import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCsv } from '../lib/data.mjs';
import { addKnownMissing, buildRows, pick, probabilities, train } from '../lib/model.mjs';
import { parseFeed, readNews } from '../lib/news.mjs';
import { fairOdds, groupRounds, impliedChance, missingByGame } from '../lib/espn.mjs';
import { chanceOut, listedOut, returnDate, sameName } from '../lib/predict.mjs';
import { TIE_MARGIN } from '../lib/settings.mjs';
import { buildTwoWay, chances, trainTwoWay } from '../lib/twoway.mjs';

const now = new Date('2026-12-20T12:00:00Z');
const teams = ['Everton', 'Leeds', 'Tottenham', 'Man United', 'Liverpool'];
const player = (name, team) => ({ name, team, status: 'a', share: 0.9, price: 60 });
const players = [player('Dibling', 'Everton'), player('Solanke', 'Tottenham'), player('Maguire', 'Man United'), player('Ekitiké', 'Liverpool')];
const read = (team, ...titles) => readNews(titles.map((title, i) => ({ title, team, source: `s${i}`, link: 'https://x', when: +now - i })), teams, players).get(team);

test('headlines that only mention injuries are not treated as absences', () => {
  assert.equal(read('Everton', "Irvine on Tyler Dibling and gives Everton injury update").doubts.size, 0);
  assert.equal(read('Tottenham', 'Spurs latest: De Zerbi backs Solanke to rediscover form despite Liverpool misses').doubts.size, 0);
  assert.equal(read('Tottenham', 'Solanke returns for Spurs but captain ruled out').doubts.size, 0);
});

test('reported injuries count, and more outlets count for more', () => {
  assert.equal(read('Man United', "Harry Maguire is 'carrying an injury' as Man United concerns grow").doubts.get('Maguire').chanceOut, 0.25);
  assert.equal(read('Man United', 'Man United: Maguire ruled out', 'Maguire set to miss Man United trip').doubts.get('Maguire').chanceOut, 0.4);
  assert.equal(read('Liverpool', 'Ekitike ruled out for Liverpool').doubts.size, 1, 'accents are ignored');
});

test('club mood ignores old stories and shared headlines', () => {
  assert.equal(read('Leeds', 'Leeds United nearly sacked Daniel Farke days after promotion but 18 months on he has them eyeing Europe').mood, 0);
  assert.ok(read('Leeds', 'Leeds sacked their manager this morning').mood < 0);
  assert.equal(read('Leeds', 'Everton sacked their manager after Leeds defeat').mood, 0);
});

test('feed parsing drops old items, women and youth stories, and unsafe links', () => {
  const item = (title, link, date) => `<item><title><![CDATA[${title}]]></title><link>${link}</link><pubDate>${date}</pubDate></item>`;
  const fresh = 'Sat, 19 Dec 2026 10:00:00 GMT';
  const out = parseFeed(item('Good &amp; new', 'https://a', fresh) + item('Old', 'https://a', 'Sat, 01 Aug 2026 10:00:00 GMT')
    + item('Arsenal Women win', 'https://a', fresh) + item('Bad link', 'javascript:alert(1)', fresh), 'BBC', +now);
  assert.deepEqual(out.map((n) => n.title), ['Good & new']);
});

test('return dates cross the new year and decide availability', () => {
  assert.equal(returnDate('Expected back 2 Jan', now).toISOString().slice(0, 10), '2027-01-02');
  assert.equal(returnDate('Thigh injury - Unknown return date', now), null);
  const ban = { status: 's', news: 'Suspended until 27 Dec' };
  assert.equal(chanceOut(ban, new Date('2026-12-26T15:00:00Z'), now), 1);
  assert.equal(chanceOut(ban, new Date('2026-12-27T15:00:00Z'), now), 0);
  assert.equal(chanceOut({ status: 'd', chance: 75, news: 'Knock' }, now, now), 0.25);
});

test('tie rule', () => {
  assert.equal(pick([0.38, 0.3, 0.32], 0.1), 1);
  assert.equal(pick([0.5, 0.25, 0.25], 0.1), 0);
  assert.equal(pick([0.2, 0.25, 0.55], 0.1), 2);
  assert.equal(pick([0.3, 0.4, 0.3], TIE_MARGIN), 0, 'the app never calls a tie, even when it is the likeliest result');
});

test('model: probabilities sum to 1, better and fuller sides do better, results never leak', () => {
  const league = ['A', 'B', 'C', 'D'];
  const matches = [];
  for (let s = 2005; s < 2016; s++) league.forEach((home, i) => league.forEach((away, j) => {
    if (i !== j) matches.push({ season: s, date: `${s}-0${i + 1}-1${j}`, home, away, hg: 3 - i, ag: (i + j) % 3 ? 3 - j : 3 - i, hst: 8 - i, ast: 8 - j, market: null });
  }));
  const { rows, ratings } = buildRows(matches, null);
  const model = train(rows);
  const p = probabilities(model, ratings.features('A', 'D'), null);
  assert.ok(Math.abs(p[0] + p[1] + p[2] - 1) < 1e-9);
  assert.ok(p[0] > p[2]);
  const m = { ...model, absence: { k: 0.3 } };
  assert.ok(probabilities(m, ratings.features('A', 'D'), null, [0.5, 0])[0] < p[0]);
  const changed = matches.map((x, i) => (i === matches.length - 1 ? { ...x, hg: 9 } : x));
  assert.deepEqual(buildRows(changed, null).rows.at(-1).f, rows.at(-1).f);
});

test('fair testing uses the previous game, never the game being predicted', () => {
  const rows = [[2025, 'A', 'B', [0.1, 0.2]], [2025, 'B', 'A', [0.3, 0.4]], [2025, 'A', 'C', [0.5, 0.6]], [2025, 'A', 'B', null], [2026, 'A', 'B', [0.7, 0.8]]]
    .map(([season, home, away, missing]) => ({ season, home, away, missing }));
  assert.deepEqual(addKnownMissing(rows).map((r) => r.known), [null, [0.2, 0.1], null, [0.5, 0.3], null]);
});

test('CSV parsing handles quotes', () => {
  assert.deepEqual(parseCsv('\uFEFFa,b\n"x, ""y""",2\r\n'), [{ a: 'x, "y"', b: '2' }]);
});

test('American odds become fair chances', () => {
  assert.equal(impliedChance('-150'), 0.6);
  assert.equal(impliedChance('+150'), 0.4);
  assert.equal(impliedChance('EVEN'), 0.5);
  assert.equal(fairOdds(['-110', 'OFF']), null);
  assert.equal(fairOdds([null, '-110']), null);
  assert.deepEqual(fairOdds(['-110', '-110']), [0.5, 0.5]);
});

test('rounds split on a repeated club or a long break', () => {
  const f = [['A', 'B', '2026-12-20'], ['C', 'D', '2027-01-02'], ['A', 'B', '2027-01-03'], ['C', 'A', '2027-01-05']].map(([home, away, kickoff]) => ({ home, away, kickoff }));
  groupRounds(f);
  assert.deepEqual(f.map((x) => x.round), [1, 2, 2, 3]);
});

test('NBA and NFL injury list', () => {
  assert.equal(listedOut({ status: 'Out', back: '2026-12-26' }, '2026-12-22'), 1);
  assert.equal(listedOut({ status: 'Out', back: '2026-12-26' }, '2026-12-28'), 0.4);
  assert.equal(listedOut({ status: 'Questionable', back: null }, '2026-12-22'), 0.35);
  assert.equal(sameName("Ja'Marr Chase Jr."), sameName('JaMarr Chase'));
});

test('missing share counts only players who did not play', () => {
  const rows = [];
  for (let g = 0; g < 4; g++) for (const [home, team] of [[true, 'H'], [false, 'A']]) for (const [player, value] of [['star', 3], ['sub', 1]]) {
    rows.push({ game: `g${g}`, date: `2026-01-0${g + 1}`, team, home, player: team + player, value, played: !(g === 3 && team === 'H' && player === 'star') });
  }
  assert.deepEqual(new Map(missingByGame(rows, 3, 3)).get('g3'), [0.75, 0]);
});

test('two-way model: no ties, better and fuller sides do better, results never leak', () => {
  const games = [];
  for (let s = 2005; s < 2016; s++) for (let r = 0; r < 12; r++) ['A', 'B', 'C', 'D'].forEach((home, i, all) => all.forEach((away, j) => {
    if (i !== j) games.push({ id: String(games.length).padStart(5, '0'), season: s, date: `${s}-${String(r + 1).padStart(2, '0')}-${10 + i}`, home, away, hg: 100 + ((games.length * 7) % 13), ag: 98 + 3 * (i - j) + ((games.length * 5) % 11), neutral: false, market: null });
  }));
  const { rows, ratings } = buildTwoWay('nba', games, new Map());
  const model = { ...trainTwoWay('nba', rows), absence: [1.5, 0] };
  const f = ratings.features({ date: '2016-01-01', home: 'A', away: 'D', neutral: true });
  const full = chances(model, { f, missing: [0, 0], backup: [0, 0] }, null);
  assert.equal(full[1], 0);
  assert.ok(Math.abs(full[0] + full[2] - 1) < 1e-9 && full[0] > 0.5);
  assert.ok(chances(model, { f, missing: [0.4, 0], backup: [0, 0] }, null)[0] < full[0]);
  const last = rows.at(-1).id;
  const changed = games.map((g) => (g.id === last ? { ...g, hg: g.hg + 40 } : g));
  assert.deepEqual(buildTwoWay('nba', changed, new Map()).rows.find((r) => r.id === last).f, rows.at(-1).f);
});
