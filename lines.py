"""Optional prop lines from SportsGameOdds (free 'Amateur' plan includes player props). Key: SGO_API_KEY (repo secret, never in frontend code).
One request returns every player market for the slate, so it uses very few of the free monthly 'objects'.
Writes data/lines.json (latest line + every bookmaker's line/over/under price) and data/lines_history.json (line movement).
Nothing is ever invented: a missing price stays missing."""
import json, os, sys, unicodedata, urllib.request, urllib.parse, datetime as dt
STATS = {"points": "PTS", "rebounds": "REB", "assists": "AST", "threePointersMade": "FG3", "blocks": "BLK", "steals": "STL",
         "turnovers": "TOV", "points+rebounds+assists": "PRA", "points+rebounds": "PR", "points+assists": "PA", "rebounds+assists": "RA"}
PREF = ["fanduel", "draftkings", "betmgm", "caesars"]
# Only the four stat types whose oddID format is confirmed in the provider docs. Set the SGO_ODDIDS variable to request more
# (steals, blocks, turnovers and the combo props use the same pattern, e.g. "steals-PLAYER_ID-game-ou-over,steals-PLAYER_ID-game-ou-under").
BASE_STATS = ["points", "rebounds", "assists", "threePointersMade"]
DEFAULT_ODDIDS = ",".join(f"{s}-PLAYER_ID-game-ou-{side}" for s in BASE_STATS for side in ("over", "under"))
HISTORY_DAYS, HISTORY_MAX = 10, 60

def norm(s):
    return "".join(c for c in unicodedata.normalize("NFD", s) if not unicodedata.combining(c) and c not in ".'’ _").lower()

def to_int(x):
    try: return int(str(x).replace("+", ""))
    except Exception: return None

def to_float(x):
    try: return float(x)
    except Exception: return None

def parse_event(ev, unknown=None):
    """One SportsGameOdds event -> {"name|STAT": {line, book, over, under, game, startsAt, books: {book: {line, over, under}}}}."""
    game, starts = ev.get("eventID", ""), ((ev.get("status") or {}).get("startsAt")) or None
    groups = {}
    for odd in (ev.get("odds") or {}).values():
        side = odd.get("sideID")
        if side not in ("over", "under") or odd.get("periodID") != "game": continue
        pid = odd.get("statEntityID") or ""
        if pid in ("", "all", "home", "away"): continue
        stat = STATS.get(odd.get("statID"))
        if not stat:
            if unknown is not None: unknown.add(odd.get("statID"))
            continue
        name = norm("".join(pid.split("_")[:-2]))  # NAME_PARTS_1_NBA -> normalized name
        books = groups.setdefault(f"{name}|{stat}", {})
        byb = odd.get("byBookmaker") or {}
        for b, e in byb.items():
            e = e or {}
            if not e.get("available", True): continue
            rec = books.setdefault(b, {"line": None, "over": None, "under": None})
            ln = to_float(e.get("overUnder"))
            if ln is not None and (rec["line"] is None or side == "over"): rec["line"] = ln
            rec[side] = to_int(e.get("odds"))
        if not byb:  # no per-book data: fall back to the provider's consensus line
            c = to_float(odd.get("bookOverUnder"))
            if c is None: c = to_float(odd.get("fairOverUnder"))
            if c is not None:
                rec = books.setdefault("consensus", {"line": None, "over": None, "under": None})
                rec["line"] = c; rec[side] = to_int(odd.get("bookOdds"))
    out = {}
    for key, books in groups.items():
        books = {b: r for b, r in books.items() if r["line"] is not None}
        if not books: continue
        head = next((b for b in PREF if b in books), None) or next(iter(books))
        h = books[head]
        out[key] = {"line": h["line"], "book": head, "over": h["over"], "under": h["under"], "game": game, "startsAt": starts, "books": books}
    return out

