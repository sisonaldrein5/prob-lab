// UI for the Top-10 picks, WITHOUT TEAMMATE / HEAD-TO-HEAD analysis, compare, watchlist, evaluation and history.
// Uses globals from index.html ($, D, G, X, LN, fav, pct, f1, sel, st, renderList, renderDetail, todayOpp, outMates) and E from engine.js.
// Every number shown comes from the synced data files; when something is missing the UI says so instead of guessing.
const A = {tab: "picks", day: 0, dayUser: false, loaded: false, sig: "", x: {lineups: {games: {}}, lineHist: {history: {}}, cal: null, bt: null, hist: null, h2h: undefined},
  minOdds: (() => { try { const v = parseFloat(localStorage.getItem('minOdds')); return v >= 1 ? v : 1.7; } catch (e) { return 1.7; } })(), cands: [], picks: [], f: {prop: "", side: "", game: "", prob: 0, lineup: "", oddsOnly: false, q: ""}, open: new Set(), m: null, cmp: {a: "", b: "", prop: "PTS", la: "", lb: ""}, hf: {status: "", prop: "", day: "", show: ""}, bets: (() => { try { return new Set(JSON.parse(localStorage.getItem("myBets") || "[]")); } catch (e) { return new Set(); } })(), stake: (() => { try { const v = parseFloat(localStorage.getItem("myStake")); return v > 0 ? v : 1; } catch (e) { return 1; } })()};
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
const jget = async u => { try { const r = await fetch(u + "?" + Date.now()); return r.ok ? await r.json() : null; } catch (e) { return null; } };
const fdt = iso => iso ? new Date(iso).toLocaleString([], {month: "short", day: "numeric", hour: "numeric", minute: "2-digit"}) : "—";
const ftm = iso => new Date(iso).toLocaleTimeString([], {hour: "numeric", minute: "2-digit"});
const ageMin = iso => iso ? (Date.now() - Date.parse(iso)) / 60000 : null;
const ago = iso => { const m = ageMin(iso); return m == null ? "never" : m < 90 ? Math.round(m) + " min ago" : m < 2880 ? (m / 60).toFixed(1) + " h ago" : Math.round(m / 1440) + " d ago"; };
const sgn = (x, d = 1) => x == null ? "—" : (x >= 0 ? "+" : "") + x.toFixed(d);
const rt = r => r && r.n ? `${r.hit}/${r.n} (${pct(r.pct)})` : "—";
const FP = k => PROPS[k].label, headshot = id => `https://a.espncdn.com/i/headshots/nba/players/full/${id}.png`;
const playerById = id => D.players.find(p => p.id === id);
const saveFav = () => { try { localStorage.setItem("fav", JSON.stringify([...fav])); } catch (e) {} };

// ---------- data / compute ----------
async function onData() {
  const first = !A.loaded; A.loaded = true;
  const [lu, lh, hi, cal, bt, ls] = await Promise.all([jget("data/lineups.json"), jget("data/lines_history.json"), jget("data/history.json"), first ? jget("data/calibration.json") : null, first ? jget("data/backtest.json") : null, jget("data/lines_status.json")]);
  A.x.ls = ls;
  A.x.lineups = lu || {games: {}}; A.x.lineHist = lh || {history: {}}; A.x.hist = hi || A.x.hist; if (first) { A.x.cal = cal; A.x.bt = bt; }
  const sig = [D.updated, G.updated, X.updated, LN.updated, A.x.lineups.updated, A.x.lineHist.updated, A.x.ls && A.x.ls.updated, A.day, A.x.hist && A.x.hist.updated].join("|");
  if (sig !== A.sig) { A.sig = sig; compute(); renderPicks(); renderAnalyst(); renderWatch(); renderHistory(); if (A.tab === "compare") renderCompare(); }
  else $("fresh") && refreshFresh();
  if (first) { renderEval(); renderCompare(); }
}
function compute() {
  const pre = (G.games || []).filter(g => g.status === 1);
  if (!A.dayUser) A.day = pre.some(g => (g.day ?? 0) === 0) ? 0 : pre.some(g => g.day === 1) ? 1 : 0;
  A.cands = LN.updated && D.players.length ? E.buildCandidates({players: D.players, games: G.games || [], day: A.day, lines: LN.lines, hist: A.x.lineHist.history, injuries: X.injuries, teams: X.teams, lgDef: X.lgDef, dvp: X.dvp,
    lineups: A.x.lineups, cal: A.x.cal, season: D.season, now: new Date(), scoreDate: G.scoreDate || X.scoreDate, linesUpdated: LN.updated}) : [];
  A.picks = E.rankPicks(A.cands, E.CFG.topN, E.CFG.maxPerGame, A.minOdds);
  A.report = D.players.length ? E.analystReport({players: D.players, games: G.games || [], day: A.day, injuries: X.injuries, teams: X.teams, lgPace: X.lgPace, lgDef: X.lgDef, dvp: X.dvp}) : null;
}
function freshHTML() {
  const lu = A.x.lineups, slate = (G.games || []).filter(g => g.status === 1 && (g.day ?? 0) === A.day), conf = slate.filter(g => lu.games && lu.games[g.id]).length;
  const item = (l, iso, warnMin) => `<span>${l}: <b class="${iso && warnMin && ageMin(iso) > warnMin ? "stale" : ""}">${iso ? ago(iso) : "unavailable"}</b></span>`;
  return item("Player stats", D.updated, 90) + item("Injuries", X.injuries && X.injuries.ok ? X.injuries.updated : null, 90) + item("Sportsbook lines", LN.updated, 12 * 60) +
    `<span>Lineups: <b>${conf}/${slate.length} games confirmed</b>${lu.updated ? " · checked " + ago(lu.updated) : ""}</span>` + item("Schedule", G.updated, 30) +
    `<span>Line fetch: <b class="${A.x.ls && A.x.ls.ok === false ? "stale" : ""}" title="${esc(A.x.ls ? A.x.ls.message : "")}">${A.x.ls && A.x.ls.updated ? (A.x.ls.ok ? "ok " : "FAILED ") + ago(A.x.ls.updated) : "never run"}</b></span>` + `<span>Calibration: <b>${A.x.cal ? "fitted " + new Date(A.x.cal.generated).toLocaleDateString() : "none"}</b></span>`;
}
function refreshFresh() { const e = $("fresh"); if (e) e.innerHTML = freshHTML(); }

// ---------- tabs ----------
document.getElementById("tabs").onclick = e => { const b = e.target.closest("button[data-tab]"); if (b) setTab(b.dataset.tab); };
function setTab(t) {
  A.tab = t; document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("on", b.dataset.tab === t));
  document.querySelectorAll(".view").forEach(v => v.classList.toggle("on", v.id === "v-" + t)); window.scrollTo(0, 0);
  if (t === "analyst") renderAnalyst(); if (t === "compare") renderCompare(); if (t === "watch") renderWatch(); if (t === "eval") renderEval(); if (t === "history") renderHistory();
}

