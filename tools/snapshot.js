// Prediction history. Run after each sync (GitHub Actions). (1) Grades earlier tracked picks from final box scores.
// (2) Records the current Top picks BEFORE their games start, with the sportsbook line and price on file at that moment, never rewritten afterwards.
// These are TRACKED picks (real lines, flat 1 unit), not bets anyone actually placed. Without lines.json nothing is recorded.
const fs = require("fs"), path = require("path"), E = require("../engine.js"), root = path.join(__dirname, ".."), f = n => path.join(root, "data", n);
const read = (n, d) => { try { return JSON.parse(fs.readFileSync(f(n), "utf8")); } catch (e) { return d; } };
const KEEP_DAYS = 120;
function main(now = new Date()) {
  const D = read("players.json", null), G = read("games.json", {games: []}), X = read("context.json", {}), LN = read("lines.json", null), LH = read("lines_history.json", {history: {}}),
    LU = read("lineups.json", {games: {}}), CAL = read("calibration.json", null), H = read("history.json", {picks: []});
  if (!D) { console.log("no players.json; skipping"); return; }
  const today = G.scoreDate || now.toISOString().slice(0, 10); let graded = 0, added = 0, voided = 0;
  for (const e of H.picks) {
    if (e.status !== "pending") continue;
    const r = E.gradeLog(e, D.players);
    if (r) { Object.assign(e, r, {status: "graded", profit: e.price != null ? E.unitProfit(r.result, e.price) : null}); graded++; }
    else if (e.date < new Date(+now - 4 * 864e5).toISOString().slice(0, 10)) { e.status = "void"; e.result = "VOID"; voided++; } // no box score for that player/date after 4 days (did not play)
  }
  const fresh = LN && LN.updated && (+now - Date.parse(LN.updated)) < E.CFG.staleLinesMin * 60000;
  if (fresh) {
    for (const day of [0, 1]) {
      const cands = E.buildCandidates({players: D.players, games: G.games, day, lines: LN.lines, hist: LH.history, injuries: X.injuries, teams: X.teams, lgPace: X.lgPace, lgDef: X.lgDef, dvp: X.dvp, lineups: LU, cal: CAL, season: D.season, now, scoreDate: today, linesUpdated: LN.updated});
      for (const p of E.rankPicks(cands)) {
        if (H.picks.some(e => e.id === p.id)) continue;
        if (p.startUTC && Date.parse(p.startUTC) <= +now) continue;
        H.picks.push({id: p.id, pid: p.pid, name: p.name, team: p.team, opp: p.opp, home: p.home, date: p.date, gameId: p.gameId, prop: p.prop, side: p.side, line: p.line, book: p.book, price: p.price, otherPrice: p.otherPrice,
          implied: p.implied, vigRemoved: p.vigRemoved, pModel: p.pCal, pRaw: p.pModel, score: Math.round(p.score * 10) / 10, analyst: Math.round(p.analystScore * 10) / 10, grade: p.grade, supports: E.analysis(p).supports, against: E.analysis(p).against, rank: p.rank, expMin: Math.round(p.expMin * 10) / 10, lineup: p.lineup.label, hist10: p.hist.l10.pct,
          recordedAt: now.toISOString(), lineUpdated: LN.updated, status: "pending"}); added++;
      }
    }
  } else console.log("lines.json missing or older than", E.CFG.staleLinesMin / 60, "h: nothing recorded");
  const cutoff = new Date(+now - KEEP_DAYS * 864e5).toISOString().slice(0, 10); H.picks = H.picks.filter(e => e.date >= cutoff);
  fs.writeFileSync(f("history.json"), JSON.stringify({updated: now.toISOString(), note: "Tracked picks: recorded before game start with the line/price on file. Flat 1 unit. Not actual wagers.", picks: H.picks}));
  console.log(`history: +${added} recorded, ${graded} graded, ${voided} void, ${H.picks.length} total`);
}
if (require.main === module) main();
module.exports = {main};
