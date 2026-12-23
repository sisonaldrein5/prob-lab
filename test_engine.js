const S = require("./stats.js"), E = require("./engine.js"), B = require("./tools/backtest.js"), assert = require("assert");
const near = (a, b, m, t = 1e-6) => assert(Math.abs(a - b) < t, `${m}: ${a} vs ${b}`);
// ---- odds maths
near(E.dec(-110), 1.909090909, "dec -110"); near(E.dec(150), 2.5, "dec +150"); near(E.impl(100), 0.5, "impl +100");
const nv = E.noVig(-115, -105); near(nv.over + nv.under, 1, "no-vig sums to 1"); assert(nv.over > nv.under && nv.vigRemoved && nv.margin > 0.04, "margin removed");
const one = E.noVig(-120, null); assert(!one.vigRemoved && one.under === null && one.margin === null, "one price: flagged, not guessed");
near(E.evUnit(0.55, 0.45, -110), 0.55 * 0.909090909 - 0.45, "EV"); near(E.evUnit(0.5, 0.4, 100), 0.5 - 0.4, "EV with push refund"); assert(E.evUnit(0.6, 0.4, null) === null, "no price, no EV");
// ---- calibration maths
const ps = [], ys = []; let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
for (let i = 0; i < 6000; i++) { const t = 0.15 + 0.7 * rnd(), p = Math.min(0.98, Math.max(0.02, 0.5 + (t - 0.5) * 2)); ps.push(p); ys.push(rnd() < t ? 1 : 0); } // overconfident predictor
const pl = E.fitPlatt(ps, ys); assert(pl.a < 0.8 && pl.a > 0.3, "Platt shrinks an overconfident model, slope " + pl.a); const so = E.fitPlatt(ps, ys, true); assert(so.b === 0 && so.a < 0.9, "slope-only keeps b=0");
assert(E.brier([0.5, 0.5], [1, 0]) === 0.25 && E.logLoss([0.5, 0.5], [1, 0]) > 0.69 && E.logLoss([0.5, 0.5], [1, 0]) < 0.70, "metrics");
const cp = E.applyCal({over: 0.7, under: 0.2, push: 0.1}, {a: 0.5, b: 0}); near(cp.over + cp.under + cp.push, 1, "cal keeps total"); assert(cp.over < 0.7 && cp.over > 0.5, "cal shrinks toward 50%"); assert(E.applyCal({over: .6, under: .4, push: 0}, null).over === 0.6, "no cal = unchanged");
const bins = E.calBins([0.1, 0.15, 0.9, 0.95, 1], [0, 0, 1, 1, 1], [0, 0.5, 1]); assert(bins[0].n === 2 && bins[1].n === 3 && bins[1].actual === 1, "bins include the top edge");
// ---- hit rates
const hr = E.sideHit([30, 20, 25, 26], 25, "over"); assert(hr.hit === 2 && hr.push === 1 && hr.miss === 1, "over w/ push"); const hu = E.sideHit([30, 20, 25, 26], 25, "under"); assert(hu.hit === 1 && hu.push === 1 && hu.miss === 2, "under w/ push");
// ---- synthetic team: star + two teammates with known with/without effect
let gid = 0; const day = i => new Date(Date.UTC(2026, 10, 1) + i * 864e5).toISOString().slice(0, 10);
const row = (i, pts, min, team = "AAA", id) => [day(i), "OPP" + (i % 3), i % 2, min, pts, 5, 5, 2, 1, 1, 2, id, 2, team, 1, 0.25];
const N = 40, A = [], Bm = [], Cm = []; // A = star, B = key teammate (misses games 20-29 and 5-8), C = second teammate (misses 25-34)
for (let i = N - 1; i >= 0; i--) { const id = "g" + i, bOut = (i >= 20 && i < 30) || (i >= 5 && i < 9), cOut = i >= 25 && i < 35, pts = 20 + (bOut ? 6 : 0) + (cOut ? 3 : 0) + (i % 3);
  A.push(row(i, pts, 34 + (bOut ? 3 : 0), "AAA", id)); if (!bOut) Bm.push(row(i, 15, 30, "AAA", id)); if (!cOut) Cm.push(row(i, 8, 20, "AAA", id)); }
