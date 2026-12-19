"""Optional prop lines from SportsGameOdds (free 'Amateur' plan includes player props). Key: SGO_API_KEY.
One request returns every player market for the slate, so it uses very few of the free monthly 'objects'."""
import json, os, sys, unicodedata, urllib.request, urllib.parse, datetime as dt
STATS = {"points": "PTS", "rebounds": "REB", "assists": "AST", "threePointersMade": "FG3", "blocks": "BLK", "steals": "STL",
         "turnovers": "TOV", "points+rebounds+assists": "PRA", "points+rebounds": "PR", "points+assists": "PA", "rebounds+assists": "RA"}
PREF = ["fanduel", "draftkings", "betmgm", "caesars"]
# Only the four stat types whose oddID format is confirmed in the provider docs; set SGO_ODDIDS to request more.
DEFAULT_ODDIDS = ",".join(f"{s}-PLAYER_ID-game-ou-over" for s in ["points", "rebounds", "assists", "threePointersMade"])

def norm(s):
    return "".join(c for c in unicodedata.normalize("NFD", s) if not unicodedata.combining(c) and c not in ".'’ _").lower()

def decimal_odds(value):
    try:
        x = float(str(value).replace("+", ""))
        if x == 0: return None
        return round(1 + (x / 100 if x > 0 else 100 / abs(x)), 3)
    except Exception:
        return None

def norm(s):
    return "".join(c for c in unicodedata.normalize("NFD", s) if not unicodedata.combining(c) and c not in ".'’ _").lower()

def parse_event(ev, unknown=None):
    out = {}
    for odd in (ev.get("odds") or {}).values():
        if odd.get("periodID") != "game": continue
        side = odd.get("sideID")
        if side not in ("over", "under"): continue
        pid = odd.get("statEntityID") or ""
        if pid in ("", "all", "home", "away"): continue
        stat = STATS.get(odd.get("statID"))
        if not stat:
            if unknown is not None: unknown.add(odd.get("statID"))
            continue
        raw_line = odd.get("bookOverUnder") or odd.get("fairOverUnder")
        byb = odd.get("byBookmaker") or {}
        chosen = None
        for b in PREF + [k for k in byb if k not in PREF]:
            e = byb.get(b) or {}
            if e.get("available", True) and e.get("overUnder") not in (None, "") and e.get("odds") not in (None, ""):
                chosen = (b, float(e["overUnder"]), decimal_odds(e["odds"]))
                break
        if chosen:
            book, line, price = chosen
        else:
            if raw_line in (None, ""): continue
            line = float(raw_line)
            price = decimal_odds(odd.get("bookOdds"))
            book = "consensus"
        if price is None: continue
        name = norm("_".join(pid.split("_")[:-2]))
        key = f"{name}|{stat}"
        market = out.setdefault(key, {"line": line})
        market[side] = price
        market[side + "Book"] = book
    return out

def main():
    key = os.environ.get("SGO_API_KEY")
    if not key: print("SGO_API_KEY not set; skipping (lines stay manual)"); return
    q = {"apiKey": key, "leagueID": "NBA", "oddsAvailable": "true", "limit": "20", "oddIDs": os.environ.get("SGO_ODDIDS", DEFAULT_ODDIDS), "includeOpposingOdds": "true"}
    raw = json.load(urllib.request.urlopen(f"https://api.sportsgameodds.com/v2/events?{urllib.parse.urlencode(q)}", timeout=60))
    now, lines, unknown = dt.datetime.now(dt.timezone.utc), {}, set()
    for ev in raw.get("data", []):
        st = ((ev.get("status") or {}).get("startsAt")) or ""
        try:
            if dt.datetime.fromisoformat(st.replace("Z", "+00:00")) < now: continue  # skip games already started
        except ValueError: pass
        lines.update(parse_event(ev, unknown))
    if unknown: print("unmapped stat ids:", sorted(unknown))
    if lines:  # never overwrite good data with an empty result
        json.dump({"updated": now.isoformat(timespec="seconds"), "source": "SportsGameOdds", "lines": lines}, open("data/lines.json", "w"), separators=(",", ":"))
    print(f"ok: {len(lines)} lines")

if __name__ == "__main__": main()
