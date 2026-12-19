"""Leakage-safe historical evaluation using rolling historical distributions.
Lines are synthetic historical reference lines, NOT archived sportsbook lines.
"""
import json, math, os
from statistics import mean, median, stdev

PROPS = {
    "PTS": lambda l:l[4], "REB":lambda l:l[5], "AST":lambda l:l[6], "FG3":lambda l:l[7],
    "STL":lambda l:l[8], "BLK":lambda l:l[9], "TOV":lambda l:l[10],
    "PR":lambda l:l[4]+l[5], "PA":lambda l:l[4]+l[6], "RA":lambda l:l[5]+l[6],
    "PRA":lambda l:l[4]+l[5]+l[6]
}
def pct(x): return round(x,4)
def run():
    data=json.load(open('data/players.json',encoding='utf-8'))
    records=[]
    for player in data.get('players',[]):
        logs=player.get('logs',[])
        # Logs are newest first. For game i, only older records at i+1 onward are used.
        for i in range(len(logs)-1):
            prior=logs[i+1:i+41]
            if len(prior)<20: continue
            actual_log=logs[i]
            for key,fn in PROPS.items():
                hist=[fn(x) for x in prior]
                actual=fn(actual_log)
                line=math.floor(median(hist))+0.5
                over=sum(v>line for v in hist)/len(hist)
                under=sum(v<line for v in hist)/len(hist)
                side='OVER' if over>=under else 'UNDER'
                probability=max(over,under)
                won=(actual>line) if side=='OVER' else (actual<line)
                records.append({'player':player.get('name'),'team':player.get('team'),'date':actual_log[0], 'prop':key,'line':line,'side':side,'probability':probability,'actual':actual,'won':won})
    bins=[]
    for lo in [0.50,0.55,0.60,0.65,0.70,0.75,0.80,0.85,0.90]:
        hi=lo+0.05
        group=[r for r in records if lo<=r['probability']<hi or (hi>0.90 and r['probability']<=1 and r['probability']>=lo)]
        bins.append({'range':f'{int(lo*100)}-{int(hi*100)}%','n':len(group),'actual_rate':pct(sum(r['won'] for r in group)/len(group)) if group else None})
    n=len(records)
    brier=sum((r['probability']-(1 if r['won'] else 0))**2 for r in records)/n if n else None
    eps=1e-12
    logloss=-sum((math.log(max(eps,r['probability'])) if r['won'] else math.log(max(eps,1-r['probability']))) for r in records)/n if n else None
    by_prop={}
    for key in PROPS:
        group=[r for r in records if r['prop']==key]
        by_prop[key]={'n':len(group),'hit_rate':pct(sum(r['won'] for r in group)/len(group)) if group else None}
    out={'updated':data.get('updated'),'method':'Rolling empirical distribution; synthetic line = prior-sample median rounded to .5. Not sportsbook backtesting or ROI.','n':n,'brier':pct(brier) if brier is not None else None,'log_loss':pct(logloss) if logloss is not None else None,'by_prop':by_prop,'hit_rate':pct(sum(r['won'] for r in records)/n) if n else None,'calibration':bins,'records':records[-5000:]}
    os.makedirs('data',exist_ok=True)
    json.dump(out,open('data/backtest.json','w',encoding='utf-8'),separators=(',',':'))
    print(f"backtest: {n} historical comparisons; Brier={out['brier']}")
if __name__=='__main__': run()