// ---------- Top 10 ----------
const chipH = (l, r) => `<span class="chip ${r.n ? (r.pct >= 0.7 ? "g" : r.pct < 0.5 ? "r" : "") : ""}"><small>${l}</small> <b>${r.hit}/${r.n}</b> ${r.n ? pct(r.pct) : "—"}</span>`;
function movement(p) {
  if (!p.move) return ""; const o = p.move.open, c = p.move.cur; if (o[1] === c[1] && o[2] === c[2]) return `<span class="chip"><small>Line unchanged since</small> ${fdt(o[0])}</span>`;
  return `<span class="chip y"><small>Line moved</small> ${o[1]} (${E.fmtOdds(o[2])}) → <b>${c[1]} (${E.fmtOdds(c[2])})</b> <small>since ${fdt(o[0])}</small></span>`;
}
const FL = {history: "History", minutes: "Minutes", matchup: "Matchup", pace: "Pace", h2h: "H2H", avail: "Avail.", value: "Value"};
function scoreChips(an) { return an.factors.map(f => `<span class="chip ${f.st === "for" ? "g" : f.st === "against" ? "r" : ""}" title="${esc(f.short)}"><small>${FL[f.key]}</small> ${f.st === "for" ? "▲" : f.st === "against" ? "▼" : "●"}</span>`).join(""); }
function whyBlock(c) {
  const a = E.analysis(c), rd = {for: "▲ Supports", against: "▼ Against", neutral: "● Neutral"};
  return `<h4>Analyst breakdown — ${a.strength}</h4><div class="note"><b>${esc(a.headline)}</b> ▲ supports this pick, ▼ works against it, ● neutral or not enough data.</div><div class="tbl"><table><tr><th>Factor</th><th>Read</th><th>Evidence</th></tr>${a.factors.map(f => `<tr><td style="white-space:nowrap"><b>${f.label}</b></td><td class="${f.st === "for" ? "HIT" : f.st === "against" ? "MISS" : "PUSH"}" style="white-space:nowrap">${rd[f.st]}</td><td style="white-space:normal;min-width:260px">${esc(f.text)}</td></tr>`).join("")}</table></div>`;
}
function card(p) {
  const an = E.analysis(p), open = A.open.has(p.id), when = (p.date === (G.scoreDate || p.date) ? "Today" : "Tomorrow") + " " + ftm(p.startUTC), isFav = fav.has(p.pid);
  const lu = p.lineup, av = p.avail, price = p.price != null ? `${esc(p.book)} <b>${E.fmtOdds(p.price)}</b> <small>(${E.dec(p.price).toFixed(2)})</small>` : `${esc(p.book)} <b>no price</b>`;
  const lineAge = ageMin(LN.updated);
  return `<article class="pick" data-id="${esc(p.id)}"><div class="rk">${p.rank ?? ""}</div>
  <div><div class="who"><img alt="" loading="lazy" src="${headshot(p.pid)}" onerror="this.style.visibility='hidden'"><div><h3 class="pn">${esc(p.name)}</h3><div class="sub">${p.team} ${p.home ? "vs" : "@"} ${p.opp} · ${when}${p.pos ? " · " + p.pos : ""}</div></div></div>
  <div class="sel"><span class="side ${p.side}">${p.side.toUpperCase()}</span><span class="ln">${p.line}</span><span class="pp">${FP(p.prop)} (${p.prop})</span></div></div>
  <div class="mp"><div class="big">${pct(p.pCal)}</div><small>Model probability</small><small style="color:var(--mut)">${p.conf} conf · ${p.n} games</small></div>
  <div class="span2 hh"><small>Historical hit rate for ${p.side.toUpperCase()} ${p.line} (what already happened, not a forecast)</small>${chipH("L5", p.hist.l5)}${chipH("L10", p.hist.l10)}${chipH("L20", p.hist.l20)}</div>
  <div class="span2 hh"><span class="chip"><small>Exp. minutes</small> <b>${p.expMin.toFixed(0)}</b></span><span class="chip ${lu.confirmed ? "g" : "y"}" title="${esc(lu.basis)}">${esc(lu.label)}</span>
   <span class="chip ${av.cls === "questionable" ? "y" : av.cls === "probable" ? "" : "c"}">${esc(av.status)}</span>
   <span class="chip">${price}${p.implied != null ? ` · book ${pct(p.implied)}${p.vigRemoved ? " no-vig" : " (with margin)"}` : ""}</span>
   ${p.edge != null ? `<span class="chip ${p.edge > 0.03 ? "g" : p.edge < 0 ? "r" : ""}"><small>Edge</small> <b>${sgn(p.edge * 100)} pts</b></span>` : ""}${p.ev != null ? `<span class="chip ${p.ev > 0 ? "g" : "r"}"><small>EV/unit</small> <b>${sgn(p.ev * 100)}%</b></span>` : ""}${movement(p)}${lineAge > 360 ? `<span class="chip r">Line ${ago(LN.updated)}</span>` : ""}</div>
  <div class="span2 hh"><small>Analyst scorecard (▲ supports · ▼ against · ● neutral)</small>${scoreChips(an)}<span class="chip ${an.strength === "Strong" || an.strength === "Solid" ? "g" : an.strength === "Weak" ? "r" : "y"}"><b>${an.strength}</b></span></div><div class="span2 why">${esc(an.paragraph)}</div>
  <div class="span2 acts"><button class="btn pri" data-a="wo" data-id="${esc(p.id)}">WITHOUT TEAMMATE</button><button class="btn pri" data-a="h2h" data-id="${esc(p.id)}">HEAD-TO-HEAD</button>
   <button class="btn sec" data-a="det" data-id="${esc(p.id)}">${open ? "Hide analysis" : "WHY THIS PICK"}</button><button class="btn ghost" data-a="exp" data-id="${esc(p.id)}">Explorer</button><button class="btn ghost" data-a="fav" data-id="${esc(p.id)}">${isFav ? "★ Saved" : "☆ Watch"}</button></div>
  <div class="span2 det ${open ? "on" : ""}">${open ? details(p) : ""}</div></article>`;
}
function details(p) {
  const hv = p.hist, why = whyBlock(p), mut = c => `<span class="mut">${c}</span>`, row = (a, b, c) => `<tr><td>${a}</td><td class="n">${b}</td><td>${c}</td></tr>`;
  return why + `<h4>More history (not a forecast)</h4><div class="hh">${chipH("L40", hv.l40)}${chipH("Season", hv.season)}<span class="chip"><small>Avg L20</small> <b>${f1(p.avg20)}</b></span><span class="chip"><small>Std dev</small> <b>${f1(p.sd20)}</b></span><span class="chip ${p.cv < 0.3 ? "g" : p.cv > 0.5 ? "r" : ""}"><small>Consistency</small> ${p.cv < 0.3 ? "high" : p.cv > 0.5 ? "low" : "medium"}</span>${p.h2h.n ? `<span class="chip"><small>vs ${p.opp} (stored)</small> ${rt(p.h2h)}</span>` : ""}</div>
  <h4>Model (estimate)</h4><div>Expects <b>${f1(p.mu)}</b> ±${f1(p.sd)} ${FP(p.prop).toLowerCase()} · raw ${pct(p.pModel)} → calibrated <b>${pct(p.pCal)}</b>${p.push > 0.005 ? ` · push ${pct(p.push)}` : ""} · minutes ${f1(p.expMin)} (volatility ±${f1(p.mSd)}). Lineup basis: ${esc(p.lineup.basis)}.${p.usg != null ? ` Usage ${pct(p.usg)}.` : ""}</div>
  <h4>Adjustments applied once each</h4>${p.factors.length ? `<div class="tbl"><table>${p.factors.map(f => `<tr><td>${esc(f.name)}</td><td class="n ${f.f > 1.001 ? "HIT" : f.f < 0.999 ? "MISS" : ""}">${sgn((f.f - 1) * 100)}%</td><td>${esc(f.note)}</td></tr>`).join("")}</table></div>` : mut("None available.")}
  <h4>Teammates out or doubtful on ${p.team}</h4>${p.outs.length ? `<div class="tbl"><table><tr><th>Player</th><th>Status</th><th class="n">${p.prop} without</th><th class="n">with</th><th class="n">Games w/o</th></tr>${p.outs.map(o => { const m = p.mates.find(x => x.id === o.id); return `<tr><td>${esc(o.name)}</td><td>${esc(o.status)}</td><td class="n">${m && m.mWithout != null ? f1(m.mWithout) : "—"}</td><td class="n">${m && m.mWith != null ? f1(m.mWith) : "—"}</td><td class="n">${m ? m.nWithout : "—"}${m && !m.ok ? " ⚠" : ""}</td></tr>`; }).join("")}</table></div>` + mut("Only the 4 highest-minute absentees are modelled, each measured inside games where the earlier ones were also out. ⚠ = fewer than 3 games with or without him, so no adjustment.") : mut(X.injuries && X.injuries.ok ? "None listed." : "Injury data unavailable.")}
  <h4>Line shopping (model scored at each book)</h4>${p.shop.length ? `<div class="tbl"><table><tr><th>Book</th><th class="n">Line</th><th class="n">${p.side} price</th><th class="n">Model</th><th class="n">EV/unit</th></tr>${p.shop.map((s, i) => `<tr><td>${esc(s.book)}${i === 0 && s.ev != null ? " ★" : ""}</td><td class="n">${s.line}</td><td class="n">${E.fmtOdds(s.price)}</td><td class="n">${pct(s.pWin)}</td><td class="n ${s.ev > 0 ? "HIT" : s.ev < 0 ? "MISS" : ""}">${s.ev == null ? "—" : sgn(s.ev * 100) + "%"}</td></tr>`).join("")}</table></div>` : mut("One book only.")}
  ${p.flags.length ? `<h4>Cautions</h4><ul style="margin:0;padding-left:18px">${p.flags.map(f => `<li>${esc(f)}</li>`).join("")}</ul>` : ""}`;
}
function filtered() {
  const f = A.f, q = f.q.toLowerCase();
  return A.cands.filter(c => (!f.prop || c.prop === f.prop) && (!f.side || c.side === f.side) && (!f.game || c.gameId === f.game) && c.pCal >= f.prob / 100 && (!f.lineup || (f.lineup === "confirmed") === c.lineup.confirmed) && (!f.oddsOnly || c.price != null) && E.oddsOk(c, A.minOdds) && (!q || c.name.toLowerCase().includes(q)));
}
function edgeTable() {
  const L = filtered().filter(c => c.reliable || A.f.showAll).sort((a, b) => (b.edge ?? -9) - (a.edge ?? -9) || b.pCal - a.pCal).slice(0, 60), sl = (G.games || []).filter(g => g.status === 1 && (g.day ?? 0) === A.day);
  const opt = (v, t, cur) => `<option value="${v}" ${String(cur) === String(v) ? "selected" : ""}>${t}</option>`;
  return `<div class="card"><h2>Daily recommendations &amp; best statistical edges</h2><div class="note">Every prop with a real sportsbook line, both sides. Sorted by edge (model minus book no-vig probability) when prices exist, otherwise by model probability. Only reliable rows by default (≥${E.CFG.minLogs} games, ≥${E.CFG.minExpMin} projected minutes, model ≥${E.CFG.minProb * 100}%, history ≥${E.CFG.minHist * 100}%).</div>
  <div class="filters"><label>Search<input id="fq" value="${esc(A.f.q)}" placeholder="player" style="width:130px"></label><label>Prop<select id="fprop">${opt("", "All", A.f.prop)}${Object.keys(PROPS).map(k => opt(k, k, A.f.prop)).join("")}</select></label>
  <label>Side<select id="fside">${opt("", "Both", A.f.side)}${opt("over", "Over", A.f.side)}${opt("under", "Under", A.f.side)}</select></label><label>Game<select id="fgame">${opt("", "All", A.f.game)}${sl.map(g => opt(g.id, `${g.away.tri} @ ${g.home.tri}`, A.f.game)).join("")}</select></label>
  <label>Min model %<input id="fprob" type="number" min="0" max="95" step="5" value="${A.f.prob}" style="width:70px"></label><label>Lineup<select id="flu">${opt("", "Any", A.f.lineup)}${opt("confirmed", "Confirmed", A.f.lineup)}${opt("projected", "Projected", A.f.lineup)}</select></label>
  <label><span><input id="fodds" type="checkbox" ${A.f.oddsOnly ? "checked" : ""}> priced only</span></label><label><span><input id="fall" type="checkbox" ${A.f.showAll ? "checked" : ""}> include unreliable</span></label></div>
  ${L.length ? `<div class="tbl"><table><tr><th>Player</th><th>Pick</th><th class="n">Model</th><th class="n">L10</th><th class="n">Book</th><th class="n">Edge</th><th class="n">EV</th><th class="n">Min</th><th>Lineup</th><th></th></tr>${L.map(c => `<tr><td>${esc(c.name)} <small class="mut">${c.team}</small></td><td><span class="${c.side === "over" ? "HIT" : ""}" style="${c.side === "under" ? "color:var(--under);font-weight:600" : ""}">${c.side.toUpperCase()}</span> ${c.line} ${c.prop}</td><td class="n">${pct(c.pCal)}</td><td class="n">${c.hist.l10.hit}/${c.hist.l10.n}</td><td class="n">${c.price != null ? E.fmtOdds(c.price) + " <small class=\"mut\">(" + E.dec(c.price).toFixed(2) + ")</small>" : "—"}</td><td class="n ${c.edge > 0.03 ? "HIT" : c.edge < 0 ? "MISS" : ""}">${c.edge == null ? "—" : sgn(c.edge * 100)}</td><td class="n">${c.ev == null ? "—" : sgn(c.ev * 100) + "%"}</td><td class="n">${c.expMin.toFixed(0)}</td><td>${c.lineup.confirmed ? "Conf." : "Proj."} ${c.lineup.starter ? "S" : "B"}</td>
   <td style="white-space:nowrap"><button class="btn pri" data-a="det" data-id="${esc(c.id)}">${A.open.has(c.id) ? "Hide" : "WHY"}</button> <button class="btn sec" data-a="wo" data-id="${esc(c.id)}">W/O TM</button> <button class="btn sec" data-a="h2h" data-id="${esc(c.id)}">H2H</button></td></tr>${A.open.has(c.id) ? `<tr><td colspan="10" style="white-space:normal;background:#0f1211"><div class="det on">${E.analysis(c) && details(c)}</div><div class="why" style="margin-top:8px">${esc(E.analysis(c).paragraph)}</div></td></tr>` : ""}`).join("")}</table></div>` : '<span class="mut">No rows match.</span>'}</div>`;
}
function lineStatusHTML() {
  const s = A.x.ls; if (!s || !s.updated) return `<div class="note"><b>Last line fetch:</b> the “fetch-prop-lines” workflow has not run yet.</div>`;
  return `<div class="note"><b>Last line fetch (${ago(s.updated)}):</b> ${s.ok ? "succeeded" : "<span class='MISS'>no lines saved</span>"}. ${esc(s.message)}${s.events != null ? ` · games returned: ${s.events}, already started: ${s.startedSkipped}, markets parsed: ${s.markets}${s.byStat && Object.keys(s.byStat).length ? " (" + Object.entries(s.byStat).map(([k, v]) => k + " " + v).join(", ") + ")" : ""}` : ""}${s.unmappedStatIds && s.unmappedStatIds.length ? ` · unrecognised stat ids: ${esc(s.unmappedStatIds.join(", "))}` : ""}</div>`;
}
function renderPicks() {
  const root = $("picksRoot"), slate = (G.games || []).filter(g => g.status === 1 && (g.day ?? 0) === A.day), anyDay = d => (G.games || []).some(g => g.status === 1 && (g.day ?? 0) === d);
  const seg = `<span class="seg"><button data-day="0" class="${A.day === 0 ? "on" : ""}">Today ${anyDay(0) ? "" : "(none left)"}</button><button data-day="1" class="${A.day === 1 ? "on" : ""}">Tomorrow</button></span>`;
  let body;
  if (!D.players.length) body = `<div class="empty"><h3>No data yet</h3>Run <code>python sync.py</code> (or the “sync-nba-data” workflow) first.</div>`;
  else if (!slate.length) body = `<div class="empty"><h3>No upcoming games on this day</h3>Games that have started or finished are excluded because their lines are closed.</div>`;
  else if (!LN.updated) body = `<div class="empty"><h3>No sportsbook lines on file</h3>The Top 10 only ranks props that have a <b>real sportsbook line</b>; it never makes lines up. Add the <code>SGO_API_KEY</code> repository secret and run the “fetch-prop-lines” workflow (see README).${lineStatusHTML()} Meanwhile, the <b>Analyst Desk</b> tab already works without lines: pace, defence, injuries and who benefits from each absence.</div>`;
  else if (!A.picks.length && A.cands.some(c => c.reliable) && A.minOdds > 1) body = `<div class="empty"><h3>No picks at odds of ${A.minOdds.toFixed(2)} or higher</h3>${A.cands.filter(c => c.reliable).length} reliable pick${A.cands.filter(c => c.reliable).length === 1 ? "" : "s"} cleared the statistical checks, but none ${A.cands.some(c => c.reliable && c.price != null) ? "pay" : "has a price that pays"} at least ${A.minOdds.toFixed(2)} (decimal) on the side recommended. Lower the minimum below, or check again when lines move. The list is never padded.</div>`;
  else if (!A.picks.length) body = `<div class="empty"><h3>No reliable picks right now</h3>${A.cands.length ? `${A.cands.length} line/side combinations were checked, but none cleared the reliability bar` : "No lines matched today's players"} (≥${E.CFG.minLogs} games, ≥${E.CFG.minExpMin} projected minutes, model probability ≥${E.CFG.minProb * 100}% and a supportive hit-rate history, player not out/doubtful). The list is never padded to 10.<br>Lines cover: ${[...new Set(Object.keys(LN.lines).map(k => k.split("|")[1]))].join(", ") || "nothing"}.</div>`;
  else body = `<div class="picks">${A.picks.map(card).join("")}</div>${A.picks.length < 10 ? `<div class="note">Only ${A.picks.length} reliable opportunit${A.picks.length === 1 ? "y" : "ies"} found; the list is not padded to 10.</div>` : ""}`;
  root.innerHTML = `<div class="hero"><h2>TOP 10 <span>BEST PICKS</span> ${A.day ? "TOMORROW" : "TODAY"}</h2>${seg}</div><div class="fresh" id="fresh">${freshHTML()}</div><div class="filters" style="margin-top:0"><label>Minimum odds (decimal)<input id="minodds" type="number" min="1" max="5" step="0.05" value="${A.minOdds.toFixed(2)}" style="width:90px"></label><span class="note" style="align-self:center">${A.minOdds > 1 ? `Only picks paying ${A.minOdds.toFixed(2)}x or more (about ${E.fmtOdds(Math.round(A.minOdds >= 2 ? (A.minOdds - 1) * 100 : -100 / (A.minOdds - 1)))} American) on the recommended side. Picks without a price are hidden. Set 1.00 to show all.` : "No odds minimum: picks without a price are shown too."}</span></div>
  <div class="legend"><b>How to read this:</b> “Historical hit rate” counts how often the player already cleared this exact line. “Model probability” is a separate calibrated estimate for tonight that also uses minutes, lineup, injuries, matchup and pace. Lineups marked <b>Projected</b> are not confirmed; confirm injuries and starters before acting. Games are dated in US Eastern time. Statistical analysis, not betting advice.</div>${body}${LN.updated ? edgeTable() : ""}`;
  wirePicks();
}
function wirePicks() {
  const r = $("picksRoot");
  r.querySelectorAll("[data-day]").forEach(b => b.onclick = () => { A.day = +b.dataset.day; A.dayUser = true; A.sig = ""; compute(); renderPicks(); });
  r.querySelectorAll("[data-a]").forEach(b => b.onclick = () => act(b.dataset.a, b.dataset.id));
  const bind = (id, k, num) => { const e = $(id); if (!e) return; e.onchange = () => { A.f[k] = e.type === "checkbox" ? e.checked : num ? +e.value : e.value; renderPicks(); }; };
  bind("fprop", "prop"); bind("fside", "side"); bind("fgame", "game"); bind("fprob", "prob", true); bind("flu", "lineup"); bind("fodds", "oddsOnly"); bind("fall", "showAll");
  const mo = $("minodds"); if (mo) mo.onchange = () => { const v = parseFloat(mo.value); A.minOdds = v >= 1 ? v : 1; try { localStorage.setItem("minOdds", A.minOdds); } catch (e) {} A.picks = E.rankPicks(A.cands, E.CFG.topN, E.CFG.maxPerGame, A.minOdds); renderPicks(); };
  const q = $("fq"); if (q) q.oninput = () => { A.f.q = q.value; clearTimeout(window._fq); window._fq = setTimeout(() => { renderPicks(); const n = $("fq"); n.focus(); n.setSelectionRange(99, 99); }, 250); };
}
const candById = id => A.cands.find(c => c.id === id) || A.picks.find(c => c.id === id);
function act(a, id) {
  const c = candById(id); if (!c) return;
  if (a === "det") { A.open.has(id) ? A.open.delete(id) : A.open.add(id); renderPicks(); }
  else if (a === "wo") openWithout(c); else if (a === "h2h") openH2H(c);
  else if (a === "fav") { fav.has(c.pid) ? fav.delete(c.pid) : fav.add(c.pid); saveFav(); renderPicks(); renderList(); renderWatch(); }
  else if (a === "exp") { sel = playerById(c.pid); st.prop = c.prop; st.line = c.line; st.opp = c.opp; st.mate = null; setTab("explorer"); renderList(); renderDetail(); }
}

