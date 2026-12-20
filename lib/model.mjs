// Team ratings plus a three-way (win / tie / loss) logistic regression.
// Outcomes are always from the home side: 0 = home win, 1 = tie, 2 = away win.

const HOME_ELO = 60;
const expected = (d) => 1 / (1 + 10 ** (-d / 400));
export const outcome = (m) => (m.hg > m.ag ? 0 : m.hg === m.ag ? 1 : 2);

export class Ratings {
  constructor() { this.teams = new Map(); this.season = null; }

  startSeason(season, names) {
    if (this.season === season) return;
    const first = this.season === null;
    this.season = season;
    for (const name of names) {
      const t = this.teams.get(name);
      // A club that was not in the league last season starts as a weak side.
      if (first) this.teams.set(name, { elo: 1500, shots: 1500, form: [], goals: 2.7, last: season });
      else if (!t || t.last !== season - 1) this.teams.set(name, { elo: 1400, shots: 1400, form: [], goals: 2.7, last: season });
      else {
        t.elo += (1500 - t.elo) * 0.15;
        t.shots += (1500 - t.shots) * 0.15;
        t.form = [];
        t.last = season;
      }
    }
  }

  get(name) {
    if (!this.teams.has(name)) this.teams.set(name, { elo: 1400, shots: 1400, form: [], goals: 2.7, last: this.season });
    return this.teams.get(name);
  }

  // What is known about a match before it kicks off.
  features(home, away) {
    const h = this.get(home), a = this.get(away);
    const form = (t) => t.form.reduce((s, x) => s + x, 0) / 6;
    const elo = (h.elo - a.elo) / 100, shots = (h.shots - a.shots) / 100;
    return {
      elo, shots, form: form(h) - form(a),
      gap: Math.abs((elo + shots) / 2 + HOME_ELO / 100),
      goals: (h.goals + a.goals) / 2 - 2.7,
    };
  }

  update(m) {
    const h = this.get(m.home), a = this.get(m.away);
    const exp = expected(h.elo - a.elo + HOME_ELO);
    const diff = m.hg - m.ag;
    const res = diff > 0 ? 1 : diff === 0 ? 0.5 : 0;
    const step = 18 * Math.log2(2 + Math.abs(diff)) * (res - exp);
    h.elo += step; a.elo -= step;
    if (m.hst != null && m.ast != null && m.hst + m.ast > 0) {
      // Shots on target say more about a performance than the score alone.
      const s = 60 * ((m.hst + 1) / (m.hst + m.ast + 2) - expected(h.shots - a.shots + HOME_ELO));
      h.shots += s; a.shots -= s;
    }
    // Form = results better or worse than expected, so it adds to the rating.
    h.form = [...h.form, res - exp].slice(-6);
    a.form = [...a.form, exp - res].slice(-6);
    const total = Math.min(6, m.hg + m.ag);
    h.goals += 0.06 * (total - h.goals);
    a.goals += 0.06 * (total - a.goals);
  }
}

// Runs through matches in date order, recording features before each result.
export function buildRows(matches, absences) {
  const ratings = new Ratings();
  const rows = [];
  const sorted = [...matches].sort((a, b) => a.season - b.season || a.date.localeCompare(b.date));
  const names = new Map();
  for (const m of sorted) {
    if (!names.has(m.season)) names.set(m.season, new Set());
    names.get(m.season).add(m.home).add(m.away);
  }
  for (const m of sorted) {
    ratings.startSeason(m.season, names.get(m.season));
    const missing = absences?.get(`${m.season}|${m.home}|${m.away}`) ?? null;
    rows.push({ season: m.season, date: m.date, home: m.home, away: m.away, f: ratings.features(m.home, m.away), market: m.market, missing, y: outcome(m) });
    ratings.update(m);
  }
  return { rows, ratings };
}

// `missing` is measured from who played in the match itself, which nobody knows
// beforehand. `known` is the fair stand-in for testing: the share each team was
// missing in its previous match that season. Rows must be in date order.
export function addKnownMissing(rows) {
  const last = new Map();
  return rows.map((r) => {
    const keys = [r.home, r.away].map((team) => `${r.season}|${team}`);
    const before = keys.map((k) => last.get(k) ?? null);
    if (r.missing) keys.forEach((k, i) => last.set(k, r.missing[i]));
    return { ...r, known: before.includes(null) ? null : before };
  });
}

const vector = (f) => [1, f.elo, f.shots, f.form, f.gap, f.goals];

// How much the app's own model counts when bookmaker odds exist. Backtesting
// showed odds are the stronger signal and more weight than this makes it worse.
const OWN_WEIGHT = 0.2;

