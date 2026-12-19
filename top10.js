/* Daily Top 10 recommendations and detail analyses. Uses only the project's synced data. */
(function(){
"use strict";
const propKeys = Object.keys(PROPS);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const avg = a => a.length ? mean(a) : null;
const round = x => Math.round(x*10)/10;
function sideRate(r,side){const hit=side==="OVER"?r.hit:r.miss;return {n:r.n,hit,pct:r.n?hit/r.n:null,push:r.push};}
function lineCandidates(p,key){
  const P=PROPS[key], vals=p.logs.slice(0,40).map(P.f);
  if(vals.length<10) return [];
  const lo=Math.max(0,Math.floor(Math.min(...vals)-1)), hi=Math.ceil(Math.max(...vals)+1), out=[];
  for(let line=lo+0.5;line<=hi+0.001;line+=1){
    const h=hitRate(vals.slice(0,10),line), h20=hitRate(vals.slice(0,20),line);
    if(h.n<10 || h20.n<10) continue;
    out.push({line,hit10:h,hit20:h20,source:"Model-estimated line"});
  }
  return out;
}
function expectedRole(p){
  const mins=p.logs.slice(0,5).map(l=>l[3]), recent=avg(mins);
  return {mins:recent, role:recent==null?"Unknown":recent>=27?"Likely high-minutes role":recent>=18?"Rotation role":"Limited/variable role"};
}
function buildPicks(){
  if(!D||!D.players||!G||!G.games) return [];
  const todays=G.games.filter(g=>(g.day??0)===0 && g.status===1);
  const picks=[];
  for(const p of D.players){
    const game=todays.find(g=>g.home.tri===p.team||g.away.tri===p.team);
    if(!game) continue;
    const opp=game.home.tri===p.team?game.away.tri:game.home.tri, home=game.home.tri===p.team;
    const inj=injOf(p);
    if(inj && /out|inactive/i.test(inj.status)) continue;
    const role=expectedRole(p);
    if(role.mins==null || role.mins<12) continue;
    for(const key of propKeys){
      const P=PROPS[key], vals=p.logs.slice(0,40).map(P.f);
      if(vals.length<10) continue;
      // Context is calculated once and used to create a realistic model line when no market line exists.
      const cx=ctxFactors(p,key,{opp,home,teams:X.teams,lgDef:X.lgDef,scoreDate:game.date,out:outMates()});
      const market=LN?.lines?.[norm(p.name)+"|"+key];
      const candidates=[];
      if(market && Number.isFinite(Number(market.line))){
        // Use the real market line when available, but only attach odds inside the requested range.
        for(const side of ["over","under"]){
          const odds=Number(market[side]);
          if(!Number.isFinite(odds) || odds<1.50 || odds>1.90) continue;
          candidates.push({line:Number(market.line),side:side.toUpperCase(),odds,book:market[side+"Book"]||market.book||"Sportsbook",source:"Sportsbook"});
        }
      }
      // If no qualifying sportsbook price is available, estimate realistic half-point lines from the model.
      if(!candidates.length){
        const base=predict(p.logs,key,0.5,home,cx.factors);
        if(!base || !Number.isFinite(base.mu) || base.mu<0) continue;
        const center=Math.round(base.mu*2)/2;
        const minLine=key==="FG3"?1.5:0.5;
        const seenLines=new Set();
        for(let step=-4;step<=4;step++){
          const line=Math.max(minLine,center+step*0.5);
          if(seenLines.has(line)) continue;
          seenLines.add(line);
          candidates.push({line,source:"Model-estimated line"});
        }
      }
      for(const c of candidates){
        const pr=predict(p.logs,key,c.line,home,cx.factors);
        if(!pr) continue;
        const sides=c.side?[c.side]:["OVER","UNDER"];
        for(const side of sides){
        const probability=side==="OVER"?pr.over:pr.under;
        if(!Number.isFinite(probability) || probability<0.55 || probability>0.85) continue;
        const h5=hitRate(vals.slice(0,5),c.line),h10=hitRate(vals.slice(0,10),c.line),h20=hitRate(vals.slice(0,20),c.line);
        if(h10.n<8 || h20.n<10) continue;
        const hist=side==="OVER"?h10.pct:h10.miss/h10.n;
        const hist20=side==="OVER"?h20.pct:h20.miss/h20.n;
        const injuryFlag=inj&&/questionable|doubtful|day-to-day/i.test(inj.status);
        const hist5=side==="OVER"?h5.pct:h5.miss/h5.n;
        const score=probability*0.20+hist5*0.15+hist*0.35+hist20*0.20+Math.min(role.mins/36,1)*0.10-(injuryFlag?0.12:0);
        picks.push({p,game,opp,home,key,line:c.line,side,probability,pr,h5,h10,h20,selected5:sideRate(h5,side),selected10:sideRate(h10,side),selected20:sideRate(h20,side),source:c.source,book:c.book,odds:c.odds,role,inj,injuryFlag,score});
        }
      }
    }
  }
  picks.sort((a,b)=>b.probability-a.probability || b.score-a.score);
  const unique=[],seen=new Set();
  for(const x of picks){const k=x.p.id+"|"+x.key;if(seen.has(k))continue;seen.add(k);unique.push(x);if(unique.length===10)break;}
  return unique;
}
function pickCard(x,i){
 const p=x.p, role=x.role, status=x.inj?x.inj.status:"No injury listing in feed";
 return `<article class="pick-card"><div class="pick-rank">${i+1}</div><div class="pick-main"><div class="pick-title">${esc(p.name)} <span>${esc(p.team)} vs ${esc(x.opp)}</span></div><div class="pick-prop ${x.side==="OVER"?"pick-over":"pick-under"}">${x.side} ${x.line} ${esc(PROPS[x.key].label)}</div><div class="pick-meta">Last 5: ${x.selected5.hit}/${x.selected5.n} (${pct(x.selected5.pct)}) · Last 10: ${x.selected10.hit}/${x.selected10.n} (${pct(x.selected10.pct)}) · Last 20: ${x.selected20.hit}/${x.selected20.n} (${pct(x.selected20.pct)})</div><div class="pick-meta">Model projection: ${round(x.pr.mu)} ${esc(PROPS[x.key].label)} · Expected minutes: ${round(role.mins)} · ${esc(role.role)} · ${esc(status)} · ${esc(x.source)}${Number.isFinite(x.odds)?` · ${x.odds.toFixed(2)} odds · ${esc(x.book)}`:" · sportsbook odds unavailable"}</div><div class="pick-meta">Game: ${new Date(x.game.startUTC).toLocaleString([], {weekday:"short",hour:"numeric",minute:"2-digit"})}</div></div><div class="pick-prob"><strong>${pct(x.probability)}</strong><small>model estimate</small><small>Hit rate ≠ probability</small></div><div class="pick-actions"><button data-pick-mate="${i}">WITHOUT TEAMMATE</button><button data-pick-h2h="${i}">HEAD-TO-HEAD</button></div></article>`;
}
let current=[];
function render(){
 const host=document.getElementById("topPicks"); if(!host)return;
 current=buildPicks();
 const lineCount=Object.keys(LN?.lines||{}).length; const lineStamp=lineCount?`Sportsbook data updated ${LN.updated?new Date(LN.updated).toLocaleString():"recently"} · odds are shown only when verified at 1.50–1.90`:"No sportsbook lines loaded · showing model-estimated lines and probabilities; no odds are invented.";
 const bt=BT&&BT.n?`<div class="pick-note">Historical model evaluation: ${BT.n.toLocaleString()} rolling comparisons · hit rate ${pct(BT.hit_rate)} · Brier ${BT.brier==null?"—":BT.brier} · Log loss ${BT.log_loss==null?"—":BT.log_loss} <span class="mut">(synthetic historical reference lines, not archived sportsbook lines)</span></div>`:"";
 host.innerHTML=`<div class="top-head"><div><div class="eyebrow">DAILY NBA ANALYTICS</div><h2>TOP 10 BEST PICKS TODAY</h2><p>Ranked by estimated chance to hit. Model-estimated lines are used when sportsbook lines are unavailable; verified sportsbook odds are shown when available.</p></div><button id="refreshPicks">Refresh picks</button></div><p class="pick-note">${esc(lineStamp)} · Lineup data is not supplied by the current ESPN feed; role is inferred from recent minutes, not confirmed starter status.</p>${bt}${current.length?current.map(pickCard).join(""):'<div class="pick-empty">Not enough eligible player props have reliable data for today’s slate.</div>'}`;
 document.getElementById("refreshPicks")?.addEventListener("click",render);
 host.querySelectorAll("[data-pick-mate]").forEach(b=>b.onclick=()=>openAnalysis(current[+b.dataset.pickMate],"mate"));
 host.querySelectorAll("[data-pick-h2h]").forEach(b=>b.onclick=()=>openAnalysis(current[+b.dataset.pickH2h],"h2h"));
}
function openAnalysis(x,kind){
 if(!x)return;
 const p=x.p, P=PROPS[x.key], logs=p.logs, line=x.line;
 let body="";
 if(kind==="mate"){
  const mates=D.players.filter(q=>q.team===p.team&&q.id!==p.id).sort((a,b)=>mean(b.logs.slice(0,10).map(l=>l[3]))-mean(a.logs.slice(0,10).map(l=>l[3])));
  body=`<label>Choose teammate <select id="analysisMate">${mates.map(m=>`<option value="${m.id}">${esc(m.name)}</option>`).join("")}</select></label><div id="mateResult"></div>`;
 } else {
  const hs=logs.filter(l=>l[1]===x.opp),v=hs.map(P.f),r=hitRate(v,line),hr=sideRate(r,x.side);
  body=`<p><b>${esc(p.name)} vs ${esc(x.opp)}</b> · ${hs.length} historical games</p><div class="analysis-grid"><div>Average<strong>${hs.length?round(mean(v)):"—"}</strong></div><div>Over<strong>${r.n?`${r.hit}/${r.n} (${pct(r.pct)})`:"—"}</strong></div><div>Under<strong>${r.n?`${r.miss}/${r.n} (${pct(r.miss/r.n)})`:"—"}</strong></div><div>Line<strong>${line} ${esc(P.label)}</strong></div></div>${hs.length?`<div class="tbl"><table><tr><th>Date</th><th>Min</th><th>Actual</th><th>Result</th></tr>${hs.slice(0,10).map(l=>`<tr><td>${l[0]}</td><td>${round(l[3])}</td><td>${P.f(l)}</td><td class="${result(P.f(l),line)}">${result(P.f(l),line)}</td></tr>`).join("")}</table></div>`:"<p>No historical head-to-head games are available.</p>"}<p class="pick-note">Historical results are descriptive only. Rosters, player roles and coaching context may have changed.</p>`;
 }
 const modal=document.getElementById("pickModal");modal.querySelector(".modal-title").textContent=kind==="mate"?"WITHOUT TEAMMATE ANALYSIS":"HEAD-TO-HEAD ANALYSIS";modal.querySelector(".modal-body").innerHTML=body;modal.classList.add("show");
 if(kind==="mate"){
  const select=document.getElementById("analysisMate"),target=document.getElementById("mateResult");
  const show=()=>{const m=D.players.find(q=>q.id===+select.value);if(!m)return;const split=mateSplit(p,m),a=split.w.map(P.f),b=split.wo.map(P.f),ra=sideRate(hitRate(a,line),x.side),rb=sideRate(hitRate(b,line),x.side);
   target.innerHTML=`<div class="analysis-grid"><div>With teammate<strong>${a.length} games</strong><strong>${a.length?round(mean(a)):"—"} avg</strong><span>${ra.n?`${ra.hit}/${ra.n} ${x.side} (${pct(ra.pct)})`:"—"}</span></div><div>Without teammate<strong>${b.length} games</strong><strong>${b.length?round(mean(b)):"—"} avg</strong><span>${rb.n?`${rb.hit}/${rb.n} ${x.side} (${pct(rb.pct)})`:"—"}</span></div><div>Minutes without<strong>${b.length?round(mean(split.wo.map(l=>l[3]))):"—"}</strong></div><div>Minutes with<strong>${a.length?round(mean(split.w.map(l=>l[3]))):"—"}</strong></div></div><p class="pick-note">“Without” means the teammate has no recorded box-score minutes in that game; this may include injury, rest, trades or incomplete records. ${Math.min(a.length,b.length)<5?"Small sample: interpret cautiously.":""}</p>`;
  };select.onchange=show;show();
 }
}
document.addEventListener("DOMContentLoaded",()=>{document.getElementById("closePickModal")?.addEventListener("click",()=>document.getElementById("pickModal").classList.remove("show"));document.getElementById("pickModal")?.addEventListener("click",e=>{if(e.target.id==="pickModal")e.currentTarget.classList.remove("show")});});
window.renderTopPicks=render;
})();