// ---------- modals ----------
function modal(html) { $("modalBox").innerHTML = html; $("modal").classList.add("on"); document.body.style.overflow = "hidden"; $("modalBox").querySelectorAll("[data-close]").forEach(b => b.onclick = closeModal); }
function closeModal() { $("modal").classList.remove("on"); document.body.style.overflow = ""; A.m = null; }
$("modal").onclick = e => { if (e.target.id === "modal") closeModal(); }; document.addEventListener("keydown", e => { if (e.key === "Escape" && $("modal").classList.contains("on")) closeModal(); });
const mHead = (c, title) => `<div class="mh"><div><h3>${title}</h3><div class="sub">${esc(c.name)} · <b class="${c.side === "over" ? "HIT" : ""}" style="${c.side === "under" ? "color:var(--under)" : ""}">${c.side.toUpperCase()}</b> ${FP(c.prop)} · ${c.team} ${c.home ? "vs" : "@"} ${c.opp}</div></div><button class="x" data-close aria-label="Close">✕</button></div>`;
const cmpTable = (cols, rows) => `<div class="tbl"><table class="cmp"><tr><th></th>${cols.map((c, i) => `<th class="n ${i === 0 ? "hl" : ""}">${c}</th>`).join("")}</tr>${rows.map(r => `<tr><td>${r[0]}</td>${r.slice(1).map((v, i) => `<td class="n ${i === 0 ? "hl" : ""}">${v}</td>`).join("")}</tr>`).join("")}</table></div>`;
const sample = n => n === 0 ? `<span class="MISS">no games</span>` : n < 5 ? `<span class="MISS">${n} (insufficient)</span>` : n < 10 ? `<span style="color:#ffd24d">${n} (small)</span>` : String(n);
function logRows(rows, prop, line, side, extra) {
  const P = PROPS[prop], f = P.f;
  return `<div class="tbl"><table><tr><th>Date</th><th>Opp</th><th>H/A</th><th class="n">Min</th><th class="n">PTS</th><th class="n">REB</th><th class="n">AST</th><th class="n">${prop}</th><th>Result</th>${extra ? `<th>${extra.h}</th>` : ""}</tr>${rows.map(r => { const l = r.l || r, v = f(l), res = E.sideHit([v], line, side), rr = res.push ? "PUSH" : res.hit ? "HIT" : "MISS"; return `<tr><td>${l[0]}</td><td>${l[1]}</td><td>${l[2] ? "H" : "A"}</td><td class="n">${l[3]}</td><td class="n">${l[4]}</td><td class="n">${l[5]}</td><td class="n">${l[6]}</td><td class="n"><b>${v}</b></td><td class="${rr}">${rr}</td>${extra ? `<td class="mut">${extra.f(r)}</td>` : ""}</tr>`; }).join("")}</table></div>`;
}
// WITHOUT TEAMMATE
function openWithout(c) {
  const p = playerById(c.pid); if (!p) return;
  const mates = D.players.filter(q => q.team === p.team && q.id !== p.id && E.avgMin(q, 20) >= 8).sort((a, b) => E.avgMin(b, 10) - E.avgMin(a, 10));
  const outIds = new Set(c.outs.map(o => o.id)), ordered = [...mates.filter(q => outIds.has(q.id)), ...mates.filter(q => !outIds.has(q.id))];
  A.m = {kind: "wo", c, p, mates: ordered, outIds, mate: ordered[0] ? ordered[0].id : null, line: c.line, view: "iso"}; renderWithout();
}
function renderWithout() {
  const M = A.m, {c, p} = M, line = M.line, side = c.side, mate = M.mates.find(q => q.id === M.mate);
  const head = mHead(c, "WITHOUT TEAMMATE");
  const ctrl = `<div class="row"><label>Teammate <select id="mmate">${M.mates.map(q => `<option value="${q.id}" ${q.id === M.mate ? "selected" : ""}>${esc(q.name)}${M.outIds.has(q.id) ? " — OUT/DOUBTFUL today" : ""} (${E.avgMin(q, 10).toFixed(0)} min)</option>`).join("")}</select></label>
   <label>Line <input id="mline" type="number" step="0.5" min="0" value="${line}" style="width:80px"></label><span class="seg" title="Isolated removes games where another rotation player was also absent, so one absence is not credited with another's effect"><button data-view="iso" class="${M.view === "iso" ? "on" : ""}">Isolated</button><button data-view="all" class="${M.view === "all" ? "on" : ""}">All games</button></span></div>`;
  if (!mate) return modal(head + ctrl + `<div class="warn">No teammates with enough minutes on file.</div>`), wireWithout();
  const wa = E.withoutAnalysis(p, mate, c.prop, line, side, D.players), S_ = wa[M.view === "iso" ? "isolated" : "all"], W = S_.with, WO = S_.without, f = PROPS[c.prop].f;
  const both = r => { const v = r.rows.map(f), o = E.sideHit(v, line, "over"), u = E.sideHit(v, line, "under"); return {o, u}; };
  const a = both(WO), b = both(W), dl = (x, y, d = 1, inv) => x == null || y == null ? "—" : `<span class="delta ${(x - y) * (inv ? -1 : 1) > 0.05 ? "up" : (x - y) * (inv ? -1 : 1) < -0.05 ? "dn" : ""}">${sgn(x - y, d)}</span>`;
  const warn = M.view === "iso" ? wa.warnIso : wa.warnAll, n = x => x == null ? "—" : f1(x);
  const rows = [["Games", sample(WO.n), sample(W.n), ""], ["Avg points", n(WO.pts), n(W.pts), dl(WO.pts, W.pts)], ["Avg rebounds", n(WO.reb), n(W.reb), dl(WO.reb, W.reb)], ["Avg assists", n(WO.ast), n(W.ast), dl(WO.ast, W.ast)],
    ["Avg minutes", n(WO.min), n(W.min), dl(WO.min, W.min)], ["Usage rate", WO.usg != null ? pct(WO.usg) + ` <small>(${WO.usgN} g)</small>` : "n/a", W.usg != null ? pct(W.usg) + ` <small>(${W.usgN} g)</small>` : "n/a", WO.usg != null && W.usg != null ? dl(WO.usg * 100, W.usg * 100) + " pts" : "—"],
    [`Avg ${c.prop}`, n(WO.prop), n(W.prop), dl(WO.prop, W.prop)], [`Median ${c.prop}`, n(WO.median), n(W.median), dl(WO.median, W.median)], [`OVER ${line}`, rt(a.o), rt(b.o), a.o.n && b.o.n ? dl(a.o.pct * 100, b.o.pct * 100, 0) + " pts" : "—"], [`UNDER ${line}`, rt(a.u), rt(b.u), a.u.n && b.u.n ? dl(a.u.pct * 100, b.u.pct * 100, 0) + " pts" : "—"],
    [`Last 5 qualifying (${side})`, rt(E.sideHit(WO.rows.slice(0, 5).map(f), line, side)), rt(E.sideHit(W.rows.slice(0, 5).map(f), line, side)), ""], [`Last 10 qualifying (${side})`, rt(E.sideHit(WO.rows.slice(0, 10).map(f), line, side)), rt(E.sideHit(W.rows.slice(0, 10).map(f), line, side)), ""]];
  const tagged = (M.view === "iso" ? wa.tagged.filter(x => !x.others.length) : wa.tagged).slice(0, 10), isOut = M.outIds.has(mate.id);
  modal(head + ctrl + `<div class="note"><b>Sample:</b> ${wa.all.without.n} games without ${esc(mate.name)} (${wa.isolated.without.n} isolated) and ${wa.all.with.n} with him. ${esc(wa.windowNote)}. ${isOut ? `<b>${esc(mate.name)} is listed out/doubtful today.</b>` : `${esc(mate.name)} is not listed out today; this is a what-if.`}</div>
   ${warn ? `<div class="warn"><b>${esc(warn)}.</b> Treat these averages as anecdotes, not evidence.</div>` : ""}
   ${cmpTable([`Without ${esc(mate.name.split(" ").slice(-1)[0])}`, "With him", "Difference"], rows)}
   <h4 style="margin:14px 0 4px">Last ${tagged.length} qualifying games (without ${esc(mate.name)}${M.view === "iso" ? ", no other rotation player out" : ""})</h4>${tagged.length ? logRows(tagged, c.prop, line, side, {h: "Other rotation players absent", f: r => r.others.length ? esc(r.others.join(", ")) : "—"}) : `<span class="mut">No qualifying games.</span>`}
   <p class="note">“Without” = ${esc(mate.name)} has no box-score minutes in a game ${esc(p.name)} played, counted only from the first game ${esc(mate.name)} appears for ${p.team}, so earlier teams are not mixed in. Rotation = ${p.team} players averaging 18+ minutes${wa.rotation.length ? " (" + esc(wa.rotation.join(", ")) + ")" : ""}. Absences can be injury, rest or a coach’s decision, and rosters/roles change over a season. This is historical data${c.ref ? `; the line ${line} is a reference (recent average), not a sportsbook line.` : `; the model estimate for tonight is ${pct(c.pCal)} (${c.side}).`}</p>`);
  wireWithout();
}
function wireWithout() {
  const M = A.m; if (!M) return;
  const m = $("mmate"); if (m) m.onchange = () => { M.mate = +m.value; renderWithout(); };
  const l = $("mline"); if (l) l.onchange = () => { const v = parseFloat(l.value); if (!isNaN(v)) { M.line = v; renderWithout(); } };
  $("modalBox").querySelectorAll("[data-view]").forEach(b => b.onclick = () => { M.view = b.dataset.view; renderWithout(); });
}
// HEAD-TO-HEAD
async function openH2H(c) {
  const p = playerById(c.pid); if (!p) return; A.m = {kind: "h2h", c, p, line: c.line, season: "all", type: "all", comparable: false, older: null};
  modal(mHead(c, "HEAD-TO-HEAD") + `<div class="mut">Loading older matchups…</div>`);
  if (A.x.h2h === undefined) A.x.h2h = await jget("data/h2h.json"); const o = A.x.h2h && A.x.h2h.players && A.x.h2h.players[p.id]; if (!A.m || A.m.c !== c) return; A.m.older = o || []; renderH2H();
}
function renderH2H() {
  const M = A.m, {c, p} = M, line = M.line, side = c.side, f = PROPS[c.prop].f, ss = E.seasonStartOf(D.season);
  const h = E.h2hAnalysis(p, c.opp, M.older, c.prop, line, side, {season: M.season, type: M.type, comparable: M.comparable}, ss), v = h.rows.map(f), o = E.sideHit(v, line, "over"), u = E.sideHit(v, line, "under");
  const tb = (k, l) => `<button data-t="${k}" class="${M.type === k ? "on" : ""}">${l}</button>`, n = x => x == null ? "—" : f1(x), last = h.latest;
  modal(mHead(c, "HEAD-TO-HEAD vs " + c.opp) + `<div class="row"><label>Line <input id="hline" type="number" step="0.5" min="0" value="${line}" style="width:80px"></label>
   <span class="seg"><button data-s="all" class="${M.season === "all" ? "on" : ""}">All stored</button><button data-s="current" class="${M.season === "current" ? "on" : ""}">This season</button></span>
   <span class="seg">${tb("all", "All")}${tb("reg", "Regular")}${tb("po", "Playoffs")}${tb("pi", "Play-in")}</span><label><span><input id="hcmp" type="checkbox" ${M.comparable ? "checked" : ""}> comparable minutes only</span></label></div>
   <div class="note"><b>Sample:</b> ${h.total} previous matchup${h.total === 1 ? "" : "s"} vs ${c.opp} on file${h.since ? ` (stored history goes back to ${h.since})` : ""}${h.n !== h.total ? `; ${h.n} after your filters` : ""}. ${h.total === 0 ? "" : "Not padded or estimated."}</div>
   ${h.n < 5 ? `<div class="warn"><b>${h.n === 0 ? "No matchups match these filters" : "Small sample (" + h.n + " game" + (h.n > 1 ? "s" : "") + ")"}.</b> Head-to-head results this thin are mostly noise.</div>` : ""}
   ${h.roleShift ? `<div class="warn"><b>Role/minutes differ:</b> ${esc(p.name)} averaged ${f1(h.min)} min in these games vs ${f1(h.recentMin)} lately. Try “comparable minutes only”.</div>` : ""}${h.otherTeamGames ? `<div class="warn">${h.otherTeamGames} of these games were played for a different team, so the supporting cast was different.</div>` : ""}
   ${h.n ? `${cmpTable(["vs " + c.opp, "Last 10 games"], [["Matchups", h.n, "10"], ["Avg points", n(h.pts), n(mean(p.logs.slice(0, 10).map(l => l[4])))], ["Avg rebounds", n(h.reb), n(mean(p.logs.slice(0, 10).map(l => l[5])))], ["Avg assists", n(h.ast), n(mean(p.logs.slice(0, 10).map(l => l[6])))], ["Avg minutes", n(h.min), n(h.recentMin)],
     [`Avg ${c.prop}`, n(h.prop), n(h.recentAvg)], [`Median / high / low ${c.prop}`, `${n(h.median)} / ${h.spread.max} / ${h.spread.min}`, "—"], [`OVER ${line}`, rt(o), rt(E.sideHit(p.logs.slice(0, 10).map(f), line, "over"))], [`UNDER ${line}`, rt(u), rt(E.sideHit(p.logs.slice(0, 10).map(f), line, "under"))], [`Last 5 matchups (${side})`, rt(E.sideHit(h.rows.slice(0, 5).map(f), line, side)), "—"]])}
   <h4 style="margin:14px 0 4px">Most recent matchup</h4>${logRows([last], c.prop, line, side)}<h4 style="margin:14px 0 4px">Last ${Math.min(5, h.n)} matchups</h4>${logRows(h.last5, c.prop, line, side, {h: "Team", f: l => l[13] || "—"})}` : ""}
   <p class="note"><b>Historical results, not a projection.</b> The model’s estimate for tonight is ${pct(c.pCal)} for ${side.toUpperCase()} ${line} (expects ${f1(c.mu)}); it uses opponent pace and defence rather than this small head-to-head sample. ${A.x.h2h ? "" : "Older-season matchup file not available; only the games in the main player file are shown."} Rosters, roles and coaching change, so older games count for less.</p>`);
  const M2 = A.m; $("hline").onchange = e => { const x = parseFloat(e.target.value); if (!isNaN(x)) { M2.line = x; renderH2H(); } }; $("hcmp").onchange = e => { M2.comparable = e.target.checked; renderH2H(); };
  $("modalBox").querySelectorAll("[data-s]").forEach(b => b.onclick = () => { M2.season = b.dataset.s; renderH2H(); }); $("modalBox").querySelectorAll("[data-t]").forEach(b => b.onclick = () => { M2.type = b.dataset.t; renderH2H(); });
}