def update_history(hist, lines, ts, now=None):
    """Append a point per market only when the headline line or prices changed. Old points are pruned."""
    now = now or dt.datetime.now(dt.timezone.utc); cutoff = (now - dt.timedelta(days=HISTORY_DAYS)).isoformat(timespec="seconds")
    for key, v in lines.items():
        pt = [ts, v["line"], v["over"], v["under"], v["book"]]
        L = hist.setdefault(key, [])
        if not L or L[-1][1:] != pt[1:]: L.append(pt)
        hist[key] = [x for x in L if x[0] >= cutoff][-HISTORY_MAX:] or [pt]
    return hist

def build(raw, now):
    """Parse an API response into (lines, status). Pure function so it can be tested."""
    lines, unknown, events, started, per_stat = {}, set(), 0, 0, {}
    for ev in (raw or {}).get("data", []) or []:
        events += 1
        st = ((ev.get("status") or {}).get("startsAt")) or ""
        try:
            if dt.datetime.fromisoformat(st.replace("Z", "+00:00")) < now: started += 1; continue  # game already started
        except ValueError: pass
        lines.update(parse_event(ev, unknown))
    for k in lines: per_stat[k.split("|")[1]] = per_stat.get(k.split("|")[1], 0) + 1
    return lines, {"events": events, "startedSkipped": started, "markets": len(lines), "byStat": per_stat, "unmappedStatIds": sorted(x for x in unknown if x)}

def write_status(ok, now, message, extra=None):
    json.dump({"updated": now.isoformat(timespec="seconds"), "ok": ok, "message": message, **(extra or {})}, open("data/lines_status.json", "w"), separators=(",", ":"))

def main():
    now = dt.datetime.now(dt.timezone.utc)
    key = os.environ.get("SGO_API_KEY")
    if not key: print("SGO_API_KEY not set; skipping (lines stay manual)"); write_status(False, now, "SGO_API_KEY secret is not visible to the workflow (check the name and that it is a repository secret)"); return
    q = {"apiKey": key, "leagueID": "NBA", "oddsAvailable": "true", "limit": "20", "oddIDs": os.environ.get("SGO_ODDIDS") or DEFAULT_ODDIDS}
    try:
        raw = json.load(urllib.request.urlopen(f"https://api.sportsgameodds.com/v2/events?{urllib.parse.urlencode(q)}", timeout=60))
    except urllib.error.HTTPError as e:
        body = ""
        try: body = e.read().decode("utf8", "replace")[:300].replace(key, "***")
        except Exception: pass
        msg = f"HTTP {e.code} from SportsGameOdds: {body or e.reason}" + (" (check the key; if SGO_ODDIDS is set, a stat name may be wrong. Delete that variable to use the safe default)" if e.code in (400, 401, 403) else "")
        print(msg); write_status(False, now, msg); return
    except Exception as e:
        msg = f"Request failed: {type(e).__name__}: {str(e)[:200]}".replace(key, "***"); print(msg); write_status(False, now, msg); return
    if isinstance(raw, dict) and raw.get("success") is False:
        msg = "API said: " + str(raw.get("error") or raw.get("message") or raw)[:300]; print(msg); write_status(False, now, msg); return
    lines, st = build(raw, now)
    if st["unmappedStatIds"]: print("unmapped stat ids:", st["unmappedStatIds"])
    if lines:  # never overwrite good data with an empty result
        ts = now.isoformat(timespec="seconds")
        json.dump({"updated": ts, "source": "SportsGameOdds", "lines": lines}, open("data/lines.json", "w"), separators=(",", ":"))
        try: hist = json.load(open("data/lines_history.json")).get("history", {})
        except Exception: hist = {}
        json.dump({"updated": ts, "history": update_history(hist, lines, ts, now)}, open("data/lines_history.json", "w"), separators=(",", ":"))
        write_status(True, now, f"{len(lines)} player-prop markets from {st['events']} games", st)
    else:
        why = "the API returned no games" if st["events"] == 0 else "every returned game had already started" if st["events"] == st["startedSkipped"] else "games came back but contained no player props for the requested stats (props are usually posted a few hours before tip-off, and not every plan includes every market)"
        write_status(False, now, "No lines saved: " + why, st)
    print(f"ok: {len(lines)} lines ({st['events']} games, {st['startedSkipped']} already started)")

if __name__ == "__main__": main()
