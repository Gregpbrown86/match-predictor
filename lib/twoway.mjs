// Win/loss model for the NBA and NFL, where games (almost) never end level.
// Everything is seen from the home side.
const SETTINGS = {
  nba: { k: 20, homeElo: 70, carry: 0.75, homePoints: 2.5, rate: 0.06, maxRest: 3, fitFrom: 2008, boost: (d, gap) => (Math.abs(d) + 3) ** 0.8 / (7.5 + 0.006 * gap) },
  nfl: { k: 20, homeElo: 45, carry: 0.67, homePoints: 2, rate: 0.08, maxRest: 14, fitFrom: 2003, boost: (d, gap) => Math.log(Math.abs(d) + 1) * 2.2 / (2.2 + 0.001 * gap) },
};
const OWN_WEIGHT = 0.2; // same split between own model and bookmakers as football
const sigmoid = (x) => 1 / (1 + Math.exp(-x));
const logit = (p) => Math.log(p / (1 - p));
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

export class TwoWayRatings {
  constructor(sport) { this.set = SETTINGS[sport]; this.teams = new Map(); this.season = null; }

  startSeason(season) {
    if (season === this.season) return;
    this.season = season;
    for (const t of this.teams.values()) {
      t.elo = 1500 + (t.elo - 1500) * this.set.carry;
      t.points *= this.set.carry;
      t.form = []; t.last = null; t.starters = [];
    }
  }

  get(name) {
    if (!this.teams.has(name)) this.teams.set(name, { elo: 1500, points: 0, form: [], last: null, starters: [] });
    return this.teams.get(name);
  }

  // The quarterback who has started most of the team's recent games.
  usualStarter(name) {
    const s = this.get(name).starters.slice(-6);
    if (s.length < 3) return null;
    return [...new Set(s)].sort((a, b) => s.filter((x) => x === b).length - s.filter((x) => x === a).length)[0];
  }
  isBackup(name, starter) {
    const usual = this.usualStarter(name);
    return !!starter && !!usual && starter !== usual && this.get(name).starters.filter((x) => x === starter).length < 3;
  }

  // g needs date, home, away, neutral; homeLast/awayLast override the previous game date.
  features(g) {
    const h = this.get(g.home), a = this.get(g.away);
    const form = (t) => t.form.reduce((s, x) => s + x, 0) / 10;
    const rest = (last) => (last ? Math.min(this.set.maxRest, Math.max(1, days(last, g.date))) : this.set.maxRest);
    return {
      venue: g.neutral ? 0 : 1, elo: (h.elo - a.elo) / 100, points: (h.points - a.points) / 10, form: form(h) - form(a),
      rest: (rest(g.homeLast ?? h.last) - rest(g.awayLast ?? a.last)) / (this.set.maxRest / 2),
    };
  }

  update(g) {
    const h = this.get(g.home), a = this.get(g.away), margin = g.hg - g.ag, venue = g.neutral ? 0 : 1;
    const gap = h.elo - a.elo + this.set.homeElo * venue, exp = 1 / (1 + 10 ** (-gap / 400));
    const res = margin > 0 ? 1 : margin < 0 ? 0 : 0.5;
    const step = this.set.k * this.set.boost(margin, margin >= 0 ? gap : -gap) * (res - exp);
    h.elo += step; a.elo -= step;
    const miss = Math.max(-30, Math.min(30, margin)) - (h.points - a.points + this.set.homePoints * venue);
    h.points += this.set.rate * miss; a.points -= this.set.rate * miss;
    h.form = [...h.form, res - exp].slice(-10); a.form = [...a.form, exp - res].slice(-10);
    h.last = a.last = g.date;
    if (g.homeQb) h.starters.push(g.homeQb);
    if (g.awayQb) a.starters.push(g.awayQb);
  }
}

