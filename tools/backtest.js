// Walk-forward backtest. For every stored player game, the model sees ONLY games played strictly before it (no look-ahead), predicts P(over) for a
// proxy line, and is scored against what actually happened. Writes data/backtest.json (display) and data/calibration.json (Platt map used by the app).
// Honest limits: no historical sportsbook lines are stored, so lines are PROXIES (floor of the prior 10-game average + 0.5) and ROI is SIMULATED
// at an assumed -110. Team-context factors (pace, defence, injuries) need as-of-date data that is not stored, so they are not in this backtest.
const fs = require("fs"), path = require("path"), S = require("../stats.js"), E = require("../engine.js");
const {PROPS, predict, mean} = S, root = path.join(__dirname, ".."), read = f => JSON.parse(fs.readFileSync(path.join(root, "data", f), "utf8"));
const MAX_GAMES = +process.env.BT_GAMES_PER_PLAYER || 60, MIN_HIST = 20, WIN = [5, 10, 20, 40];
function run(players) {
  const R = [], mins = [];
  for (const p of players) {
    const L = p.logs; if (L.length < MIN_HIST + 5) continue;
    for (let i = 0; i < Math.min(MAX_GAMES, L.length - MIN_HIST); i++) {
      const g = L[i], hist = L.slice(i + 1); // strictly older than g
      if (hist.length < MIN_HIST || hist[0][0] >= g[0]) continue;
      const pm = E.projMinutes(hist); if (pm) mins.push({d: g[0], act: g[3], proj: pm.mu, projAll: pm.muAll, last: hist[0][3], m5: mean(hist.slice(0, 5).map(l => l[3])), m10: mean(hist.slice(0, 10).map(l => l[3])), m20: mean(hist.slice(0, 20).map(l => l[3])), v1: 0.7 * hist.slice(0, 20).reduce((s, l, k) => s + l[3] * Math.pow(0.92, k), 0) / hist.slice(0, 20).reduce((s, l, k) => s + Math.pow(0.92, k), 0) + 0.3 * mean(hist.slice(0, 40).map(l => l[3]))});
      for (const [k, P] of Object.entries(PROPS)) {
        const f = P.f, hv = hist.map(f), m20 = mean(hv.slice(0, 20)); if (m20 < 1.2) continue;
        const line = Math.floor(mean(hv.slice(0, 10))) + 0.5, y = f(g) > line ? 1 : 0, home = !!g[2];
        const a = predict(hist, k, line, home, []), b = E.predictV2(hist, k, line, home, [], null); if (!a || !b) continue;
        const rec = {d: g[0], prop: k, y, p1: a.over / (a.over + a.under), p2: b.over / (b.over + b.under), act: f(g), mu1: a.mu, mu2: b.mu};
        for (const w of WIN) { const s = hv.slice(0, w); rec["h" + w] = (s.filter(v => v > line).length + 1) / (s.length + 2); rec["m" + w] = mean(s); }
        R.push(rec);
      }
    }
  }
  return {R, mins};
}
const mae = (a, b) => mean(a.map((x, i) => Math.abs(x - b[i])));
function metrics(R, key) { const ps = R.map(r => r[key]), ys = R.map(r => r.y); return {n: R.length, brier: E.brier(ps, ys), logLoss: E.logLoss(ps, ys), accuracy: mean(R.map(r => (r[key] >= 0.5) === !!r.y ? 1 : 0)), meanPred: mean(ps), actualRate: mean(ys)}; }
function roiSim(R, key, thr) {
  let w = 0, l = 0; for (const r of R) { const bet = r[key] >= thr ? "o" : r[key] <= 1 - thr ? "u" : null; if (!bet) continue; ((bet === "o") === !!r.y) ? w++ : l++; }
  const n = w + l; return {threshold: thr, bets: n, wins: w, losses: l, pushes: 0, winRate: n ? w / n : null, roi: n ? (w * (100 / 110) - l) / n : null, breakEven: 110 / 210};
}
function main() {
  const pl = read("players.json"), {R, mins} = run(pl.players); if (R.length < 500) { console.error("Not enough history for a backtest:", R.length); process.exit(1); }
  R.sort((a, b) => a.d < b.d ? -1 : 1); const cut = Math.floor(R.length * 0.6), train = R.slice(0, cut), test = R.slice(cut), cutDate = test[0].d;
  const cal = E.fitPlatt(train.map(r => r.p2), train.map(r => r.y), true), full = E.fitPlatt(R.map(r => r.p2), R.map(r => r.y), true), free = E.fitPlatt(R.map(r => r.p2), R.map(r => r.y), false); // slope only: an intercept would absorb proxy-line bias
  const cal1 = E.fitPlatt(train.map(x => x.p1), train.map(x => x.y), true);
  for (const r of R) { r.p2c = E.sigm(cal.a * E.logit(r.p2) + cal.b); r.p1c = E.sigm(cal1.a * E.logit(r.p1)); }
  const bins = [0, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 1.0], ys = test.map(r => r.y);
  const out = {
    generated: new Date().toISOString(), playersFile: pl.updated, season: pl.season, simulated: true,
    method: {lines: "PROXY line = floor(average of the 10 prior games) + 0.5 (not a sportsbook line)", leakage: "each prediction uses only games strictly before the predicted game", teamContext: "not included (needs as-of-date team data)",
      minHistory: MIN_HIST, gamesPerPlayer: MAX_GAMES, split: `calibration fitted on games before ${cutDate}; \"out-of-sample\" rows are games on/after ${cutDate}`, survivorship: "only players with recent rotation minutes are stored, and only games they played"},
    sample: {predictions: R.length, players: new Set(pl.players.map(p => p.id)).size, from: R[0].d, to: R[R.length - 1].d, outOfSample: test.length},
    all: {v1: metrics(R, "p1"), v2: metrics(R, "p2"), naive50: {n: R.length, brier: 0.25, logLoss: Math.log(2)}},
    outOfSample: {v1: metrics(test, "p1"), v1Calibrated: metrics(test, "p1c"), v2: metrics(test, "p2"), v2Calibrated: metrics(test, "p2c"), calibration: cal, interceptIfFree: free.b, slopeIfFree: free.a},
    windows: WIN.map(w => ({window: w, brier: E.brier(R.map(r => r["h" + w]), R.map(r => r.y)), logLoss: E.logLoss(R.map(r => r["h" + w]), R.map(r => r.y)), statMAE: mae(R.map(r => r["m" + w]), R.map(r => r.act))}))
      .concat([{window: "model v1", brier: metrics(R, "p1").brier, logLoss: metrics(R, "p1").logLoss, statMAE: mae(R.map(r => r.mu1), R.map(r => r.act))}, {window: "model v2", brier: metrics(R, "p2").brier, logLoss: metrics(R, "p2").logLoss, statMAE: mae(R.map(r => r.mu2), R.map(r => r.act))}]),
    byProp: Object.keys(PROPS).map(k => { const s = R.filter(r => r.prop === k); return s.length ? {prop: k, n: s.length, brierV1: E.brier(s.map(r => r.p1), s.map(r => r.y)), brierV2: E.brier(s.map(r => r.p2), s.map(r => r.y)), logLossV2: E.logLoss(s.map(r => r.p2), s.map(r => r.y)), meanPred: mean(s.map(r => r.p2)), actualRate: mean(s.map(r => r.y))} : null; }).filter(Boolean),
    byProb: {raw: E.calBins(R.map(r => r.p2), R.map(r => r.y), bins), calibratedOOS: E.calBins(test.map(r => r.p2c), ys, bins), rawOOS: E.calBins(test.map(r => r.p2), ys, bins)},
    minutes: {n: mins.length, rows: [["Model v2: recency-weighted (all games)", "projAll"], ["Typical minutes: short games trimmed (display)", "proj"], ["Model v1 blend (existing)", "v1"], ["Last game", "last"], ["Avg last 5", "m5"], ["Avg last 10", "m10"], ["Avg last 20", "m20"]].map(([label, k]) => ({label, mae: mae(mins.map(m => m[k]), mins.map(m => m.act))}))},
    roi: {note: "SIMULATED: proxy lines at an assumed -110 price. Not real betting results. Proxy lines sit slightly above the typical outcome (only ~45% of games go over), so even blind UNDER bets look profitable here; real sportsbook lines are priced for that. Compare against the blind baselines, do not read these as achievable returns.", sample: "out-of-sample games only",
    rows: [0.55, 0.6, 0.65].map(t => ({model: "v2 calibrated", ...roiSim(test, "p2c", t)})), baselines: [{model: "Blind: every OVER", ...roiSim(test.map(r => ({...r, b: 1})), "b", 0.5)}, {model: "Blind: every UNDER", ...roiSim(test.map(r => ({...r, b: 0})), "b", 0.5)}]},
  };
  fs.writeFileSync(path.join(root, "data", "backtest.json"), JSON.stringify(out));
  fs.writeFileSync(path.join(root, "data", "calibration.json"), JSON.stringify({a: full.a, b: full.b, fittedOn: R.length, from: R[0].d, to: R[R.length - 1].d, generated: out.generated, note: "Platt scaling of the v2 model's P(over), fitted on walk-forward predictions against proxy lines"}));
  const m = out.outOfSample; console.log(`${R.length} predictions (${test.length} out-of-sample)\nBrier  v1 ${m.v1.brier.toFixed(4)}  v2 ${m.v2.brier.toFixed(4)}  v2+cal ${m.v2Calibrated.brier.toFixed(4)}  (coin flip 0.25)  v1+cal ${m.v1Calibrated.brier.toFixed(4)}\nLogLoss v1 ${m.v1.logLoss.toFixed(4)}  v2 ${m.v2.logLoss.toFixed(4)}  v2+cal ${m.v2Calibrated.logLoss.toFixed(4)}\ncalibration a=${cal.a.toFixed(3)} b=${cal.b.toFixed(3)}`);
  console.log("minutes MAE:", out.minutes.rows.map(r => `${r.label}: ${r.mae.toFixed(2)}`).join(" | ")); console.log("windows:", out.windows.map(w => `${w.window}: ${w.brier.toFixed(4)}`).join(" | ")); console.log("roi:", out.roi.rows.map(r => `${r.threshold}: ${r.bets} bets ${(r.winRate*100).toFixed(1)}% ROI ${(r.roi*100).toFixed(1)}%`).join(" | "), "| baselines:", out.roi.baselines.map(r => `${r.model} ${(r.winRate*100).toFixed(1)}% ROI ${(r.roi*100).toFixed(1)}%`).join(" | "), "| free intercept", free.b.toFixed(3));
}
if (require.main === module) main();
module.exports = {run, metrics};