// ---------- Compare ----------
function compareSide(p, prop, line) {
  const f = PROPS[prop].f, v = p.logs.map(f), t = todayOpp(p.team), season = E.seasonStartOf(D.season), sv = p.logs.filter(l => l[0] >= season).map(f);
  const cx = t ? ctxFactors(p, prop, {opp: t.opp, home: t.home, teams: X.teams, lgDef: X.lgDef, scoreDate: t.date, out: outMates()}).factors : [], m = E.predictV2(p.logs, prop, line, t ? t.home : true, cx, A.x.cal);
  return {p, t, v, line, m, avg: k => v.length ? mean(v.slice(0, k)) : null, hit: k => E.sideHit(v.slice(0, k), line, "over"), season: sv.length ? mean(sv) : null, min: E.avgMin(p, 10), inj: injOf(p)};
}
function renderCompare() {
  const r = $("cmpRoot"), C = A.cmp, names = D.players.map(p => p.name).sort(), find = n => D.players.find(p => p.name.toLowerCase() === (n || "").toLowerCase());
  const a = find(C.a), b = find(C.b), dl = `<datalist id="pl">${names.map(n => `<option value="${esc(n)}">`).join("")}</datalist>`;
  const dflt = (p, prop) => { const e = LN.lines && LN.lines[norm(p.name) + "|" + prop]; return e ? e.line : Math.floor(mean(p.logs.slice(0, 20).map(PROPS[prop].f))) + 0.5; };
  let out = '<div class="mut">Pick two players.</div>';
  if (a && b) {
    const la = C.la !== "" ? +C.la : dflt(a, C.prop), lb = C.lb !== "" ? +C.lb : dflt(b, C.prop), A1 = compareSide(a, C.prop, la), B1 = compareSide(b, C.prop, lb), n = x => x == null ? "—" : f1(x), hr = x => rt(x);
    const row = (l, fa, fb) => [l, fa, fb];
    out = `<p class="note">Lines default to the sportsbook line when one is on file, otherwise the player’s recent average rounded to a .5 (a reference, not a bet).</p>` + cmpTable([esc(a.name), esc(b.name)], [row("Team / next game", `${a.team}${A1.t ? (A1.t.home ? " vs " : " @ ") + A1.t.opp : " (no game)"}`, `${b.team}${B1.t ? (B1.t.home ? " vs " : " @ ") + B1.t.opp : " (no game)"}`), row("Injury status", A1.inj ? esc(A1.inj.status) : "none listed", B1.inj ? esc(B1.inj.status) : "none listed"),
      row("Line", la, lb), row("Avg L5", n(A1.avg(5)), n(B1.avg(5))), row("Avg L10", n(A1.avg(10)), n(B1.avg(10))), row("Avg L20", n(A1.avg(20)), n(B1.avg(20))), row("Avg L40", n(A1.avg(40)), n(B1.avg(40))), row("Season avg", n(A1.season), n(B1.season)),
      row("Over rate L5", hr(A1.hit(5)), hr(B1.hit(5))), row("Over rate L10", hr(A1.hit(10)), hr(B1.hit(10))), row("Over rate L20", hr(A1.hit(20)), hr(B1.hit(20))), row("Over rate L40", hr(A1.hit(40)), hr(B1.hit(40))),
      row("Minutes (L10)", n(A1.min), n(B1.min)), row("Usage", a.usg != null ? pct(a.usg) : "—", b.usg != null ? pct(b.usg) : "—"), row("Model projection (estimate)", A1.m ? n(A1.m.mu) : "—", B1.m ? n(B1.m.mu) : "—"), row("Model P(over)", A1.m ? pct(A1.m.over) : "—", B1.m ? pct(B1.m.over) : "—")]) +
      `<p class="note">Projection here uses minutes, pace, opponent defence, back-to-back and listed teammate absences, but no head-to-head. Recent form vs season: compare L5/L10 with the season average.</p>`;
  }
  r.innerHTML = `<div class="hero"><h2>PLAYER <span>COMPARISON</span></h2></div>${dl}<div class="filters"><label>Player A<input id="ca" list="pl" value="${esc(C.a)}" placeholder="type a name"></label><label>Player B<input id="cb" list="pl" value="${esc(C.b)}" placeholder="type a name"></label>
   <label>Prop<select id="cp">${Object.entries(PROPS).map(([k, x]) => `<option value="${k}" ${k === C.prop ? "selected" : ""}>${x.label}</option>`).join("")}</select></label><label>Line A<input id="cla" type="number" step="0.5" value="${C.la}" style="width:80px"></label><label>Line B<input id="clb" type="number" step="0.5" value="${C.lb}" style="width:80px"></label></div>${out}`;
  const bind = (id, k) => { const e = $(id); e.onchange = () => { C[k] = e.value; if (k === "prop") C.la = C.lb = ""; renderCompare(); }; };
  bind("ca", "a"); bind("cb", "b"); bind("cp", "prop"); bind("cla", "la"); bind("clb", "lb");
}

