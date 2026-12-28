// Engine: v2 model, minutes projection, teammate/lineup logic, betting maths, Top-10 builder, teammate and head-to-head analysis.
// Pure functions (no DOM). Runs in the browser after stats.js and in Node (tools/, tests). Nothing here invents data: missing inputs stay null.
// Log row: [date, opp, home, min, pts, reb, ast, fg3, stl, blk, tov, gameId, seasonType, team, started(1/0/null), usage(0-1/null)]
const _stats = typeof require === "function" ? require("./stats.js") : {PROPS, mean, median, sd, probabilities, ctxFactors, norm, clamp}; // browser: globals from stats.js
(function (root, S) {
const {PROPS, mean, median, sd, probabilities, ctxFactors, norm, clamp} = S;

// ---------- thresholds (exported so the UI can describe them) ----------
const CFG = {minSupports: 4, maxAgainst: 1, minOdds: 1.7, minLogs: 15, minExpMin: 18, minProb: 0.56, minHist: 0.5, maxPerGame: 4, topN: 10, staleLinesMin: 12 * 60};

// ---------- odds maths ----------
const dec = a => a == null ? null : a > 0 ? 1 + a / 100 : 1 + 100 / -a;
const impl = a => a == null ? null : 1 / dec(a);
function noVig(over, under) { // two-way market with the bookmaker margin removed when both prices exist
  const o = impl(over), u = impl(under);
  if (o != null && u != null) { const t = o + u; return {over: o / t, under: u / t, margin: t - 1, vigRemoved: true}; }
  return {over: o, under: u, margin: null, vigRemoved: false}; // one price only: still contains the margin, flagged
}
const evUnit = (pWin, pLose, price) => { const d = dec(price); return d == null ? null : pWin * (d - 1) - pLose; }; // push refunds the stake (counts as 0)
const fmtOdds = a => a == null ? "—" : a > 0 ? "+" + a : String(a);

// ---------- calibration / metrics ----------
const logit = p => Math.log(clamp(p, 1e-4, 1 - 1e-4) / (1 - clamp(p, 1e-4, 1 - 1e-4)));
const sigm = z => 1 / (1 + Math.exp(-z));
function applyCal(pr, cal) { // Platt scaling on P(over | no push); leaves push mass alone
  if (!cal || cal.a == null) return pr;
  const m = pr.over + pr.under; if (m <= 0) return pr;
  const pc = sigm(cal.a * logit(pr.over / m) + cal.b);
  return {...pr, over: pc * m, under: (1 - pc) * m};
}
function fitPlatt(ps, ys, slopeOnly = false, iters = 60) { // logistic regression y ~ sigmoid(a*logit(p)+b): damped Newton (backtracking line search); slopeOnly pins b = 0
  const x = ps.map(p => logit(p)), nll = (a, b) => { let t = 0; for (let i = 0; i < x.length; i++) { const z = a * x[i] + b; t += Math.log(1 + Math.exp(-Math.abs(z))) + Math.max(z, 0) - ys[i] * z; } return t; };
  let a = 1, b = 0, cur = nll(a, b);
  for (let it = 0; it < iters; it++) {
    let g0 = 0, g1 = 0, h00 = 1e-6, h01 = 0, h11 = 1e-6;
    for (let i = 0; i < x.length; i++) { const p = sigm(a * x[i] + b), e = p - ys[i], w = p * (1 - p); g0 += e * x[i]; g1 += e; h00 += w * x[i] * x[i]; h01 += w * x[i]; h11 += w; }
    let da, db = 0; if (slopeOnly) da = g0 / h00; else { const det = h00 * h11 - h01 * h01; if (Math.abs(det) < 1e-12) break; da = (h11 * g0 - h01 * g1) / det; db = (h00 * g1 - h01 * g0) / det; }
    let step = 1, ok = false; while (step > 1e-6) { const v = nll(a - step * da, b - step * db); if (v <= cur) { a -= step * da; b -= step * db; cur = v; ok = true; break; } step /= 2; }
    if (!ok || Math.abs(step * da) + Math.abs(step * db) < 1e-9) break;
  }
  return {a, b};
}
const brier = (ps, ys) => ps.reduce((s, p, i) => s + (p - ys[i]) ** 2, 0) / ps.length;
const logLoss = (ps, ys) => ps.reduce((s, p, i) => { const q = clamp(p, 1e-4, 1 - 1e-4); return s - (ys[i] ? Math.log(q) : Math.log(1 - q)); }, 0) / ps.length;
function calBins(ps, ys, edges) { // [{lo,hi,n,pred,actual}] for predicted-probability ranges
  return edges.slice(0, -1).map((lo, k) => { const hi = edges[k + 1], ix = ps.map((p, i) => i).filter(i => ps[i] >= lo && (ps[i] < hi || (k === edges.length - 2 && ps[i] <= hi)));
    return {lo, hi, n: ix.length, pred: ix.length ? mean(ix.map(i => ps[i])) : null, actual: ix.length ? mean(ix.map(i => ys[i])) : null}; });
}

// ---------- hit rates ----------
function sideHit(vals, line, side) { // pushes only occur on whole-number lines
  let hit = 0, push = 0; for (const v of vals) { if (v === line) push++; else if (side === "under" ? v < line : v > line) hit++; }
  const n = vals.length; return {n, hit, push, miss: n - hit - push, pct: n ? hit / n : null};
}
const seasonStartOf = season => { const y = parseInt(String(season || "").slice(0, 4), 10); return y ? `${y}-10-01` : null; };
function rateSet(logs, f, line, side, season) {
  const v = logs.map(f), sv = season ? logs.filter(l => l[0] >= season).map(f) : [];
  return {l5: sideHit(v.slice(0, 5), line, side), l10: sideHit(v.slice(0, 10), line, side), l20: sideHit(v.slice(0, 20), line, side), l40: sideHit(v.slice(0, 40), line, side), season: sideHit(sv, line, side)};
}

// ---------- minutes projection ----------
// Recency-weighted minutes over the last 10 games, ignoring games cut short (< 55% of the median: injury exits, garbage time).
function projMinutes(logs) {
  const m = logs.slice(0, 10).map(l => l[3]); if (m.length < 3) return null;
  const md = median(m), keep = m.filter(x => x >= 0.55 * md), use = keep.length >= 5 ? keep : m;
  const w = use.map((_, i) => Math.pow(0.85, i)), mu = use.reduce((s, x, i) => s + x * w[i], 0) / w.reduce((a, b) => a + b, 0);
  const wa = m.map((_, i) => Math.pow(0.85, i)), muAll = m.reduce((s, x, i) => s + x * wa[i], 0) / wa.reduce((a, b) => a + b, 0);
  return {mu, muAll, sd: sd(m), n: m.length, shortGames: m.length - keep.length}; // mu = typical minutes (display); muAll keeps short games, so it is the unbiased input for the stat model
}

// ---------- model v2: per-minute rate x projected minutes (v1 stays available as predict() in stats.js) ----------
function predictV2(logs, propKey, line, isHome, factors, cal) {
  const P = PROPS[propKey], f = P.f, n = logs.length; if (n < 5) return null;
  const v = logs.map(f), rec = logs.slice(0, 20), w = rec.map((_, i) => Math.pow(0.92, i));
  const wRate = rec.reduce((s, l, i) => s + f(l) * w[i], 0) / (rec.reduce((s, l, i) => s + Math.max(l[3], 1) * w[i], 0) || 1);
  const long = logs.slice(0, 40), lRate = long.reduce((s, l) => s + f(l), 0) / (long.reduce((s, l) => s + Math.max(l[3], 1), 0) || 1);
  const pm = projMinutes(logs); if (!pm) return null;
  let mu = (0.7 * wRate + 0.3 * lRate) * pm.muAll;
  const site = logs.filter(l => !!l[2] === isHome).map(f);
  if (site.length >= 3 && mean(v) > 0) { const k = site.length / (site.length + 8); mu *= 1 + clamp(k * (mean(site) / mean(v) - 1), -0.1, 0.1); }
  for (const x of factors || []) mu *= x.f;
  let s = sd(rec.map(f)); s = Math.max(s, Math.sqrt(Math.max(mu, 0.1)) * (P.normal ? 0.8 : 0.9));
  const pr = applyCal(probabilities(Math.max(mu, 0.05), s, line, !!P.normal), cal);
  const cv = s / Math.max(mu, 0.1), conf = n >= 20 && cv < 0.5 ? "High" : n >= 10 ? "Medium" : "Low";
  return {mu, sd: s, ...pr, conf, n, mProj: pm.mu, mAll: pm.muAll, mSd: pm.sd};
}

// ---------- teammate presence ----------
const _gs = new WeakMap();
const gameSet = q => { let s = _gs.get(q); if (!s) { s = new Set(q.logs.map(l => l[11])); _gs.set(q, s); } return s; };
function firstOn(q, team) { let d = null; for (const l of q.logs) if ((l[13] == null || l[13] === team) && (d === null || l[0] < d)) d = l[0]; return d; }
const avgMin = (q, n) => { const m = q.logs.slice(0, n).map(l => l[3]); return m.length ? mean(m) : 0; };
// Games where `mate` was on the same team as the player: "with" = mate has box-score minutes, "without" = he does not.
function splitMate(logs, mate, team) {
  const since = firstOn(mate, team), ids = gameSet(mate);
  const win = since ? logs.filter(l => l[0] >= since && (l[13] == null || l[13] === team)) : [];
  return {w: win.filter(l => ids.has(l[11])), wo: win.filter(l => !ids.has(l[11])), since};
}
// Several missing teammates without double counting: teammates are processed in minutes order and each later one is measured only
// inside the games where the earlier ones were also out. Each effect is shrunk by sample size and discounted by the share of the model's
// own recency-weighted sample that already came from games without him (so a long-term absence is not counted twice).
function multiTeammate(p, outs, propKey, logs) {
  const f = PROPS[propKey].f, team = p.team, base = logs.filter(l => l[13] == null || l[13] === team); let cur = base, fac = 1, minFac = 1, used = 0; const mates = [];
  const rec = base.slice(0, 20), wts = rec.map((_, i) => Math.pow(0.92, i)), wsum = wts.reduce((a, b) => a + b, 0) || 1;
  for (const o of outs.slice(0, 4)) {
    const q = o.p, {w, wo, since} = splitMate(cur, q, team), ids = gameSet(q);
    const ok = w.length >= 3 && wo.length >= 3 && mean(w.map(f)) > 0 && mean(w.map(l => l[3])) > 0;
    const r = {id: q.id, name: q.name, status: o.status, nWith: w.length, nWithout: wo.length, mWith: w.length ? mean(w.map(f)) : null, mWithout: wo.length ? mean(wo.map(f)) : null,
      minWith: w.length ? mean(w.map(l => l[3])) : null, minWithout: wo.length ? mean(wo.map(l => l[3])) : null, ok, conditioned: used > 0, since, ratio: null};
    if (ok) {
      const k = wo.length / (wo.length + 10), rs = 1 + k * (r.mWithout / r.mWith - 1), rm = 1 + k * (r.minWithout / r.minWith - 1);
      const sh = rec.reduce((s, l, i) => s + (since && l[0] >= since && !ids.has(l[11]) ? wts[i] : 0), 0) / wsum; // share of the model sample already without him
      r.share = sh; r.ratio = rs / ((1 - sh) + sh * rs); fac *= r.ratio; minFac *= rm / ((1 - sh) + sh * rm); cur = wo; used++;
    }
    mates.push(r);
  }
  return {f: clamp(fac, 0.8, 1.2), minF: clamp(minFac, 0.8, 1.25), mates, used};
}
// Per-game usage with vs without a teammate (null when the per-game usage was not stored)
const meanUsg = rows => { const u = rows.map(l => l[15]).filter(x => x != null); return u.length ? {v: mean(u), n: u.length} : null; };

// ---------- availability, lineups ----------
function classify(status) {
  const s = String(status || "").toLowerCase();
  if (/out|inactive|suspend|not with|g league|assign/.test(s)) return "out";
  if (/doubtful/.test(s)) return "doubtful";
  if (/questionable|day|gtd|game.?time/.test(s)) return "questionable";
  if (/probable/.test(s)) return "probable";
  return s ? "questionable" : "unknown";
}
function indexInjuries(inj, players) {
  const byId = new Map(), byName = new Map(); if (!inj || !inj.ok) return {ok: false, get: () => null};
  for (const i of inj.items) { const rec = {status: i.status, cls: classify(i.status), detail: i.detail || "", id: i.id, name: i.name}; if (i.id != null) byId.set(i.id, rec); byName.set(norm(i.name), rec); }
  return {ok: true, updated: inj.updated, get: p => byId.get(p.id) || byName.get(norm(p.name)) || null};
}
// Starting-lineup status: confirmed (ESPN published starters) or projected from recent starts / minutes. Always labelled.
function lineupInfo(p, ctx) {
  const lu = ctx.lineups && ctx.lineups.games && ctx.lineups.games[ctx.gameId], tl = lu && lu.teams && lu.teams[p.team];
  if (tl) { const st = tl.ids.includes(p.id); return {confirmed: true, starter: st, label: st ? "Confirmed starter" : "Confirmed bench", basis: "starting five published by ESPN"}; }
  const pool = ctx.healthy || [p], known = q => q.logs.slice(0, 5).filter(l => l[14] != null), have = pool.filter(q => known(q).length >= 3).length;
  if (have >= Math.ceil(pool.length * 0.6)) {
    const key = q => { const k = known(q); return (k.length >= 3 ? k.filter(l => l[14]).length / k.length : 0) * 1000 + avgMin(q, 10); };
    const top = [...pool].sort((a, b) => key(b) - key(a)).slice(0, 5).map(q => q.id), k = known(p), s = k.filter(l => l[14]).length;
    const st = top.includes(p.id); return {confirmed: false, starter: st, label: st ? "Projected starter" : "Projected bench", basis: k.length >= 3 ? `started ${s} of last ${k.length}; healthy roster re-ranked` : "ranked by minutes among healthy players"};
  }
  const top = [...pool].sort((a, b) => avgMin(b, 10) - avgMin(a, 10)).slice(0, 5).map(q => q.id), st = top.includes(p.id);
  return {confirmed: false, starter: st, label: st ? "Projected starter" : "Projected bench", basis: "by recent minutes (starter flags not synced yet)"};
}

// ---------- candidate building ----------
const prettyProp = k => PROPS[k].label;
function shop(entry, model, side, cal) { // every bookmaker's line/price scored with the model
  const rows = [], normal = !!model.normal;
  for (const [book, b] of Object.entries(entry.books || {})) {
    if (b.line == null) continue; const price = b[side];
    const pr = applyCal(probabilities(Math.max(model.mu, 0.05), model.sd, b.line, normal), cal), pWin = pr[side], pLose = side === "over" ? pr.under : pr.over;
    rows.push({book, line: b.line, price: price ?? null, other: (side === "over" ? b.under : b.over) ?? null, pWin, ev: price == null ? null : evUnit(pWin, pLose, price)});
  }
  return rows.sort((a, b) => (b.ev ?? -9) - (a.ev ?? -9) || (side === "over" ? a.line - b.line : b.line - a.line));
}
function reasonsFor(c) {
  const R = [], h = c.hist, ord = c.side === "over" ? "OVER" : "UNDER";
  if (h.l10.n >= 5) R.push(`${ord} ${c.line} ${prettyProp(c.prop).toLowerCase()} hit in ${h.l10.hit} of the last ${h.l10.n} games${h.l20.n >= 15 ? ` and ${h.l20.hit} of ${h.l20.n} over 20` : ""}.`);
  R.push(`Model expects ${c.mu.toFixed(1)} (±${c.sd.toFixed(1)}) from ~${c.expMin.toFixed(0)} minutes${c.lineup ? `, ${c.lineup.label.toLowerCase()}` : ""}.`);
  const m = c.mates.find(x => x.ok && x.status && /out|doubtful/i.test(x.status));
  if (m) R.push(`${m.name} (${m.status}): ${m.mWithout.toFixed(1)} avg in ${m.nWithout} games without him vs ${m.mWith.toFixed(1)} with.`);
  if (c.dvpNote) R.push(c.dvpNote);
  if (c.edge != null) R.push(`Model ${(c.pCal * 100).toFixed(0)}% vs book ${(c.implied * 100).toFixed(0)}% ${c.vigRemoved ? "(margin removed)" : "(price includes margin)"} = ${c.edge >= 0 ? "+" : ""}${(c.edge * 100).toFixed(1)} pts.`);
  return R.slice(0, 4);
}
// env: {players, games, day, lines, hist, injuries, teams, lgDef, dvp, lineups, cal, season, now, scoreDate}
function buildCandidates(env) {
  const out = [], season = seasonStartOf(env.season), lines = env.lines || {}, inj = indexInjuries(env.injuries, env.players), now = env.now ? +new Date(env.now) : Date.now();
  const sel = (env.games || []).filter(g => g.status === 1 && (g.day ?? 0) === (env.day ?? 0));
  const rep = analystReport(env), deskBy = new Map(rep.games.map(g => [g.id, g])); // the Analyst Desk read feeds every pick
  const RK = teamRanks(env.teams), dvpLg = (pos, k) => { const v = Object.values(env.dvp || {}).map(d => d[pos] && d[pos].v && d[pos].v[k]).filter(x => x != null); return v.length ? mean(v) : null; };
  const dvpOf = (opp, p, k) => { const d = env.dvp && env.dvp[opp], c = d && p.pos && d[p.pos]; return c && c.r && c.r[k] != null ? {r: c.r[k], of: c.of, v: c.v[k]} : null; };
  for (const g of sel) for (const sd_ of ["home", "away"]) {
    const dg = deskBy.get(g.id), dS = dg && dg[sd_], dO = dg && dg[sd_ === "home" ? "away" : "home"];
    const team = g[sd_].tri, opp = g[sd_ === "home" ? "away" : "home"].tri, home = sd_ === "home", roster = env.players.filter(p => p.team === team && p.logs.length >= 10);
    const outs = [], healthy = [];
    for (const p of roster) { const i = inj.get(p); if (i && (i.cls === "out" || i.cls === "doubtful")) outs.push({p, status: i.status}); else healthy.push(p); }
    outs.sort((a, b) => avgMin(b.p, 10) - avgMin(a.p, 10));
    for (const p of healthy) {
      const inf = inj.get(p), logs = p.logs, lineup = lineupInfo(p, {lineups: env.lineups, gameId: g.id, healthy: healthy.filter(q => avgMin(q, 10) >= 12)});
      const daysIdle = (Date.parse(env.scoreDate || new Date(now).toISOString().slice(0, 10)) - Date.parse(logs[0][0])) / 864e5;
      if (avgMin(p, 10) < 15 || daysIdle > 21) continue; // not a rotation player right now / no recent games
      for (const prop of Object.keys(PROPS)) {
        const key = norm(p.name) + "|" + prop, entry = lines[key]; if (!entry || entry.line == null) continue;
        if (entry.startsAt && Date.parse(entry.startsAt) < now) continue; // game started: line no longer bettable
        const f = PROPS[prop].f, line = entry.line, mt = multiTeammate(p, outs, prop, logs);
        const sit = {opp, home, teams: env.teams, lgDef: env.lgDef, scoreDate: g.date, out: []};
        const cx = ctxFactors(p, prop, sit).factors.slice(); // pace / defence / blowout / back-to-back (v1 teammate factor disabled; v2 replaces it)
        if (mt.used) cx.push({name: "Teammates out", f: mt.f, note: mt.mates.filter(m => m.ok).map(m => `${m.name}: ${m.mWithout.toFixed(1)} avg in ${m.nWithout} g without vs ${m.mWith.toFixed(1)} with${m.conditioned ? " (given earlier absences)" : ""}`).join("; ")});
        const model = predictV2(logs, prop, line, home, cx, env.cal); if (!model) continue; model.normal = !!PROPS[prop].normal;
        const raw = predictV2(logs, prop, line, home, cx, null);
        const nv = noVig(entry.over, entry.under), vals20 = logs.slice(0, 20).map(f), avg20 = mean(vals20), sd20 = sd(vals20), expMin = model.mProj * mt.minF;
        const hrows = logs.filter(l => l[1] === opp), hv = hrows.map(f), seasonRows = season ? logs.filter(l => l[0] >= season) : [];
        const trend = {min5: mean(logs.slice(0, 5).map(l => l[3])), min20: mean(logs.slice(0, 20).map(l => l[3])), avg5: mean(logs.slice(0, 5).map(f)), avg10: mean(logs.slice(0, 10).map(f)), season: seasonRows.length ? mean(seasonRows.map(f)) : null, seasonN: seasonRows.length};
        const oppT = (env.teams || {})[opp], oppDef = oppT ? {rank: RK.def[opp], v: oppT.def, pace: oppT.pace, paceRank: RK.pace[opp], of: RK.n} : null;
        const move = (env.hist && env.hist[key]) || null, mv = move && move.length > 1 ? {open: move[0], cur: move[move.length - 1], n: move.length} : null;
        const dv = dvpOf(opp, p, prop), mf = cx.filter(x => /pace|defense/i.test(x.name)).reduce((a, x) => a * x.f, 1);
        for (const side of ["over", "under"]) {
          const pc = model[side] / Math.max(model.over + model.under, 1e-9), pr = raw ? raw[side] / Math.max(raw.over + raw.under, 1e-9) : null;
          const hist = rateSet(logs, f, line, side, season), h2h = sideHit(hv, line, side), price = side === "over" ? entry.over : entry.under;
          const implied = price == null ? null : nv[side], edge = implied == null ? null : pc - implied;
          const pLose = side === "over" ? model.under : model.over, ev = price == null ? null : evUnit(model[side], pLose, price);
          const wh = (r, k) => (r.hit + 0.5 * k) / (r.n + k), histBlend = 0.25 * wh(hist.l5, 5) + 0.35 * wh(hist.l10, 5) + 0.4 * wh(hist.l20, 5);
          const avail = !inf ? (inj.ok ? 1 : 0.9) : inf.cls === "probable" ? 0.95 : inf.cls === "questionable" ? 0.75 : 0.9;
          const lu = lineup.confirmed ? 1 : 0.85, role = expMin >= 32 ? 1 : expMin >= 26 ? 0.9 : expMin >= 20 ? 0.75 : 0.6, volat = model.mSd / Math.max(model.mProj, 1) > 0.3 ? 0.85 : 1;
          const cert = avail * lu * role * volat, match = clamp(0.5 + (side === "over" ? mf - 1 : 1 - mf) * 5, 0, 1);
          const parts = [[0.40, pc], [0.25, histBlend], [0.12, edge == null ? null : clamp(0.5 + edge * 2.5, 0, 1)], [0.08, match], [0.15, cert]].filter(x => x[1] != null);
          const score = 100 * parts.reduce((s, x) => s + x[0] * x[1], 0) / parts.reduce((s, x) => s + x[0], 0);
          const flags = []; if (inf && inf.cls !== "unknown") flags.push(`${inf.status}${inf.detail ? ": " + inf.detail.slice(0, 90) : ""}`);
          if (!inj.ok) flags.push("Injury feed unavailable: availability unverified"); if (!lineup.confirmed) flags.push("Lineup not confirmed (projected)");
          if (logs.length < 20) flags.push(`Small sample (${logs.length} games)`); if (volat < 1) flags.push("Minutes volatile");
          if (!nv.vigRemoved && price != null) flags.push("Only one side priced: implied probability still includes margin");
          if (mt.mates.some(m => !m.ok && /out|doubtful/i.test(m.status))) flags.push("Teammate out but too few games with/without him to adjust");
          const c = {id: `${g.date}|${p.id}|${prop}|${side}`, pid: p.id, name: p.name, team, opp, home, gameId: g.id, date: g.date, startUTC: g.startUTC, prop, line, side, book: entry.book,
            price, otherPrice: side === "over" ? entry.under : entry.over, implied, vigRemoved: nv.vigRemoved, margin: nv.margin, edge, ev, pModel: pr, pCal: pc, push: model.push, mu: model.mu, sd: model.sd, conf: model.conf, n: logs.length,
            hist, avg20, sd20, cv: sd20 / Math.max(avg20, 0.1), expMin, mSd: model.mSd, lineup, avail: inf ? {status: inf.status, cls: inf.cls, detail: inf.detail} : {status: inj.ok ? "No injury listed" : "Unknown", cls: inj.ok ? "healthy" : "unknown"},
            mates: mt.mates, outs: outs.map(o => ({id: o.p.id, name: o.p.name, status: o.status, min: avgMin(o.p, 10)})), factors: cx, h2h, dvp: dv, shop: shop(entry, model, side, env.cal), move: mv, lineUpdated: env.linesUpdated || null,
            usg: p.usg, pos: p.pos, histBlend, score, flags, hasLine: true, trend, oppDef, dvpLg: dv ? dvpLg(p.pos, prop) : null, desk: dg ? {gameId: g.id, paceTag: dg.paceTag, projPace: dg.projPace, keyOuts: dg.keyOuts, beneficiary: dS.beneficiaries.find(b => b.p.id === p.id) || null, hot: dS.form.hot.find(x => x.p.id === p.id) || null, cold: dS.form.cold.find(x => x.p.id === p.id) || null, oppSoft: dO.spots.soft, oppTough: dO.spots.tough} : null, h2hS: {n: hv.length, mean: hv.length ? mean(hv) : null, min: hrows.length ? mean(hrows.map(l => l[3])) : null}};
          if (dv) { const top = dv.r <= Math.ceil(dv.of / 3), low = dv.r > dv.of - Math.ceil(dv.of / 3); if ((side === "over" && top) || (side === "under" && low)) c.dvpNote = `${opp} ranks #${dv.r} of ${dv.of} in ${prettyProp(prop).toLowerCase()} allowed to ${p.pos}s.`; }
          c.reasons = reasonsFor(c);
          c.reliable = c.n >= CFG.minLogs && expMin >= CFG.minExpMin && pc >= CFG.minProb && histBlend >= CFG.minHist;
          out.push(c);
        }
      }
    }
  }
  return out;
}
// Best reliable side per player (no duplicates), at most `maxPerGame` per game, never padded to ten.
const oddsOk = (c, minOdds) => !(minOdds > 1) || (c.price != null && dec(c.price) >= minOdds - 1e-9); // minimum DECIMAL odds on the pick's own side; no price = cannot verify = excluded
function rankPicks(cands, n = CFG.topN, maxPerGame = CFG.maxPerGame, minOdds = CFG.minOdds) { // ranked by Analyst Score; the analyst factors must agree (>= minSupports for, <= maxAgainst against)
  const seenP = new Set(), perG = {}, out = [];
  const ok = cands.filter(c => c.reliable && oddsOk(c, minOdds)).map(c => ({c, a: analysis(c)})).filter(x => x.a.agree).sort((x, y) => y.a.score - x.a.score);
  for (const {c, a} of ok) {
    if (seenP.has(c.pid) || (perG[c.gameId] || 0) >= maxPerGame) continue;
    seenP.add(c.pid); perG[c.gameId] = (perG[c.gameId] || 0) + 1; out.push({...c, rank: out.length + 1, analystScore: a.score, grade: a.grade}); if (out.length >= n) break;
  }
  return out;
}

// ---------- WITHOUT TEAMMATE analysis ----------
function summarize(rows, prop, line, side) {
  const f = PROPS[prop].f, n = rows.length, m = k => n ? mean(rows.map(l => l[k])) : null, v = rows.map(f), h = r => sideHit(r.map(f), line, side), u = meanUsg(rows);
  return {n, pts: m(4), reb: m(5), ast: m(6), min: m(3), usg: u ? u.v : null, usgN: u ? u.n : 0, prop: n ? mean(v) : null, median: n ? median(v) : null, hit: h(rows), l5: h(rows.slice(0, 5)), l10: h(rows.slice(0, 10)), rows};
}
function withoutAnalysis(p, mate, prop, line, side, players) {
  const {w, wo, since} = splitMate(p.logs, mate, p.team), team = p.team;
  const rot = players.filter(q => q.team === team && q.id !== p.id && q.id !== mate.id && avgMin(q, 20) >= 18);
  const others = l => rot.filter(q => { const d = firstOn(q, team); return d && l[0] >= d && !gameSet(q).has(l[11]); }).map(q => q.name);
  const tag = rows => rows.map(l => ({l, others: others(l)})), W = tag(w), WO = tag(wo);
  const isoW = W.filter(x => !x.others.length).map(x => x.l), isoWO = WO.filter(x => !x.others.length).map(x => x.l);
  const sm = (rows) => summarize(rows, prop, line, side);
  const warn = n => n === 0 ? "No qualifying games" : n < 5 ? "Insufficient sample (<5 games)" : n < 10 ? "Small sample (<10 games)" : null;
  return {since, rotation: rot.map(q => q.name), all: {with: sm(w), without: sm(wo)}, isolated: {with: sm(isoW), without: sm(isoWO)}, tagged: WO, warnAll: warn(wo.length), warnIso: warn(isoWO.length),
    windowNote: since ? `Games since ${since} (${mate.name}'s earliest game on file with ${team})` : `${mate.name} has no games on file with ${team}`};
}

// ---------- HEAD-TO-HEAD analysis ----------
function h2hAnalysis(p, opp, older, prop, line, side, opt = {}, season) {
  const seen = new Set(); let rows = p.logs.concat(older || []).filter(l => l[1] === opp && !seen.has(l[11]) && seen.add(l[11])).sort((a, b) => b[0] < a[0] ? -1 : b[0] > a[0] ? 1 : 0);
  const total = rows.length, since = (p.logs.concat(older || [])).reduce((d, l) => !d || l[0] < d ? l[0] : d, null), recentMin = avgMin(p, 10);
  if (opt.season === "current" && season) rows = rows.filter(l => l[0] >= season);
  if (opt.type && opt.type !== "all") rows = rows.filter(l => l[12] === ({reg: 2, po: 3, pi: 5})[opt.type]);
  if (opt.comparable) rows = rows.filter(l => Math.abs(l[3] - recentMin) <= 0.25 * recentMin);
  const s = summarize(rows, prop, line, side), f = PROPS[prop].f, vals = rows.map(f), other = rows.filter(l => l[13] && l[13] !== p.team).length;
  const roleShift = rows.length >= 3 && recentMin > 0 && Math.abs(s.min - recentMin) / recentMin > 0.25;
  const d = vals.length ? {max: Math.max(...vals), min: Math.min(...vals), sd: sd(vals)} : null;
  return {...s, total, since, recentMin, otherTeamGames: other, roleShift, latest: rows[0] || null, spread: d, last5: rows.slice(0, 5), recentAvg: mean(p.logs.slice(0, 10).map(f))};
}

// ---------- grading (used by tools/snapshot.js) ----------
function gradeLog(entry, players) {
  const p = players.find(x => x.id === entry.pid); if (!p) return null;
  const l = p.logs.find(x => x[0] === entry.date); if (!l) return null;
  const v = PROPS[entry.prop].f(l), res = v === entry.line ? "PUSH" : (entry.side === "over" ? v > entry.line : v < entry.line) ? "WIN" : "LOSS";
  return {actual: v, result: res, min: l[3]};
}
const unitProfit = (res, price) => res === "PUSH" ? 0 : res === "WIN" ? (dec(price) - 1) : -1;

// ---------- Analyst desk: game scouting reports from synced data only (no lines needed) ----------
function teamRanks(teams) {
  const L = Object.entries(teams || {}), rk = (key, asc) => { const m = {}; [...L].sort((a, b) => asc ? a[1][key] - b[1][key] : b[1][key] - a[1][key]).forEach(([t], i) => m[t] = i + 1); return m; };
  return {pace: rk("pace", false), def: rk("def", true), net: rk("net", false), n: L.length}; // pace 1 = fastest, def 1 = best defence (lowest rating), net 1 = best
}
// Teammates who historically gain the most when a given player is out. Effects of different absentees overlap, so they are not additive.
function beneficiaries(healthy, outs, team) {
  const best = new Map(), M = (rows, k) => mean(rows.map(l => l[k]));
  for (const o of outs) for (const p of healthy) {
    const {w, wo} = splitMate(p.logs, o.p, team); if (w.length < 4 || wo.length < 4) continue;
    const a = {pts: M(wo, 4), reb: M(wo, 5), ast: M(wo, 6), min: M(wo, 3)}, b = {pts: M(w, 4), reb: M(w, 5), ast: M(w, 6), min: M(w, 3)}, d = {pts: a.pts - b.pts, reb: a.reb - b.reb, ast: a.ast - b.ast, min: a.min - b.min};
    const pra = d.pts + d.reb + d.ast, shrunk = pra * wo.length / (wo.length + 10), row = {p, out: o, nWith: w.length, nWithout: wo.length, with: b, without: a, delta: d, praDelta: pra, shrunk};
    if (shrunk >= 1.5 && d.min > -1 && (!best.has(p.id) || best.get(p.id).shrunk < shrunk)) best.set(p.id, row);
  }
  return [...best.values()].sort((x, y) => y.shrunk - x.shrunk);
}
function softSpots(dvp, tri) { // positions/stats where this defence ranks worst (rank 1 = allows the most) and best
  const cells = (dvp && dvp[tri]) || {}, L = [];
  for (const [pos, c] of Object.entries(cells)) if (c.n >= 8 && c.r) for (const k of ["PTS", "REB", "AST", "FG3"]) if (c.r[k] != null) L.push({pos, k, r: c.r[k], v: c.v[k], of: c.of});
  L.sort((a, b) => a.r - b.r); return {soft: L.slice(0, 2).filter(x => x.r <= Math.ceil(x.of / 4)), tough: L.slice(-1).filter(x => x.r > x.of - Math.ceil(x.of / 4))};
}
function formWatch(healthy) { // recent PTS+REB+AST (L5) against the L20 baseline
  const f = l => l[4] + l[5] + l[6], hot = [], cold = [];
  for (const p of healthy) { if (avgMin(p, 10) < 22 || p.logs.length < 15) continue; const l5 = mean(p.logs.slice(0, 5).map(f)), l20 = mean(p.logs.slice(0, 20).map(f)), d = l5 - l20;
    const r = {p, l5, l20, d, pct: l20 > 0 ? d / l20 : 0}; if (r.pct >= 0.15 && d >= 3) hot.push(r); else if (r.pct <= -0.15 && d <= -3) cold.push(r); }
  return {hot: hot.sort((a, b) => b.d - a.d).slice(0, 2), cold: cold.sort((a, b) => a.d - b.d).slice(0, 1)};
}
// env: {players, games, day, injuries, teams, lgPace, lgDef, dvp}
function analystReport(env) {
  const R = teamRanks(env.teams), inj = indexInjuries(env.injuries, env.players), N = R.n, fx = (x, d = 1) => x == null ? "n/a" : x.toFixed(d), out = [];
  const games = (env.games || []).filter(g => g.status === 1 && (g.day ?? 0) === (env.day ?? 0));
  for (const g of games) {
    const sides = ["away", "home"].map(sd => {
      const tri = g[sd].tri, opp = g[sd === "home" ? "away" : "home"].tri, roster = env.players.filter(p => p.team === tri && p.logs.length >= 10), outs = [], healthy = [], questionable = [];
      for (const p of roster) { const i = inj.get(p); if (i && (i.cls === "out" || i.cls === "doubtful")) outs.push({p, id: p.id, name: p.name, status: i.status, detail: i.detail, min: avgMin(p, 10), ppg: mean(p.logs.slice(0, 10).map(l => l[4]))}); else { healthy.push(p); if (i && i.cls === "questionable") questionable.push({p, name: p.name, status: i.status, detail: i.detail}); } }
      outs.sort((a, b) => b.min - a.min); const t = (env.teams || {})[tri] || null;
      return {tri, opp, home: sd === "home", pace: t && t.pace, def: t && t.def, net: t && t.net, paceRank: R.pace[tri], defRank: R.def[tri], netRank: R.net[tri], outs, questionable,
        beneficiaries: beneficiaries(healthy.filter(p => avgMin(p, 10) >= 15), outs.filter(o => o.min >= 15), tri).slice(0, 4), form: formWatch(healthy), spots: softSpots(env.dvp, tri)};
    });
    const [A_, H] = sides, hasP = A_.pace != null && H.pace != null, proj = hasP ? (A_.pace + H.pace) / 2 : null, diff = hasP && env.lgPace ? proj - env.lgPace : null, takes = [];
    if (hasP) takes.push(`Pace: ${A_.tri} plays at ${fx(A_.pace)} possessions (#${A_.paceRank} of ${N}) and ${H.tri} at ${fx(H.pace)} (#${H.paceRank}), so I project about ${fx(proj)} vs the league's ${fx(env.lgPace)}: ${diff > 1 ? "a faster-than-average game, which lifts counting-stat volume for both sides" : diff < -1 ? "a slower-than-average game, which trims counting-stat volume" : "an average-paced game"}.`);
    if (A_.def != null && H.def != null) takes.push(`Defence: ${H.tri} rates ${fx(H.def)} points allowed per 100 (#${H.defRank}, lower is better) and ${A_.tri} rates ${fx(A_.def)} (#${A_.defRank}). ${H.defRank + 8 <= A_.defRank ? H.tri + " has the clear defensive edge." : A_.defRank + 8 <= H.defRank ? A_.tri + " has the clear defensive edge." : "Neither defence has a large edge."}`);
    for (const s of sides) {
      if (!inj.ok) { takes.push("Injury feed unavailable, so absences are not factored in."); break; }
      const key = s.outs.filter(o => o.min >= 20);
      takes.push(key.length ? `${s.tri} is without ${key.map(o => `${o.name} (${o.status}, ${fx(o.min, 0)} min, ${fx(o.ppg)} PPG)`).join(", ")}.` : `${s.tri} has no rotation absences listed${s.questionable.length ? "; questionable: " + s.questionable.map(q => q.name).join(", ") : ""}.`);
      const b = s.beneficiaries[0]; if (b) takes.push(`Biggest beneficiary: ${b.p.name} averages ${fx(b.without.pts + b.without.reb + b.without.ast)} PTS+REB+AST in ${b.nWithout} games without ${b.out.name} vs ${fx(b.with.pts + b.with.reb + b.with.ast)} in ${b.nWith} with him (${fx(b.without.min, 0)} vs ${fx(b.with.min, 0)} min).`);
    }
    out.push({id: g.id, date: g.date, startUTC: g.startUTC, away: A_, home: H, projPace: proj, paceDiff: diff, paceTag: diff == null ? null : diff > 1 ? "Fast" : diff < -1 ? "Slow" : "Average", takes, keyOuts: sides.reduce((n, s) => n + s.outs.filter(o => o.min >= 20).length, 0)});
  }
  const allB = out.flatMap(g => [g.away, g.home].flatMap(s => s.beneficiaries.map(b => ({...b, team: s.tri, opp: s.opp, home: s.home, gameId: g.id})))).sort((a, b) => b.shrunk - a.shrunk).slice(0, 8);
  const byPace = out.filter(g => g.projPace != null).sort((a, b) => b.projPace - a.projPace);
  return {games: out, board: {beneficiaries: allB, fastest: byPace[0] || null, slowest: byPace.length > 1 ? byPace[byPace.length - 1] : null}, injuriesOk: inj.ok, injuriesUpdated: inj.updated};
}

// ---------- Analyst analysis: eight factors per pick, each with a verdict (for / against / neutral) AND a 0-1 strength.
// The Analyst Score (what the Top 10 is ranked by) = 70% weighted factor strength + 30% model probability, minus 5 per factor that works against the pick
// and plus 1.5 for each supporting factor beyond three. So a high model % alone cannot reach the Top 10: the analyst factors have to agree.
const FACTOR_W = {history: 0.18, form: 0.10, minutes: 0.14, matchup: 0.18, pace: 0.06, h2h: 0.06, avail: 0.14, value: 0.14};
const _anCache = new WeakMap();
function analysis(c) {
  const hit = _anCache.get(c); if (hit) return hit;
  const over = c.side === "over", ord = c.side.toUpperCase(), P = prettyProp(c.prop), fx = (x, d = 1) => x == null ? "n/a" : x.toFixed(d), pc = x => x == null ? "n/a" : Math.round(x * 100) + "%", sg = (x, d = 1) => (x >= 0 ? "+" : "") + x.toFixed(d);
  const ordn = n => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ({1: "st", 2: "nd", 3: "rd"})[n % 10] || "th"), F = [], h = c.hist, tr = c.trend, desk = c.desk || null, cl = x => clamp(x, 0, 1), dir = x => over ? x : -x;
  const add = (key, label, st, sv, text, short) => F.push({key, label, st, s: cl(sv), w: FACTOR_W[key], text, short});
  const stOf = (good, bad) => good ? "for" : bad ? "against" : "neutral";
  // 1 history: how often the exact line was already cleared
  { const gap = c.avg20 - c.line;
    add("history", "History", stOf(c.histBlend >= 0.62, c.histBlend < 0.5), c.histBlend,
      `Cleared ${c.side} ${c.line} in ${h.l5.hit}/${h.l5.n} of the last 5, ${h.l10.hit}/${h.l10.n} of the last 10, ${h.l20.hit}/${h.l20.n} of the last 20${h.l40.n >= 30 ? `, ${h.l40.hit}/${h.l40.n} of the last 40` : ""}${h.season.n ? ` and ${h.season.hit}/${h.season.n} this season` : ""}. Averages ${fx(c.avg20)} ${P.toLowerCase()} over 20 games (${fx(Math.abs(gap))} ${gap >= 0 ? "above" : "below"} the line), typical swing ±${fx(c.sd20)}.`,
      `${c.side} ${c.line} hit ${h.l10.hit}/${h.l10.n} lately`); }
  // 2 recent form: last 5 against the 20-game baseline and the season
  { const base = c.avg20, d = base > 0 ? (tr.avg5 - base) / base : 0, sd_ = dir(d), tag = d >= 0.1 ? "running hot" : d <= -0.1 ? "running cold" : "steady";
    add("form", "Recent form", stOf(sd_ >= 0.08, sd_ <= -0.08), 0.5 + sd_ * 2.5,
      `Last 5 games average ${fx(tr.avg5)} ${P.toLowerCase()} vs ${fx(base)} over 20${tr.season != null ? ` and ${fx(tr.season)} for the season (${tr.seasonN} games)` : ""}: ${tag} (${sg(d * 100, 0)}% vs the 20-game baseline). Last 10 average ${fx(tr.avg10)}. ${(over && d >= 0.08) || (!over && d <= -0.08) ? "The trend points the same way as the pick." : (over && d <= -0.08) || (!over && d >= 0.08) ? "The trend points against the pick." : ""}`.trim(),
      `${tag} (L5 ${fx(tr.avg5)} vs L20 ${fx(base)})`); }
  // 3 minutes and role
  { const d5 = tr.min5 - tr.min20, vol = c.mSd / Math.max(c.expMin, 1);
    const good = over ? c.expMin >= 28 && vol < 0.3 : c.expMin <= 24, bad = over ? c.expMin < 22 || vol > 0.4 : c.expMin >= 34;
    const sv = over ? cl((c.expMin - 18) / 18) * (1 - Math.min(0.3, vol)) : cl((36 - c.expMin) / 18);
    add("minutes", "Minutes & role", stOf(good, bad), sv, `Projected ~${fx(c.expMin, 0)} minutes (±${fx(c.mSd)} game to game). ${c.lineup.label}: ${c.lineup.basis}. Last 5 games ${fx(tr.min5)} minutes vs ${fx(tr.min20)} over 20${Math.abs(d5) >= 2 ? `, ${d5 > 0 ? "a rising" : "a falling"} role` : ""}. ${over ? "More minutes mean more chances to clear the line." : "Fewer minutes limit how high the total can go."}`, `${fx(c.expMin, 0)} projected minutes${c.lineup.starter ? " as a starter" : " off the bench"}`); }
  // 4 opponent rank allowed
  { const dv = c.dvp, od = c.oppDef; let t = "", sv = 0.5, good = false, bad = false, short = "no defensive data";
    if (dv) { const thirds = Math.ceil(dv.of / 3), soft = dv.r <= thirds, tough = dv.r > dv.of - thirds; good = over ? soft : tough; bad = over ? tough : soft; const allow = 1 - (dv.r - 1) / Math.max(dv.of - 1, 1); sv = over ? allow : 1 - allow;
      t += `${c.opp} ranks ${ordn(dv.r)} of ${dv.of} in ${P.toLowerCase()} allowed to ${c.pos || "this position"}s (${fx(dv.v)} per game${c.dvpLg != null ? ` vs a league average of ${fx(c.dvpLg)}` : ""}; rank 1 allows the most). `; short = `${c.opp} ${soft ? "allows a lot" : tough ? "is stingy" : "is average"} in ${P.toLowerCase()} to ${c.pos || "the position"}s (#${dv.r})`; }
    if (od) { t += `Overall, their defence is rated ${fx(od.v)} points allowed per 100 possessions (${ordn(od.rank)}-best of ${od.of}).`;
      if (!dv) { good = over ? od.rank > od.of * 2 / 3 : od.rank <= od.of / 3; bad = over ? od.rank <= od.of / 3 : od.rank > od.of * 2 / 3; const weak = (od.rank - 1) / Math.max(od.of - 1, 1); sv = over ? weak : 1 - weak; short = `${c.opp} defence ranks ${ordn(od.rank)} of ${od.of}`; } }
    add("matchup", "Opponent rank allowed", dv || od ? stOf(good, bad) : "neutral", dv || od ? sv : 0.5, t || "No defensive ranking data available.", short); }
  // 5 pace (model factor plus the Analyst Desk's game projection)
  { const pf = c.factors.find(x => /pace/i.test(x.name)), od = c.oppDef, dk = desk && desk.projPace != null ? ` Analyst Desk projects about ${fx(desk.projPace)} possessions (${(desk.paceTag || "").toLowerCase()} pace).` : "";
    if (pf) { const good = over ? pf.f > 1.005 : pf.f < 0.995, bad = over ? pf.f < 0.995 : pf.f > 1.005;
      add("pace", "Game pace", stOf(good, bad), 0.5 + dir(pf.f - 1) * 15, `Expected pace moves this projection ${sg((pf.f - 1) * 100)}%${pf.note ? " (" + pf.note.replace(/[.\s]+$/, "") + ")" : ""}.${od && od.paceRank ? ` ${c.opp} plays at the ${ordn(od.paceRank)}-fastest pace of ${od.of}.` : ""}${dk} ${pf.f > 1.005 ? "More possessions mean more shots, boards and passes." : pf.f < 0.995 ? "Fewer possessions trim counting stats." : ""}`.trim(), `${pf.f > 1.005 ? "faster" : pf.f < 0.995 ? "slower" : "average"} game pace (${sg((pf.f - 1) * 100)}%)`); }
    else add("pace", "Game pace", "neutral", 0.5, "No pace data available." + dk, "no pace data"); }
  // 6 head-to-head
  { const hs = c.h2hS, hh = c.h2h;
    if (hs.n >= 3) { const r = hh.pct; add("h2h", "Head-to-head", stOf(r >= 0.6, r <= 0.4), (hh.hit + 1) / (hh.n + 2), `${hs.n} stored games vs ${c.opp}: averaged ${fx(hs.mean)} ${P.toLowerCase()} in ${fx(hs.min, 0)} minutes, cleared ${c.side} ${c.line} in ${hh.hit} of ${hh.n}. Open HEAD-TO-HEAD for older seasons, role changes and the game log.`, `${hh.hit}/${hh.n} vs ${c.opp}`); }
    else add("h2h", "Head-to-head", "neutral", 0.5, `Only ${hs.n} stored game${hs.n === 1 ? "" : "s"} vs ${c.opp}${hs.n ? ` (${fx(hs.mean)} avg)` : ""}: too few to weigh. Open HEAD-TO-HEAD for older seasons.`, `${hs.n} game${hs.n === 1 ? "" : "s"} vs ${c.opp}`); }
  // 7 teammates and availability (+ the Analyst Desk's beneficiary read)
  { const okm = c.mates.filter(m => m.ok && m.status && /out|doubtful/i.test(m.status)), qst = /questionable|day/i.test(c.avail.status || ""), prb = /probable/i.test(c.avail.status || "");
    let t = "", good = false, bad = false, short = "no key teammate absences", sv = c.avail.cls === "unknown" ? 0.5 : 0.75;
    if (okm.length) { const net = okm.reduce((a, m) => a * (m.ratio || 1), 1); good = over ? net > 1.02 : net < 0.98; bad = over ? net < 0.98 : net > 1.02; sv += dir(clamp((net - 1) * 2.5, -0.3, 0.3));
      t += okm.map(m => `${m.name} is ${m.status.toLowerCase()}: ${fx(m.mWithout)} ${P.toLowerCase()} in ${m.nWithout} games without him vs ${fx(m.mWith)} with${m.nWithout < 8 ? " (small sample)" : ""}${m.conditioned ? ", measured given the earlier absences" : ""}.`).join(" ") + ` Combined effect on the projection: ${sg((net - 1) * 100)}%. `; short = `${okm.map(m => m.name).join(" & ")} out`; }
    else t += c.outs.length ? `${c.outs.map(o => o.name).join(", ")} ${c.outs.length > 1 ? "are" : "is"} out, but there are too few games with and without ${c.outs.length > 1 ? "them" : "him"} to adjust. ` : "No key teammate absences listed. ";
    if (desk && desk.beneficiary) { const b = desk.beneficiary; t += `Analyst Desk: ${c.name} gains ${sg(b.praDelta)} PTS+REB+AST and ${sg(b.delta.min)} minutes per game without ${b.out.name} (${b.nWithout} games without, ${b.nWith} with). `; if (!okm.length) { sv += dir(clamp(b.shrunk / 10, 0, 0.2)); } }
    if (qst) { bad = true; good = false; sv = 0.3; t += `${c.name} himself is listed ${c.avail.status}${c.avail.detail ? " (" + c.avail.detail.slice(0, 80) + ")" : ""}. `; short = `own status: ${c.avail.status}`; } else if (prb) sv -= 0.1;
    if (c.lineup.confirmed) sv += 0.05;
    t += c.lineup.confirmed ? "The starting lineup is confirmed." : "The lineup is not confirmed yet, so check news near tip-off.";
    add("avail", "Teammates & availability", stOf(good, bad), sv, t, short); }
  // 8 price
  { if (c.edge != null) add("value", "Price & value", stOf(c.edge >= 0.03, c.edge < 0), 0.5 + c.edge * 2.5, `Model ${pc(c.pCal)} vs the book's ${pc(c.implied)} ${c.vigRemoved ? "(margin removed)" : "(includes margin, only one side priced)"}: ${sg(c.edge * 100)} points of edge, expected value ${c.ev == null ? "n/a" : sg(c.ev * 100) + "% per unit"} at ${E.fmtOdds(c.price)}.${c.shop && c.shop.length > 1 && c.shop[0].ev != null && c.shop[0].book !== c.book ? ` Best price: ${c.shop[0].book} ${c.shop[0].line} (${E.fmtOdds(c.shop[0].price)}).` : ""}${c.move && c.move.open[1] !== c.move.cur[1] ? ` The line moved ${c.move.open[1]} to ${c.move.cur[1]} since it was first seen.` : ""}`, `${sg(c.edge * 100)} pt edge vs the book`);
    else add("value", "Price & value", "neutral", 0.5, "No sportsbook price for this side, so value cannot be measured. The probability above is the model's alone.", "no price for this side"); }
  const scored = F.filter(x => x.st !== "neutral"), nf = F.filter(x => x.st === "for").length, na = F.filter(x => x.st === "against").length;
  const fa = F.reduce((a, x) => a + x.w * x.s, 0) / F.reduce((a, x) => a + x.w, 0), pcond = c.pCal;
  const score = Math.max(0, Math.min(100, 100 * (0.7 * fa + 0.3 * pcond) - 5 * na + 1.5 * Math.max(0, nf - 3)));
  const grade = score >= 72 ? "A" : score >= 64 ? "B" : score >= 56 ? "C" : "D";
  const strength = nf >= 5 && na === 0 ? "Strong" : nf - na >= 2 ? "Solid" : nf - na >= 0 ? "Mixed" : "Weak";
  const cases = F.filter(x => x.st === "for").map(x => x.short), risks = [...F.filter(x => x.st === "against").map(x => x.short), ...c.flags.filter(x => !/Lineup not confirmed/.test(x)).slice(0, 2)];
  const paragraph = `${c.name}'s ${ord} ${c.line} ${P.toLowerCase()} grades ${grade} (${strength.toLowerCase()}): ${cases.length ? cases.join("; ") : "no single factor stands out"}. ${risks.length ? "What could go wrong: " + risks.join("; ") + "." : "No major red flags in the data."} The model projects ${fx(c.mu)} (±${fx(c.sd)}) against the ${c.line} line, a ${pc(c.pCal)} chance of ${over ? "going over" : "staying under"}.`;
  const out = {headline: `${ord} ${c.line} ${c.prop}: ${nf} of ${scored.length} deciding factors support it, ${na} against.`, strength, grade, score, factorAvg: fa, factors: F, cases, risks, paragraph, supports: nf, against: na, agree: nf >= CFG.minSupports && na <= CFG.maxAgainst};
  _anCache.set(c, out); return out;
}

// ---------- Prediction history maths: wins/losses/pushes and return on a flat 1-unit stake at the price recorded before the game ----------
function historyStats(picks) {
  const g = picks.filter(x => x.status === "graded"), W = g.filter(x => x.result === "WIN").length, L = g.filter(x => x.result === "LOSS").length, P = g.filter(x => x.result === "PUSH").length;
  const priced = g.filter(x => x.profit != null && !isNaN(x.profit)), units = priced.reduce((s, x) => s + x.profit, 0);
  return {picks: picks.length, graded: g.length, pending: picks.filter(x => x.status === "pending").length, voided: picks.filter(x => x.status === "void").length, wins: W, losses: L, pushes: P,
    winRate: W + L ? W / (W + L) : null, lossRate: W + L ? L / (W + L) : null, priced: priced.length, units, roi: priced.length ? units / priced.length : null};
}
function historyByDay(picks) { // newest day first
  const days = {}; for (const x of picks) (days[x.date] = days[x.date] || []).push(x);
  return Object.keys(days).sort().reverse().map(d => ({date: d, items: days[d], ...historyStats(days[d])})); // .picks is the COUNT (from historyStats), .items the list
}
function cumulativeUnits(picks) { // by game date, then recording time; only graded priced picks
  let u = 0; return picks.filter(x => x.status === "graded" && x.profit != null).sort((a, b) => (a.date + a.recordedAt) < (b.date + b.recordedAt) ? -1 : 1).map(x => ({date: x.date, units: (u += x.profit)}));
}

const E = {historyStats, historyByDay, cumulativeUnits, oddsOk, analysis, analystReport, teamRanks, beneficiaries, softSpots, formWatch, CFG, dec, impl, noVig, evUnit, fmtOdds, logit, sigm, applyCal, fitPlatt, brier, logLoss, calBins, sideHit, seasonStartOf, rateSet, projMinutes, predictV2, splitMate, multiTeammate, meanUsg, classify,
  indexInjuries, lineupInfo, buildCandidates, rankPicks, withoutAnalysis, h2hAnalysis, gradeLog, unitProfit, shop, avgMin, firstOn, gameSet};
if (typeof module !== "undefined" && module.exports) module.exports = E; else root.E = E;
})(typeof window !== "undefined" ? window : globalThis, _stats);