// Features are recorded before each result is applied.
export function buildTwoWay(sport, games, absences) {
  const ratings = new TwoWayRatings(sport), rows = [];
  for (const g of [...games].sort((a, b) => a.date.localeCompare(b.date) || String(a.id).localeCompare(String(b.id)))) {
    ratings.startSeason(g.season);
    if (g.hg !== g.ag) {
      rows.push({ id: g.id, season: g.season, date: g.date, home: g.home, away: g.away, f: ratings.features(g), market: g.market, y: g.hg > g.ag ? 1 : 0,
        missing: absences.get(g.id) ?? null, backup: [ratings.isBackup(g.home, g.homeQb) ? 1 : 0, ratings.isBackup(g.away, g.awayQb) ? 1 : 0] });
    }
    ratings.update(g);
  }
  return { rows, ratings };
}

const vector = (f) => [f.venue, f.elo, f.points, f.form, f.rest];
const gaps = (r) => [r.missing ? r.missing[1] - r.missing[0] : 0, r.backup[1] - r.backup[0]];
const dot = (w, x) => x.reduce((s, v, i) => s + v * w[i], 0);

// Logistic regression by Newton's method, on top of a fixed starting point.
function fit(X, Y, weights, base, ridge = 1) {
  const n = X[0].length;
  let w = new Array(n).fill(0);
  for (let it = 0; it < 12; it++) {
    const A = Array.from({ length: n }, (_, i) => Array.from({ length: n + 1 }, (_, j) => (i === j ? ridge : j === n ? -ridge * w[i] : 0)));
    X.forEach((x, r) => {
      const p = sigmoid(base[r] + dot(w, x)), v = weights[r] * p * (1 - p), e = weights[r] * (Y[r] - p);
      for (let i = 0; i < n; i++) { A[i][n] += e * x[i]; for (let j = 0; j < n; j++) A[i][j] += v * x[i] * x[j]; }
    });
    for (let i = 0; i < n; i++) for (let k = 0; k < n; k++) if (k !== i) { // solve A * step = gradient
      const m = A[k][i] / A[i][i];
      for (let j = i; j <= n; j++) A[k][j] -= m * A[i][j];
    }
    w = w.map((v, i) => v + A[i][n] / A[i][i]);
  }
  return w;
}

const ownLogit = (w, f) => dot(w, vector(f));
const start = (w, r, market) => (market ? OWN_WEIGHT * ownLogit(w, r.f) + (1 - OWN_WEIGHT) * logit(market[0]) : ownLogit(w, r.f));

export function trainTwoWay(sport, rows) {
  const latest = Math.max(...rows.map((r) => r.season)), use = rows.filter((r) => r.season >= SETTINGS[sport].fitFrom);
  const age = (r) => 0.93 ** (latest - r.season);
  const w = fit(use.map((r) => vector(r.f)), use.map((r) => r.y), use.map(age), use.map(() => 0));
  // How much missing players and a backup quarterback matter on top of that.
  const team = (set, odds) => (set.length < 300 ? null : fit(set.map(gaps), set.map((r) => r.y), set.map(() => 1), set.map((r) => start(w, r, odds ? r.market : null))).map((x) => Math.max(0, x)));
  const players = use.filter((r) => r.missing);
  const absence = team(players, false) ?? [0, 0];
  // Closing odds already know who is out; early odds do not. With no odds history
  // to measure that on, count a fifth, the share the app's own model gets.
  const absenceWithOdds = team(players.filter((r) => r.market), true) ?? absence.map((x) => x * OWN_WEIGHT);
  return { w, absence, absenceWithOdds };
}

// Returns [home win, 0, away win], matching the football model's layout.
export function chances(model, r, market, nudge = 0) {
  const p = sigmoid(start(model.w, r, market) + dot(market ? model.absenceWithOdds : model.absence, gaps(r)) + nudge);
  return [p, 0, 1 - p];
}
export const parts = (model, f) => ({ strength: model.w[1] * f.elo + model.w[2] * f.points, form: model.w[3] * f.form, rest: model.w[4] * f.rest });