// ---------- Watchlist ----------
function renderWatch() {
  const r = $("watchRoot"), ids = [...fav], list = ids.map(playerById).filter(Boolean);
  r.innerHTML = `<div class="hero"><h2>MY <span>WATCHLIST</span></h2></div><div class="note">Saved in this browser only. Star players from the Top 10, the Explorer or add one below.</div>
   <div class="filters"><label>Add player<input id="wadd" list="pl2" placeholder="type a name"></label><datalist id="pl2">${D.players.map(p => `<option value="${esc(p.name)}">`).join("")}</datalist></div>
   ${list.length ? `<div class="picks">${list.map(p => { const t = todayOpp(p.team), cs = A.cands.filter(c => c.pid === p.id).sort((x, y) => y.score - x.score), best = cs.find(c => c.reliable) || cs[0], inj = injOf(p);
     return `<article class="pick" style="grid-template-columns:1fr auto"><div class="who"><img alt="" src="${headshot(p.id)}" onerror="this.style.visibility='hidden'"><div><h3 class="pn">${esc(p.name)}</h3><div class="sub">${p.team}${t ? ` · ${t.day ? "tomorrow" : "today"} ${t.home ? "vs" : "@"} ${t.opp}` : " · no game today or tomorrow"} · avg ${f1(E.avgMin(p, 10))} min${inj ? ` · <span class="MISS">${esc(inj.status)}</span>` : ""}</div></div></div>
      <button class="btn ghost" data-w="${p.id}">Remove</button><div class="span2 hh"><span class="chip"><small>PTS L10</small> <b>${f1(mean(p.logs.slice(0, 10).map(l => l[4])))}</b></span><span class="chip"><small>REB</small> <b>${f1(mean(p.logs.slice(0, 10).map(l => l[5])))}</b></span><span class="chip"><small>AST</small> <b>${f1(mean(p.logs.slice(0, 10).map(l => l[6])))}</b></span></div>
      <div class="span2 why">${best ? `Best current angle: <b>${best.side.toUpperCase()} ${best.line} ${best.prop}</b> · model ${pct(best.pCal)} · L10 ${best.hist.l10.hit}/${best.hist.l10.n}${best.reliable ? "" : " (below the reliability bar)"}.` : (LN.updated ? "No sportsbook line on file for this player today." : "No sportsbook lines on file.")}</div>
      ${best ? `<div class="span2 acts"><button class="btn pri" data-a="wo" data-id="${esc(best.id)}">WITHOUT TEAMMATE</button><button class="btn pri" data-a="h2h" data-id="${esc(best.id)}">HEAD-TO-HEAD</button></div>` : ""}</article>`; }).join("")}</div>` : `<div class="empty"><h3>Nothing saved yet</h3>Use ☆ Watch on any pick.</div>`}`;
  r.querySelectorAll("[data-w]").forEach(b => b.onclick = () => { fav.delete(+b.dataset.w); saveFav(); renderWatch(); renderPicks(); renderList(); });
  r.querySelectorAll("[data-a]").forEach(b => b.onclick = () => act(b.dataset.a, b.dataset.id));
  const add = $("wadd"); if (add) add.onchange = () => { const p = D.players.find(x => x.name.toLowerCase() === add.value.toLowerCase()); if (p) { fav.add(p.id); saveFav(); renderWatch(); renderList(); } };
}