const star = {id: 1, name: "Star", team: "AAA", logs: A}, B1 = {id: 2, name: "Key", team: "AAA", logs: Bm}, C1 = {id: 3, name: "Role", team: "AAA", logs: Cm};
const wa = E.withoutAnalysis(star, B1, "PTS", 22.5, "over", [star, B1, C1]);
assert(wa.all.without.n === 14 && wa.all.with.n === 26, "exact split: B missed 14 of 40 games, got " + wa.all.with.n + "/" + wa.all.without.n);
assert(wa.all.without.pts > wa.all.with.pts + 3, "without-teammate average is higher"); assert(wa.isolated.without.n < wa.all.without.n, "isolation drops games where another rotation player was also out");
assert(wa.isolated.without.n === 9, "isolated: 14 minus the 5 games where C was also out, got " + wa.isolated.without.n); assert(wa.isolated.without.rows.every(l => !(Number(l[11].slice(1)) >= 25 && Number(l[11].slice(1)) < 35)), "no overlap with C's absence in isolated sample");
assert(wa.warnAll === null && wa.all.without.min > wa.all.with.min, "minutes without are higher; no warning at n=14");
const tiny = E.withoutAnalysis({...star, logs: A.slice(0, 12)}, B1, "PTS", 22.5, "over", [star, B1, C1]); assert(tiny.warnAll && /Small|Insufficient/.test(tiny.warnAll), "small samples are flagged");
// ---- multi-teammate: no double counting, capped, conditional
const mt1 = E.multiTeammate(star, [{p: B1, status: "Out"}], "PTS", A), mt2 = E.multiTeammate(star, [{p: B1, status: "Out"}, {p: C1, status: "Out"}], "PTS", A);
assert(mt1.used === 1 && mt1.f > 1 && mt1.f <= 1.2, "single teammate boosts, capped " + mt1.f); assert(mt2.f >= mt1.f * 0.9 && mt2.f <= 1.2, "second teammate adds a bounded, conditional effect " + mt2.f + " vs " + mt1.f);
assert(mt2.mates[1].conditioned === true, "later teammates measured inside games where earlier ones were out");
const none = E.multiTeammate(star, [{p: {id: 9, name: "Nobody", team: "AAA", logs: [row(1, 1, 1, "ZZZ", "zz")]}, status: "Out"}], "PTS", A); assert(none.used === 0 && none.f === 1, "no usable sample = no adjustment");
// a long-term absence already inside the model's recent sample is not applied twice
const longOut = A.map((l, i) => i < 20 ? [...l.slice(0, 4), l[4] + 6, ...l.slice(5)] : l), Bout = Bm.filter(l => l[0] < day(20)); // B has been out for the last 20 games, star is already scoring more
const mtLong = E.multiTeammate({...star, logs: longOut}, [{p: {...B1, logs: Bout}, status: "Out"}], "PTS", longOut); assert(mtLong.mates[0].share > 0.9 && mtLong.f < mt1.f, `already-included absence discounted (share ${mtLong.mates[0].share.toFixed(2)}, f ${mtLong.f.toFixed(3)} < ${mt1.f.toFixed(3)})`);
// ---- minutes
const pm = E.projMinutes([40, 38, 8, 39, 41, 40, 37, 40, 39, 38].map((m, i) => row(i, 10, m, "AAA", "x" + i))); assert(pm.mu > 38 && pm.muAll < pm.mu && pm.shortGames === 1, "short games trimmed for 'typical', kept for model input");
// ---- model v2 sanity
const m2 = E.predictV2(A, "PTS", 22.5, true, [], null); assert(m2 && Math.abs(m2.over + m2.push + m2.under - 1) < 1e-9 && m2.mu > 15 && m2.mu < 35, "v2 returns a probability distribution"); assert(E.predictV2(A.slice(0, 4), "PTS", 20.5, true, [], null) === null, "fewer than 5 games: no estimate");
const hi = E.predictV2(A, "PTS", 22.5, true, [{f: 1.1}], null); assert(hi.over > m2.over, "factors move the estimate");
// ---- lineup logic
const mk = (id, mins, starts, team = "AAA") => ({id, name: "P" + id, team, logs: Array.from({length: 10}, (_, i) => [day(i), "X", 1, mins, 10, 5, 5, 1, 1, 1, 1, "g" + id + i, 2, team, starts == null ? null : (i < 5 ? starts : 0), 0.2])});
const roster = [mk(1, 34, 1), mk(2, 33, 1), mk(3, 32, 1), mk(4, 31, 1), mk(5, 30, 1), mk(6, 28, 0), mk(7, 12, 0)];
let li = E.lineupInfo(roster[5], {healthy: roster}); assert(!li.confirmed && !li.starter && /Projected bench/.test(li.label), "bench player projected from start flags");
li = E.lineupInfo(roster[5], {healthy: roster.filter(p => p.id !== 1)}); assert(li.starter, "injured starter removed from healthy pool: the next man moves into the five");
const nostart = roster.map(p => mk(p.id, p.logs[0][3], null)); li = E.lineupInfo(nostart[0], {healthy: nostart}); assert(li.starter && /minutes/.test(li.basis), "falls back to minutes when starter flags are missing, and says so");
li = E.lineupInfo(roster[6], {lineups: {games: {G1: {teams: {AAA: {ids: [1, 2, 3, 4, 7]}}}}}, gameId: "G1", healthy: roster}); assert(li.confirmed && li.starter && li.label === "Confirmed starter", "confirmed starters beat projections");
assert(E.classify("Out") === "out" && E.classify("Day-To-Day") === "questionable" && E.classify("Doubtful") === "doubtful" && E.classify("Probable") === "probable" && E.classify("") === "unknown", "injury classes");
// ---- picks: no padding, one per player, per-game cap, no unavailable players, no past games
const players = []; const teams = ["AAA", "BBB"];
for (const t of teams) for (let k = 0; k < 8; k++) { const base = 14 + k * 2, logs = Array.from({length: 40}, (_, i) => [day(39 - i), t === "AAA" ? "BBB" : "AAA", i % 2, 30, base + (i % 4) - 1, 5, 4, 1, 1, 1, 2, `${t}${k}-${i}`, 2, t, 1, 0.22]); players.push({id: t.charCodeAt(0) * 100 + k, name: `${t} Player${k}`, team: t, pos: "G", logs}); }
const lines = {}, lineBook = (line, o = -110, u = -110) => ({line, book: "bk", over: o, under: u, game: "x", startsAt: "2026-12-20T03:00:00Z", books: {bk: {line, over: o, under: u}}});
for (const p of players) lines[S.norm(p.name) + "|PTS"] = lineBook(p.logs[0][4] - 3.5); // lines well below each player's level: OVER is the strong side
const env = {players, games: [{id: "G9", date: "2026-12-19", day: 0, status: 1, startUTC: "2026-12-20T03:00:00Z", home: {tri: "AAA"}, away: {tri: "BBB"}}], day: 0, lines, hist: {}, injuries: {ok: true, items: [{id: players[0].id, name: players[0].name, status: "Out", detail: "knee"}, {id: players[1].id, name: players[1].name, status: "Questionable", detail: "ankle"}], updated: "t"},
  teams: {}, lgDef: null, dvp: {}, lineups: {games: {}}, cal: null, season: "2026-27", now: new Date("2026-12-19T15:00:00Z"), scoreDate: "2026-12-19"};