const softmax = (h, a) => {
  const m = Math.max(h, 0, a);
  const e = [Math.exp(h - m), Math.exp(-m), Math.exp(a - m)];
  const s = e[0] + e[1] + e[2];
  return e.map((x) => x / s);
};
const dot = (w, x) => { let s = 0; for (let i = 0; i < x.length; i++) s += w[i] * x[i]; return s; };

function fitLogistic(X, Y, weights, l2 = 0.002) {
  const n = X.length, k = X[0].length;
  const scale = Array.from({ length: k }, (_, j) => (j === 0 ? 1 : Math.sqrt(X.reduce((s, x) => s + x[j] ** 2, 0) / n) || 1));
  const Z = X.map((x) => x.map((v, j) => v / scale[j]));
  const total = weights.reduce((s, w) => s + w, 0);
  const W = [new Array(k).fill(0), new Array(k).fill(0)];
  const V = [new Array(k).fill(0), new Array(k).fill(0)];
  for (let it = 0; it < 1200; it++) {
    const G = [new Array(k).fill(0), new Array(k).fill(0)];
    for (let i = 0; i < n; i++) {
      const p = softmax(dot(W[0], Z[i]), dot(W[1], Z[i]));
      const eh = weights[i] * (p[0] - (Y[i] === 0)), ea = weights[i] * (p[2] - (Y[i] === 2));
      for (let j = 0; j < k; j++) { G[0][j] += eh * Z[i][j]; G[1][j] += ea * Z[i][j]; }
    }
    for (let c = 0; c < 2; c++) for (let j = 0; j < k; j++) {
      const g = G[c][j] / total + (j ? l2 * W[c][j] : 0);
      V[c][j] = 0.9 * V[c][j] - 0.12 * g;
      W[c][j] += V[c][j];
    }
  }
  return W.map((w) => w.map((v, j) => v / scale[j]));
}

// Home and away strength relative to a tie, before team news.
function logits(W, f, market) {
  const x = vector(f);
  const own = [dot(W[0], x), dot(W[1], x)];
  if (!market) return own;
  const odds = [Math.log(market[0] / market[1]), Math.log(market[2] / market[1])];
  return own.map((v, i) => OWN_WEIGHT * v + (1 - OWN_WEIGHT) * odds[i]);
}

// Measures how far missing players move the result, on top of everything else.
function fitAbsence(W, rows, useMarket) {
  const use = rows.filter((r) => r.missing && (!useMarket || r.market));
  if (use.length < 300) return { k: 0, se: null, n: use.length };
  const base = use.map((r) => logits(W, r.f, useMarket ? r.market : null));
  let k = 0, hess = 0;
  for (let it = 0; it < 25; it++) {
    let g = 0; hess = 0;
    use.forEach((r, i) => {
      const d = r.missing[1] - r.missing[0];
      const p = softmax(base[i][0] + k * d, base[i][1] - k * d);
      const mean = d * (p[0] - p[2]);
      g += d * ((r.y === 0) - (r.y === 2)) - mean;
      hess += d * d * (p[0] + p[2]) - mean * mean;
    });
    k += g / hess;
  }
  return { k: Math.max(0, k), se: 1 / Math.sqrt(hess), n: use.length };
}

export function train(rows) {
  const latest = Math.max(...rows.map((r) => r.season));
  const usable = rows.filter((r) => r.season >= 2008); // earlier seasons only warm up the ratings
  const W = fitLogistic(usable.map((r) => vector(r.f)), usable.map((r) => r.y), usable.map((r) => 0.93 ** (latest - r.season)));
  return { W, absence: fitAbsence(W, usable, false), absenceWithOdds: fitAbsence(W, usable, true) };
}

// missing = [home fraction, away fraction]; nudge = small news effect towards home.
export function probabilities(model, f, market, missing = null, nudge = 0) {
  const [h, a] = logits(model.W, f, market);
  const { k } = market ? model.absenceWithOdds : model.absence;
  const shift = (missing ? k * (missing[1] - missing[0]) : 0) + nudge;
  return softmax(h + shift, a - shift);
}
// Share of the home-versus-away lean that comes from each source.
export function lean(model, f) {
  const [h, a] = model.W;
  const c = vector(f).map((v, j) => (h[j] - a[j]) * v);
  return { home: c[0], strength: c[1] + c[2], form: c[3] };
}

// A tie is almost never the single most likely result, so calling only the top
// outcome would mean never predicting one. A tie is called when neither side
// leads it by more than `margin`.
export function pick(p, margin) {
  if (p[1] >= Math.max(p[0], p[2]) - margin) return 1;
  return p[0] >= p[2] ? 0 : 2;
}