// ---------- Model evaluation ----------
function calChart(series) {
  const W = 360, H = 300, pad = 34, X_ = v => pad + v * (W - pad - 10), Y = v => H - pad - v * (H - pad - 10);
  let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Calibration chart: predicted probability versus actual frequency"><rect x="${pad}" y="10" width="${W - pad - 10}" height="${H - pad - 10}" fill="none" stroke="#262c29"/>`;
  for (let i = 0; i <= 10; i += 2) { const v = i / 10; s += `<text x="${X_(v)}" y="${H - 16}" font-size="9" fill="#8d9993" text-anchor="middle">${i * 10}%</text><text x="${pad - 5}" y="${Y(v) + 3}" font-size="9" fill="#8d9993" text-anchor="end">${i * 10}%</text>`; }
  s += `<line x1="${X_(0)}" y1="${Y(0)}" x2="${X_(1)}" y2="${Y(1)}" stroke="#8d9993" stroke-dasharray="4 3"/><text x="${W / 2}" y="${H - 3}" font-size="10" fill="#8d9993" text-anchor="middle">Predicted P(over)</text><text x="10" y="${H / 2}" font-size="10" fill="#8d9993" transform="rotate(-90 10 ${H / 2})" text-anchor="middle">Actual over rate</text>`;
  for (const [col, bins] of series) { const pts = bins.filter(b => b.n >= 30); s += `<polyline fill="none" stroke="${col}" stroke-width="2" points="${pts.map(b => `${X_(b.pred)},${Y(b.actual)}`).join(" ")}"/>` + pts.map(b => `<circle cx="${X_(b.pred)}" cy="${Y(b.actual)}" r="${Math.max(3, Math.min(8, Math.sqrt(b.n) / 12))}" fill="${col}"><title>${b.n} predictions · predicted ${(b.pred * 100).toFixed(0)}% · actual ${(b.actual * 100).toFixed(0)}%</title></circle>`).join(""); }
  return s + "</svg>";
}
function renderEval() {
  const r = $("evalRoot"), bt = A.x.bt, h = A.x.hist; if (!bt) { r.innerHTML = `<div class="hero"><h2>MODEL <span>EVALUATION</span></h2></div><div class="empty"><h3>No backtest on file</h3>Run <code>node tools/backtest.js</code> (the “evaluate-model” workflow does this daily).</div>`; return; }
  const m = (x, d = 4) => x == null ? "—" : x.toFixed(d), o = bt.outOfSample, row = (l, a) => `<tr><td>${l}</td><td class="n">${a.n}</td><td class="n">${m(a.brier)}</td><td class="n">${m(a.logLoss)}</td><td class="n">${pct(a.accuracy)}</td><td class="n">${pct(a.meanPred)}</td><td class="n">${pct(a.actualRate)}</td></tr>`;
  const pl = h && h.picks ? h.picks : [], gr = pl.filter(x => x.status === "graded"), W = gr.filter(x => x.result === "WIN").length, Lz = gr.filter(x => x.result === "LOSS").length, P = gr.filter(x => x.result === "PUSH").length, pr = gr.filter(x => x.profit != null), roi = pr.length ? pr.reduce((s, x) => s + x.profit, 0) / pr.length : null;
  r.innerHTML = `<div class="hero"><h2>MODEL <span>EVALUATION</span></h2></div><div class="fresh"><span>Backtest generated: <b>${fdt(bt.generated)}</b></span><span>Predictions: <b>${bt.sample.predictions.toLocaleString()}</b> (${bt.sample.from} → ${bt.sample.to})</span><span>Out-of-sample: <b>${bt.sample.outOfSample.toLocaleString()}</b></span></div>
  <div class="legend"><span class="tag sim">SIMULATED</span> The backtest is walk-forward: each game is predicted using only earlier games. ${esc(bt.method.lines)}. ${esc(bt.method.teamContext ? "Team context (pace, defence, injuries): " + bt.method.teamContext + "." : "")} ${esc(bt.method.survivorship)}. Lower Brier/log loss is better; a coin flip scores Brier 0.25 / log loss 0.693.</div>
  <div class="card"><h2>Accuracy of probabilities <small class="mut">(out-of-sample games on/after ${esc(bt.method.split.match(/\d{4}-\d\d-\d\d/)[0])})</small></h2><div class="tbl"><table><tr><th>Model</th><th class="n">n</th><th class="n">Brier</th><th class="n">Log loss</th><th class="n">Right side</th><th class="n">Avg predicted over</th><th class="n">Actual over rate</th></tr>${row("v1 (existing model)", o.v1)}${row("v1 + calibration", o.v1Calibrated)}${row("v2 (per-minute rate × projected minutes)", o.v2)}${row("<b>v2 + calibration</b> (used for picks)", o.v2Calibrated)}</table></div>
   <p class="note">Calibration is slope-only (a = ${m(o.calibration.a, 3)}): it shrinks probabilities toward 50% without shifting them, so a bias specific to proxy lines is never carried over to real lines.</p></div>
  <div class="two"><div class="card"><h2>Calibration chart</h2>${calChart([["#6cc8ff", bt.byProb.rawOOS], ["#39ff14", bt.byProb.calibratedOOS]])}<div class="note"><span style="color:#6cc8ff">● raw v2</span> &nbsp; <span style="color:#39ff14">● calibrated</span> &nbsp; dashed = perfect. Points with fewer than 30 predictions are hidden.</div></div>
   <div class="card"><h2>By probability range <small class="mut">(calibrated, out-of-sample)</small></h2><div class="tbl"><table><tr><th>Predicted</th><th class="n">n</th><th class="n">Avg predicted</th><th class="n">Actual</th></tr>${bt.byProb.calibratedOOS.filter(b => b.n).map(b => `<tr><td>${Math.round(b.lo * 100)}–${Math.round(b.hi * 100)}%</td><td class="n">${b.n.toLocaleString()}</td><td class="n">${pct(b.pred)}</td><td class="n">${pct(b.actual)}</td></tr>`).join("")}</table></div></div></div>
  <div class="two"><div class="card"><h2>Rolling windows vs model</h2><div class="tbl"><table><tr><th>Predictor</th><th class="n">Brier</th><th class="n">Log loss</th><th class="n">Stat MAE</th></tr>${bt.windows.map(w => `<tr><td>${typeof w.window === "number" ? "Last " + w.window + " games (smoothed hit rate / average)" : w.window}</td><td class="n">${m(w.brier)}</td><td class="n">${m(w.logLoss)}</td><td class="n">${m(w.statMAE, 2)}</td></tr>`).join("")}</table></div></div>
   <div class="card"><h2>Minutes projection (MAE, minutes)</h2><div class="tbl"><table><tr><th>Method</th><th class="n">Error</th></tr>${bt.minutes.rows.map(x => `<tr><td>${esc(x.label)}</td><td class="n">${m(x.mae, 2)}</td></tr>`).join("")}</table></div><p class="note">${bt.minutes.n.toLocaleString()} player-games. Only games the player actually played are stored, so DNPs are not in this error.</p></div></div>
  <div class="card"><h2>By prop category</h2><div class="tbl"><table><tr><th>Prop</th><th class="n">n</th><th class="n">Brier v1</th><th class="n">Brier v2</th><th class="n">Avg predicted</th><th class="n">Actual</th></tr>${bt.byProp.map(x => `<tr><td>${x.prop}</td><td class="n">${x.n.toLocaleString()}</td><td class="n">${m(x.brierV1)}</td><td class="n ${x.brierV2 < x.brierV1 ? "HIT" : "MISS"}">${m(x.brierV2)}</td><td class="n">${pct(x.meanPred)}</td><td class="n">${pct(x.actualRate)}</td></tr>`).join("")}</table></div></div>
  <div class="card"><h2>ROI simulation <span class="tag sim">SIMULATED</span></h2><div class="warn">${esc(bt.roi.note)}</div><div class="tbl"><table><tr><th>Strategy</th><th class="n">Bets</th><th class="n">Wins</th><th class="n">Losses</th><th class="n">Pushes</th><th class="n">Win rate</th><th class="n">ROI</th></tr>
   ${bt.roi.rows.map(x => `<tr><td>${x.model}: bet when ≥ ${pct(x.threshold)} either side</td><td class="n">${x.bets.toLocaleString()}</td><td class="n">${x.wins.toLocaleString()}</td><td class="n">${x.losses.toLocaleString()}</td><td class="n">${x.pushes}</td><td class="n">${pct(x.winRate)}</td><td class="n">${sgn(x.roi * 100)}%</td></tr>`).join("")}${bt.roi.baselines.map(x => `<tr class="mut"><td>${x.model}</td><td class="n">${x.bets.toLocaleString()}</td><td class="n">${x.wins.toLocaleString()}</td><td class="n">${x.losses.toLocaleString()}</td><td class="n">${x.pushes}</td><td class="n">${pct(x.winRate)}</td><td class="n">${sgn(x.roi * 100)}%</td></tr>`).join("")}</table></div><p class="note">Break-even at −110 is ${pct(bt.roi.rows[0].breakEven)}.</p></div>
  <div class="card"><h2>Tracked picks with real lines <span class="tag act">ACTUAL LINES</span></h2>${gr.length ? `<div class="grid"><div class="k"><small>Graded</small><b>${gr.length}</b></div><div class="k"><small>Wins</small><b class="HIT">${W}</b></div><div class="k"><small>Losses</small><b class="MISS">${Lz}</b></div><div class="k"><small>Pushes</small><b>${P}</b></div><div class="k"><small>Success rate</small><b>${W + Lz ? pct(W / (W + Lz)) : "—"}</b></div><div class="k"><small>ROI (flat 1u, ${pr.length} priced)</small><b>${roi == null ? "—" : sgn(roi * 100) + "%"}</b></div></div>` : '<span class="mut">None graded yet. Picks are recorded automatically before games start (once sportsbook lines are synced) and graded after the box score arrives.</span>'}
   <p class="note">These are the app’s published Top picks, recorded before tip-off at the line and price on file, then graded from final box scores. They are tracked, not actual wagers, and sample sizes start small.</p></div>`;
}