const cands = E.buildCandidates(env); assert(!cands.some(c => c.pid === players[0].id), "OUT player never recommended"); const q = cands.find(c => c.pid === players[1].id && c.side === "over"); assert(q && q.flags.some(f => /Questionable/.test(f)) && q.avail.cls === "questionable", "questionable player flagged");
const cleanScore = cands.filter(c => c.side === "over" && c.pid !== players[1].id).sort((a, b) => b.score - a.score)[0].score; assert(q.score < cleanScore, "uncertain availability lowers the score");
const top = E.rankPicks(cands); assert(top.length > 0 && top.length <= E.CFG.topN, "top list built"); assert(new Set(top.map(t => t.pid)).size === top.length, "one pick per player"); assert(top.every(t => t.reliable && t.side === "over"), "only reliable picks");
assert(top.length <= 2 * E.CFG.maxPerGame, "per-game cap respected: " + top.length); assert(E.rankPicks(cands.map(c => ({...c, reliable: false}))).length === 0, "nothing reliable = nothing shown, never padded");
assert(E.buildCandidates({...env, lines: {}}).length === 0, "no sportsbook lines = no candidates (never invent a line)"); assert(E.buildCandidates({...env, now: new Date("2026-12-20T05:00:00Z")}).length === 0, "started games are excluded");
assert(E.buildCandidates({...env, games: [{...env.games[0], status: 2}]}).length === 0 && E.buildCandidates({...env, games: [{...env.games[0], status: 3}]}).length === 0, "live and final games are excluded");
assert(top[0].shop.length === 1 && top[0].ev != null && top[0].implied != null && top[0].vigRemoved, "price, no-vig implied probability and EV attached"); assert(top[0].reasons.length >= 2, "explanations present");
const noPrice = E.buildCandidates({...env, lines: Object.fromEntries(Object.entries(lines).map(([k, v]) => [k, {...v, over: null, under: null, books: {bk: {line: v.line, over: null, under: null}}}]))}); assert(noPrice.every(c => c.ev === null && c.implied === null && c.edge === null), "missing prices stay missing");
// ---- head-to-head
const h = E.h2hAnalysis(star, "OPP1", [row(-100, 30, 36, "AAA", "old1"), row(-101, 12, 36, "ZZZ", "old2")].map((r, i) => i ? [...r.slice(0, 1), "OPP1", ...r.slice(2)] : [...r.slice(0, 1), "OPP1", ...r.slice(2)]), "PTS", 22.5, "over", {}, "2026-10-01");
assert(h.n === h.total && h.n >= 13 && h.otherTeamGames === 1 && h.latest[0] >= h.rows[h.rows.length - 1][0], "h2h counts, other-team games flagged, newest first");
assert(E.h2hAnalysis(star, "OPP1", [], "PTS", 22.5, "over", {season: "current"}, "2026-10-01").n === E.h2hAnalysis(star, "OPP1", [], "PTS", 22.5, "over", {}, "2026-10-01").n, "season filter");
assert(E.h2hAnalysis(star, "NOPE", [], "PTS", 22.5, "over").n === 0, "no history: empty, not padded");
const hc = E.h2hAnalysis(star, "OPP1", [], "PTS", 22.5, "over", {comparable: true}); assert(hc.n <= E.h2hAnalysis(star, "OPP1", [], "PTS", 22.5, "over").n, "comparable-minutes filter only removes games");
// ---- grading
const gp = {id: 1, logs: [["2026-12-18", "X", 1, 30, 27, 5, 5, 1, 1, 1, 1, "g", 2]]};
assert(E.gradeLog({pid: 1, date: "2026-12-18", prop: "PTS", line: 25.5, side: "over"}, [gp]).result === "WIN" && E.gradeLog({pid: 1, date: "2026-12-18", prop: "PTS", line: 25.5, side: "under"}, [gp]).result === "LOSS" && E.gradeLog({pid: 1, date: "2026-12-18", prop: "PTS", line: 27, side: "over"}, [gp]).result === "PUSH", "grading");
assert(E.gradeLog({pid: 1, date: "2026-12-17", prop: "PTS", line: 25.5, side: "over"}, [gp]) === null, "no box score = not graded"); near(E.unitProfit("WIN", -110), 0.909090909, "profit"); assert(E.unitProfit("LOSS", -110) === -1 && E.unitProfit("PUSH", -110) === 0, "profit");
// ---- backtest harness leakage test: changing a game's own result (or anything after it) must not change that game's prediction; the NEXT game must see it
const hp = {id: 5, name: "H", team: "AAA", logs: Array.from({length: 60}, (_, i) => [day(59 - i), "X", i % 2, 30, 20 + (i % 5), 5, 5, 2, 1, 1, 2, "h" + i, 2, "AAA", 1, 0.2])};
const base = B.run([hp]).R.filter(r => r.prop === "PTS"), mod = JSON.parse(JSON.stringify(hp)); mod.logs[5][4] = 99; const alt = B.run([mod]).R.filter(r => r.prop === "PTS");
assert(base[5].p2 === alt[5].p2 && base[5].p1 === alt[5].p1 && base[5].mu2 === alt[5].mu2, "prediction for game i ignores game i's own result (no leakage)");
for (let i = 0; i < 5; i++) assert(base[i].mu2 !== alt[i].mu2, "later games DO see the earlier change (history is used), game " + i);
assert(base.every(r => r.d), "records are dated"); const ordered = base.map(r => r.d); assert(JSON.stringify(ordered) === JSON.stringify([...ordered].sort().reverse()), "walk-forward order");
console.log("ENGINE TESTS PASSED");
