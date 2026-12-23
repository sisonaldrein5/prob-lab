import lines, datetime as dt
def odd(stat, side, pid, books): return {"statID": stat, "sideID": side, "periodID": "game", "statEntityID": pid, "byBookmaker": books}
b = lambda o, ln=None, av=True: {"odds": o, "overUnder": ln, "available": av}
ev = {"eventID": "E1", "status": {"startsAt": "2026-12-20T00:00:00Z"}, "odds": {
    "1": odd("points", "over", "LEBRON_JAMES_1_NBA", {"fanduel": b("-115", "25.5"), "draftkings": b("-110", "26.5"), "betmgm": b("+100", "25.5", False)}),
    "2": odd("points", "under", "LEBRON_JAMES_1_NBA", {"fanduel": b("-105", "25.5"), "draftkings": b("-110", "26.5")}),
    "3": odd("rebounds", "over", "LEBRON_JAMES_1_NBA", {"caesars": b("+120", "7.5")}),
    "4": odd("dunks", "over", "LEBRON_JAMES_1_NBA", {"fanduel": b("-110", "1.5")}),
    "5": {"statID": "points", "sideID": "over", "periodID": "1h", "statEntityID": "X_Y_1_NBA", "byBookmaker": {"fanduel": b("-110", "10.5")}},
    "6": {"statID": "points", "sideID": "over", "periodID": "game", "statEntityID": "all", "byBookmaker": {"fanduel": b("-110", "210.5")}}}}
unk = set(); out = lines.parse_event(ev, unk)
assert set(out) == {"lebronjames|PTS", "lebronjames|REB"} and unk == {"dunks"}, (out.keys(), unk)
p = out["lebronjames|PTS"]
assert p["book"] == "fanduel" and p["line"] == 25.5 and p["over"] == -115 and p["under"] == -105 and p["game"] == "E1", p
assert set(p["books"]) == {"fanduel", "draftkings"} and p["books"]["draftkings"]["line"] == 26.5, "unavailable books dropped, each book keeps its own line"
r = out["lebronjames|REB"]; assert r["book"] == "caesars" and r["under"] is None, "missing side stays None, never invented"
cons = lines.parse_event({"eventID": "E2", "odds": {"1": {"statID": "assists", "sideID": "over", "periodID": "game", "statEntityID": "A_B_1_NBA", "bookOverUnder": "6.5", "bookOdds": "-120"}}})
assert cons["ab|AST"]["book"] == "consensus" and cons["ab|AST"]["line"] == 6.5
now = dt.datetime(2026, 12, 19, 12, tzinfo=dt.timezone.utc); h = {}
lines.update_history(h, out, "2026-12-19T10:00:00+00:00", now); lines.update_history(h, out, "2026-12-19T11:00:00+00:00", now)
assert len(h["lebronjames|PTS"]) == 1, "unchanged line is not re-recorded"
out["lebronjames|PTS"] = {**p, "line": 26.5}; lines.update_history(h, out, "2026-12-19T12:00:00+00:00", now)
assert [x[1] for x in h["lebronjames|PTS"]] == [25.5, 26.5], "movement recorded"
assert "-PLAYER_ID-game-ou-under" in lines.DEFAULT_ODDIDS
print("lines tests passed")