// ---------- Prediction history ----------
const upDn = x => x == null ? "" : x > 0 ? "HIT" : x < 0 ? "MISS" : "PUSH", unitsF = x => x == null ? "—" : sgn(x, 2) + "u", retF = x => x == null ? "—" : sgn(x * 100) + "%";
function histChart(pts) {
  if (pts.length < 2) return '<span class="mut">The profit line appears once at least 2 priced picks are graded.</span>';
  const W = 640, H = 170, pd = 34, lo = Math.min(0, ...pts.map(p => p.units)), hi = Math.max(0, ...pts.map(p => p.units)), sp = (hi - lo) || 1, X_ = i => pd + i * (W - pd - 8) / (pts.length - 1), Y = v => 8 + (hi - v) * (H - 30) / sp, last = pts[pts.length - 1].units;
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Cumulative units won or lost"><line x1="${pd}" x2="${W - 8}" y1="${Y(0)}" y2="${Y(0)}" stroke="#8d9993" stroke-dasharray="4 3"/><text x="${pd - 4}" y="${Y(0) + 3}" font-size="9" fill="#8d9993" text-anchor="end">0</text><text x="${pd - 4}" y="${Y(hi) + 8}" font-size="9" fill="#8d9993" text-anchor="end">${sgn(hi, 1)}</text><text x="${pd - 4}" y="${Y(lo) - 2}" font-size="9" fill="#8d9993" text-anchor="end">${sgn(lo, 1)}</text>
   <polyline fill="none" stroke="${last >= 0 ? "#39ff14" : "#ff5d5d"}" stroke-width="2" points="${pts.map((p, i) => `${X_(i)},${Y(p.units)}`).join(" ")}"/><text x="${pd}" y="${H - 4}" font-size="9" fill="#8d9993">${pts[0].date}</text><text x="${W - 8}" y="${H - 4}" font-size="9" fill="#8d9993" text-anchor="end">${pts[pts.length - 1].date} · ${sgn(last, 2)}u</text></svg>`;
}
function renderHistory() {
  const r = $("histRoot"), h = A.x.hist, all = h && h.picks ? h.picks : [], F = A.hf, byProp = all.filter(x => !F.prop || x.prop === F.prop), days = E.historyByDay(byProp);
  if (F.day && !days.some(d => d.date === F.day)) F.day = "";
  const scope = byProp.filter(x => !F.day || x.date === F.day), S = E.historyStats(scope), mine = scope.filter(x => A.bets.has(x.id)), M = E.historyStats(mine), list = scope.filter(x => (!F.status || x.status === F.status) && (!F.show || (F.show === "mine") === A.bets.has(x.id))).sort((a, b) => (b.date + (b.gameId || "") + b.recordedAt) < (a.date + (a.gameId || "") + a.recordedAt) ? -1 : 1);
  const idx = days.findIndex(d => d.date === F.day), scopeLabel = F.day ? F.day : "all days";
  const verdict = S.priced ? `Staking 1 unit on each of the ${S.priced} priced, graded picks (${scopeLabel}) you would have <b class="${upDn(S.units)}">${S.units >= 0 ? "WON" : "LOST"} ${Math.abs(S.units).toFixed(2)} units</b>, a <b class="${upDn(S.roi)}">${retF(S.roi)} ${S.roi >= 0 ? "return" : "loss"}</b> on the money staked. Of ${S.wins + S.losses} decided picks, <b>${pct(S.winRate)}</b> won.` : S.graded ? `Win rate ${S.winRate == null ? "n/a" : pct(S.winRate)}, but no graded pick has a recorded price, so profit and loss cannot be calculated.` : "No graded picks in this selection yet.";
  const gl = {}; if (F.day) for (const x of list) (gl[x.gameId || x.team + x.opp] = gl[x.gameId || x.team + x.opp] || []).push(x);
  const prow = x => `<tr class="${A.bets.has(x.id) ? "mine" : ""}"><td><input type="checkbox" data-bet="${esc(x.id)}" ${A.bets.has(x.id) ? "checked" : ""} aria-label="I bet this pick"></td><td>${esc(x.name)} <small class="mut">${x.team} ${x.home ? "vs" : "@"} ${x.opp}</small></td><td>${x.side.toUpperCase()} ${x.line} ${x.prop}</td><td class="n">${E.fmtOdds(x.price)}${x.price != null ? ` <small class="mut">(${E.dec(x.price).toFixed(2)})</small>` : ""}</td><td class="n">${pct(x.pModel)}</td><td class="${x.result === "WIN" ? "HIT" : x.result === "LOSS" ? "MISS" : "PUSH"}"><b>${x.result || "pending"}</b></td><td class="n">${x.actual ?? "—"}</td><td class="n ${upDn(x.profit)}">${unitsF(x.profit)}</td><td class="mut">${F.day ? ftm(x.recordedAt) : fdt(x.recordedAt)}</td></tr>`;
  const head = `<tr><th title="Tick the picks you actually bet"><input type="checkbox" data-allbets aria-label="Tick or untick all shown"></th><th>Player</th><th>Pick</th><th class="n">Price</th><th class="n">Model</th><th>Result</th><th class="n">Actual</th><th class="n">Units</th><th>Recorded</th></tr>`;
  r.innerHTML = `<div class="hero"><h2>PREDICTION <span>HISTORY</span></h2></div><div class="fresh"><span>Updated: <b>${h && h.updated ? ago(h.updated) : "never"}</b></span><span>Tracked picks: <b>${all.length}</b></span><span>Days: <b>${days.length}</b></span></div>
   <div class="legend"><span class="tag act">TRACKED</span> ${esc(h && h.note ? h.note : "Picks are recorded before games start, with the sportsbook line on file at that moment, and are never edited afterwards.")} Units use a flat 1-unit stake at the price recorded before the game (win = decimal odds − 1, loss = −1, push = 0). These are not wagers you placed. Picks without a price count in the win rate but not in profit.</div>
   <div class="filters"><label>Day<span style="display:flex;gap:4px"><button class="btn ghost" id="hprev" ${idx < 0 || idx >= days.length - 1 ? "disabled" : ""} title="Earlier day">◀</button><select id="hday"><option value="">All days</option>${days.map(d => `<option value="${d.date}" ${F.day === d.date ? "selected" : ""}>${d.date} · ${d.wins}W-${d.losses}L${d.pushes ? "-" + d.pushes + "P" : ""} (${d.picks} pick${d.picks === 1 ? "" : "s"})</option>`).join("")}</select><button class="btn ghost" id="hnext" ${idx <= 0 ? "disabled" : ""} title="Later day">▶</button></span></label>
    <label>Status<select id="hst"><option value="">All</option>${["pending", "graded", "void"].map(s => `<option ${F.status === s ? "selected" : ""}>${s}</option>`).join("")}</select></label><label>Prop<select id="hpr"><option value="">All</option>${Object.keys(PROPS).map(k => `<option ${F.prop === k ? "selected" : ""}>${k}</option>`).join("")}</select></label></div>
   <div class="grid"><div class="k"><small>Picks</small><b>${S.picks}</b></div><div class="k"><small>Wins</small><b class="HIT">${S.wins}</b></div><div class="k"><small>Losses</small><b class="MISS">${S.losses}</b></div><div class="k"><small>Pushes</small><b>${S.pushes}</b></div><div class="k"><small>Win %</small><b>${S.winRate == null ? "—" : pct(S.winRate)}</b></div><div class="k"><small>Net units</small><b class="${upDn(S.priced ? S.units : null)}">${S.priced ? unitsF(S.units) : "—"}</b></div><div class="k"><small>Return on stake</small><b class="${upDn(S.roi)}">${retF(S.roi)}</b></div><div class="k"><small>Pending / void</small><b>${S.pending} / ${S.voided}</b></div></div>
   <div class="card" style="border-color:var(--accd)"><h2>MY BETS <small class="mut">(only the picks you ticked, ${F.day ? F.day : "all days"}${F.prop ? ", " + F.prop : ""})</small></h2>
    <div class="filters" style="margin-top:0"><label>Stake per bet<input id="stake" type="number" min="0" step="1" value="${A.stake}" style="width:90px"></label><label>Show<select id="hshow"><option value="">All picks</option><option value="mine" ${F.show === "mine" ? "selected" : ""}>Only my bets</option><option value="no" ${F.show === "no" ? "selected" : ""}>Not ticked</option></select></label><button class="btn sec" id="tickall">Tick all shown</button><button class="btn ghost" id="untick">Clear my ticks (${A.bets.size})</button></div>
    ${mine.length ? `<div class="grid"><div class="k"><small>Bets ticked</small><b>${mine.length}</b></div><div class="k"><small>Won</small><b class="HIT">${M.wins}</b></div><div class="k"><small>Lost</small><b class="MISS">${M.losses}</b></div><div class="k"><small>Pushed</small><b>${M.pushes}</b></div><div class="k"><small>Win %</small><b class="${M.winRate == null ? "" : M.winRate >= 0.5 ? "HIT" : "MISS"}">${M.winRate == null ? "—" : pct(M.winRate)}</b></div><div class="k"><small>Loss %</small><b class="${M.lossRate == null ? "" : M.lossRate > 0.5 ? "MISS" : ""}">${M.lossRate == null ? "—" : pct(M.lossRate)}</b></div><div class="k"><small>Net units</small><b class="${upDn(M.priced ? M.units : null)}">${M.priced ? unitsF(M.units) : "—"}</b></div><div class="k"><small>Return on stake</small><b class="${upDn(M.roi)}">${retF(M.roi)}</b></div><div class="k"><small>Profit at your stake</small><b class="${upDn(M.priced ? M.units : null)}">${M.priced ? sgn(M.units * A.stake, 2) : "—"}</b></div><div class="k"><small>Waiting for result</small><b>${M.pending}</b></div></div>
    <div class="note" style="margin-top:8px">${M.priced ? `On the ${M.priced} ticked picks with a result and a recorded price you ${M.units >= 0 ? "<b class=\"HIT\">are up</b>" : "<b class=\"MISS\">are down</b>"} <b class="${upDn(M.units)}">${Math.abs(M.units).toFixed(2)} units</b> (<b class="${upDn(M.roi)}">${retF(M.roi)}</b> of the money staked${A.stake !== 1 ? `, ${sgn(M.units * A.stake, 2)} at a stake of ${A.stake} per bet` : ""}). ` : ""}${M.winRate != null ? `${M.wins + M.losses} decided: <b>${pct(M.winRate)}</b> won, <b>${pct(M.lossRate)}</b> lost${M.pushes ? `, ${M.pushes} pushed (refunded, not counted in either %)` : ""}.` : "None of your ticked picks has a result yet."} Profit uses the odds recorded when the pick was made; if you got different odds, your real return differs.</div>` : `<div class="note">Tick the box next to each pick you actually bet and your own win %, loss % and profit appear here. Your ticks are saved in this browser only.</div>`}</div>
   <div class="card" style="margin-top:10px"><b>All tracked picks in this view:</b> ${verdict}</div>
   ${all.length ? `<div class="two"><div class="card"><h2>Profit line <small class="mut">(cumulative units, all days${F.prop ? ", " + F.prop : ""})</small></h2>${histChart(E.cumulativeUnits(byProp))}</div>
    <div class="card"><h2>Day by day</h2><div class="tbl"><table><tr><th>Day</th><th class="n">Picks</th><th class="n">W</th><th class="n">L</th><th class="n">P</th><th class="n">Win %</th><th class="n">Units</th><th class="n">Return</th></tr>${days.map(d => `<tr data-day="${d.date}" style="cursor:pointer;${F.day === d.date ? "background:#39ff1411" : ""}"><td><b>${d.date}</b></td><td class="n">${d.picks}</td><td class="n HIT">${d.wins}</td><td class="n MISS">${d.losses}</td><td class="n">${d.pushes}</td><td class="n">${d.winRate == null ? "—" : pct(d.winRate)}</td><td class="n ${upDn(d.priced ? d.units : null)}">${d.priced ? unitsF(d.units) : "—"}</td><td class="n ${upDn(d.roi)}">${retF(d.roi)}</td></tr>`).join("")}</table></div><div class="note">Click a day to see only that day's games.</div></div></div>` : ""}
   ${list.length ? (F.day ? Object.values(gl).map(g => { const x = g[0], s = E.historyStats(g); return `<div class="card"><h2>${x.team} ${x.home ? "vs" : "@"} ${x.opp} <small class="mut">${F.day}</small> <small>${s.wins}W-${s.losses}L${s.pushes ? "-" + s.pushes + "P" : ""}${s.priced ? " · " + unitsF(s.units) : ""}</small></h2><div class="tbl"><table>${head}${g.map(prow).join("")}</table></div></div>`; }).join("") : `<div class="tbl"><table>${head}${list.slice(0, 300).map(prow).join("")}</table></div>`) : `<div class="empty"><h3>${all.length ? "Nothing matches these filters" : "No tracked picks yet"}</h3>${all.length ? "Change the day, status or prop filter." : "Once sportsbook lines are syncing, the Top picks are recorded here automatically before each game and graded afterwards from the final box scores."}</div>`}`;
  const set = (k, v) => { A.hf[k] = v; renderHistory(); };
  $("hst").onchange = e => set("status", e.target.value); $("hpr").onchange = e => set("prop", e.target.value); $("hday").onchange = e => set("day", e.target.value);
  $("hprev").onclick = () => set("day", days[idx + 1].date); $("hnext").onclick = () => set("day", days[idx - 1].date);
  const keep = fn => { const y = window.scrollY; fn(); renderHistory(); window.scrollTo(0, y); }, saveBets = () => { try { localStorage.setItem("myBets", JSON.stringify([...A.bets])); } catch (e) {} };
  r.querySelectorAll("input[data-bet]").forEach(c => c.onchange = () => keep(() => { c.checked ? A.bets.add(c.dataset.bet) : A.bets.delete(c.dataset.bet); saveBets(); }));
  r.querySelectorAll("input[data-allbets]").forEach(c => { c.checked = list.length > 0 && list.every(x => A.bets.has(x.id)); c.onchange = () => keep(() => { list.forEach(x => c.checked ? A.bets.add(x.id) : A.bets.delete(x.id)); saveBets(); }); });
  $("tickall").onclick = () => keep(() => { list.forEach(x => A.bets.add(x.id)); saveBets(); }); $("untick").onclick = () => { if (!A.bets.size || confirm("Clear all your ticked bets?")) keep(() => { A.bets.clear(); saveBets(); }); };
  $("hshow").onchange = e => set("show", e.target.value); $("stake").onchange = e => { const v = parseFloat(e.target.value); A.stake = v > 0 ? v : 1; try { localStorage.setItem("myStake", A.stake); } catch (x) {} renderHistory(); };
  r.querySelectorAll("tr[data-day]").forEach(t => t.onclick = () => set("day", F.day === t.dataset.day ? "" : t.dataset.day));
}

// ---------- Analyst Desk ----------
function openBeneficiary(pid, mateId) { // reuse the WITHOUT TEAMMATE modal with a clearly-labelled reference line (recent average), never a sportsbook line
  const p = playerById(pid); if (!p) return; const t = todayOpp(p.team) || {}, line = Math.floor(mean(p.logs.slice(0, 20).map(l => l[4]))) + 0.5;
  const mate = playerById(mateId);
  openWithout({id: "ref|" + pid, ref: true, pid, name: p.name, team: p.team, opp: t.opp || "—", home: !!t.home, prop: "PTS", side: "over", line, pCal: null, outs: mate ? [{id: mate.id, name: mate.name, status: "Out"}] : [], mates: []});
}
function teamPanel(s) {
  const ft = x => x == null ? "n/a" : f1(x), tag = (c, t) => `<span class="chip ${c}">${t}</span>`;
  return `<div class="stage"><h4>${s.tri} ${s.home ? "(home)" : "(away)"}</h4>
   <div class="hh">${s.pace != null ? `<span class="chip"><small>Pace</small> <b>${ft(s.pace)}</b> #${s.paceRank}</span><span class="chip"><small>Def rtg</small> <b>${ft(s.def)}</b> #${s.defRank}</span><span class="chip"><small>Net</small> <b>${sgn(s.net)}</b> #${s.netRank}</span>` : '<span class="mut">Team ratings unavailable</span>'}</div>
   <h4 style="margin-top:10px">Out / doubtful</h4>${s.outs.length ? s.outs.map(o => `<div>${esc(o.name)} <span class="MISS">${esc(o.status)}</span> <small class="mut">${f1(o.min)} min · ${f1(o.ppg)} PPG${o.detail ? " · " + esc(o.detail.slice(0, 70)) : ""}</small></div>`).join("") : '<span class="mut">None listed.</span>'}
   ${s.questionable.length ? `<div class="note">Questionable: ${s.questionable.map(q => esc(q.name)).join(", ")}</div>` : ""}
   <h4 style="margin-top:10px">Who gains when they sit <small class="mut">(PTS+REB+AST, historical)</small></h4>${s.beneficiaries.length ? `<div class="tbl"><table><tr><th>Player</th><th>Without</th><th class="n">Δ P+R+A</th><th class="n">Δ min</th><th class="n">Games w/o · with</th><th></th></tr>${s.beneficiaries.map(b => `<tr><td>${esc(b.p.name)}</td><td>${esc(b.out.name)}</td><td class="n HIT">${sgn(b.praDelta)}</td><td class="n ${b.delta.min >= 0 ? "HIT" : "MISS"}">${sgn(b.delta.min)}</td><td class="n">${b.nWithout} · ${b.nWith}${b.nWithout < 8 ? " ⚠" : ""}</td><td><button class="btn sec" data-ben="${b.p.id}" data-mate="${b.out.id}">Detail</button></td></tr>`).join("")}</table></div>` : '<span class="mut">No teammate has a meaningful, sufficiently-sampled gain (needs 4+ games with and without).</span>'}
   <h4 style="margin-top:10px">Form (L5 vs L20 PTS+REB+AST)</h4>${s.form.hot.length || s.form.cold.length ? [...s.form.hot.map(x => `${tag("g", "HOT")} ${esc(x.p.name)} <small class="mut">${f1(x.l5)} vs ${f1(x.l20)}</small>`), ...s.form.cold.map(x => `${tag("r", "COLD")} ${esc(x.p.name)} <small class="mut">${f1(x.l5)} vs ${f1(x.l20)}</small>`)].map(x => `<div>${x}</div>`).join("") : '<span class="mut">No standout form swings.</span>'}
   <h4 style="margin-top:10px">${s.tri} defence by position</h4>${s.spots.soft.length || s.spots.tough.length ? [...s.spots.soft.map(x => `<div>${tag("g", "SOFT")} allows #${x.r}-most ${x.k} to ${x.pos} <small class="mut">${f1(x.v)} per game</small></div>`), ...s.spots.tough.map(x => `<div>${tag("r", "TOUGH")} #${x.r} of ${x.of} in ${x.k} allowed to ${x.pos}</div>`)].join("") : '<span class="mut">No extreme position matchups.</span>'}</div>`;
}
function renderAnalyst() {
  const r = $("analystRoot"), R = A.report; if (!r) return;
  const seg = `<span class="seg"><button data-aday="0" class="${A.day === 0 ? "on" : ""}">Today</button><button data-aday="1" class="${A.day === 1 ? "on" : ""}">Tomorrow</button></span>`;
  let body;
  if (!R) body = '<div class="empty"><h3>No data yet</h3>Run the sync workflow first.</div>';
  else if (!R.games.length) body = '<div class="empty"><h3>No upcoming games on this day</h3>Try the other day. Games that have started or finished are not scouted.</div>';
  else {
    const B = R.board, bd = B.beneficiaries.length ? `<div class="card"><h2>Analyst’s board: biggest beneficiaries of today’s absences</h2><div class="tbl"><table><tr><th>Player</th><th>Team</th><th>Absent teammate</th><th class="n">Δ P+R+A</th><th class="n">Δ min</th><th class="n">Games w/o · with</th><th></th></tr>${B.beneficiaries.map(b => `<tr><td>${esc(b.p.name)}</td><td>${b.team} ${b.home ? "vs" : "@"} ${b.opp}</td><td>${esc(b.out.name)} <small class="mut">${esc(b.out.status)}</small></td><td class="n HIT">${sgn(b.praDelta)}</td><td class="n ${b.delta.min >= 0 ? "HIT" : "MISS"}">${sgn(b.delta.min)}</td><td class="n">${b.nWithout} · ${b.nWith}${b.nWithout < 8 ? " ⚠" : ""}</td><td><button class="btn sec" data-ben="${b.p.id}" data-mate="${b.out.id}">Detail</button></td></tr>`).join("")}</table></div>
      <div class="note">Δ = average without the absent player minus average with him, over games both were on the same team. ⚠ = fewer than 8 games without him. Effects of different absentees overlap and are not additive; a long absence is already partly in a player’s recent numbers. Not a projection, and not a bet.</div></div>` : "";
    body = `<div class="grid"><div class="k"><small>Games scouted</small><b>${R.games.length}</b></div><div class="k"><small>Fastest projected pace</small><b>${B.fastest ? B.fastest.away.tri + "@" + B.fastest.home.tri + " " + f1(B.fastest.projPace) : "—"}</b></div><div class="k"><small>Slowest projected pace</small><b>${B.slowest ? B.slowest.away.tri + "@" + B.slowest.home.tri + " " + f1(B.slowest.projPace) : "—"}</b></div><div class="k"><small>Rotation absences</small><b>${R.games.reduce((n, g) => n + g.keyOuts, 0)}</b></div></div>${bd}
    ${R.games.map(g => `<section class="gm"><div class="hero"><h3>${g.away.tri} @ ${g.home.tri} <small class="mut">${ftm(g.startUTC)}</small></h3><div class="hh">${g.paceTag ? `<span class="chip ${g.paceTag === "Fast" ? "g" : g.paceTag === "Slow" ? "c" : ""}">${g.paceTag} pace ${f1(g.projPace)}</span>` : ""}${g.keyOuts ? `<span class="chip y">${g.keyOuts} rotation absence${g.keyOuts > 1 ? "s" : ""}</span>` : ""}</div></div>
      <ul class="takes">${g.takes.map(t => `<li>${esc(t)}</li>`).join("")}</ul><div class="two">${teamPanel(g.away)}${teamPanel(g.home)}</div></section>`).join("")}`;
  }
  r.innerHTML = `<div class="hero"><h2>ANALYST <span>DESK</span></h2>${seg}</div><div class="fresh"><span>Player stats: <b>${ago(D.updated)}</b></span><span>Injuries: <b class="${R && !R.injuriesOk ? "stale" : ""}">${R && R.injuriesOk ? ago(R.injuriesUpdated) : "unavailable"}</b></span><span>Team ratings: <b>${ago(X.updated)}</b></span></div>
   <div class="legend"><b>Written by the model, from synced data only.</b> Every sentence below is generated from real pace, defence, injury and game-log numbers, with sample sizes shown; nothing needs sportsbook lines. It describes what happened before and who is out; it does not predict a result. Confirm injuries and lineups before tip-off.</div>${body}`;
  r.querySelectorAll("[data-aday]").forEach(b => b.onclick = () => { A.day = +b.dataset.aday; A.dayUser = true; A.sig = ""; compute(); renderAnalyst(); renderPicks(); });
  r.querySelectorAll("[data-ben]").forEach(b => b.onclick = () => openBeneficiary(+b.dataset.ben, +b.dataset.mate));
}
