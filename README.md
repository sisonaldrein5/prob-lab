# Prop Lab
Free setup (no server, no API key):
1. Create a GitHub repo and upload these files (keep the `.github` folder).
2. Settings → Pages → deploy from `main` branch (root). Settings → Actions → allow read/write.
3. Actions tab → run "sync-nba-data" once. It then runs every ~20 min and commits fresh `data/*.json`.
Local test: `python sync.py && python -m http.server` then open http://localhost:8000
Tests: `node test.js && node test_engine.js && python3 test_sync.py && python3 test_lines.py`
If sync fails on GitHub (NBA.com sometimes blocks cloud IPs), run `python sync.py` from your own computer on a schedule and push `data/`.

## Injuries, pace, defense, usage
`sync.py` also writes `data/context.json`: team pace/defensive rating and usage from NBA.com, injuries from ESPN's public (unofficial) feed. If any of these fail, the site says "unavailable" instead of guessing.
## Prop lines (optional, free)
Uses SportsGameOdds' free plan (player props included). Create a free key at sportsgameodds.com, add it as repo secret `SGO_API_KEY`, then run "fetch-prop-lines" once. It now runs four times a day (edit the cron in `lines.yml`) and covers points, rebounds, assists and threes (one request for the whole slate). Check your usage on their dashboard after the first few days; if the monthly limit is tight, delete one cron time in `.github/workflows/lines.yml`. Without a key, lines stay manual.

Data source: ESPN public JSON feeds (no key, no installs). NBA.com blocks GitHub's servers, so it is not used. First run downloads up to 250 games; later runs only fetch new ones and back-fill last season for head-to-head until complete.

---
# Upgrade: Top 10 picks, analysis, evaluation

## What was added
| Area | Where |
|---|---|
| **TOP 10 BEST PICKS** (+ edges table, filters, Today/Tomorrow) | `app.js`, `engine.js` (`buildCandidates`, `rankPicks`) |
| **WITHOUT TEAMMATE** and **HEAD-TO-HEAD** buttons on every pick (modals) | `engine.js` (`withoutAnalysis`, `h2hAnalysis`), `app.js` |
| Model v2 (per-minute rate x projected minutes), minutes projection, multi-teammate adjustment, calibration | `engine.js` |
| Walk-forward backtest, Brier / log loss, calibration, ROI simulation | `tools/backtest.js` -> `data/backtest.json`, `data/calibration.json` |
| Prediction history (picks recorded before tip-off, graded later) | `tools/snapshot.js` -> `data/history.json` |
| All-bookmaker lines, both sides, line movement | `lines.py` -> `data/lines.json`, `data/lines_history.json` |
| Starter flags, per-game usage, team per game, lineups, older matchups | `sync.py` -> `players.json`, `lineups.json`, `h2h.json` |
| **Analyst Desk**: per-game scouting report (pace, defence, injuries, position soft spots, form) and a board of who gains most when a teammate sits. Needs no sportsbook lines | `engine.js` (`analystReport`), `app.js` |
| Compare, Watchlist, Evaluation, History tabs, dark/neon theme, mobile layout | `index.html`, `app.js` |

The original Explorer is untouched (tab "Explorer"); `stats.js` only gained extra exports.

## Things you must know
* **Top 10 needs real sportsbook lines.** It ranks only props that have a line in `data/lines.json` and never invents one. Without `SGO_API_KEY` the tab explains this. Free-plan stat types confirmed: PTS, REB, AST, 3PM. The engine supports STL, BLK, TOV, PRA, PR, PA, RA as soon as lines exist for them (set the repository variable `SGO_ODDIDS`; see `lines.py`).
* **Lineups.** ESPN's public API often does not publish starters before tip-off. Confirmed starters appear in `lineups.json` when it does; otherwise every card says **Projected** and shows how (recent starts, or minutes). Starter flags for past games are back-filled automatically, 80 games per sync run.
* **Probabilities.** "Model probability" = v2 model with pace, defence, back-to-back and teammate-absence factors, then slope-only calibration. "Historical hit rate" is only what already happened. Questionable players are down-weighted and flagged; Out/Doubtful players are never recommended.
* **Backtest honesty.** No historical sportsbook lines are stored, so the backtest uses proxy lines (floor of the 10-game average + 0.5) and only the base model (no as-of-date team context). Out-of-sample results: v2 beats v1 slightly (Brier 0.2418 vs 0.2428) and both beat plain rolling hit rates. The **ROI simulation is not evidence of a betting edge**: proxy lines sit above the typical outcome, so blind UNDER bets also "win" in it; the UI shows those baselines next to it. Real performance is measured by **Prediction history** (real lines, recorded before games), which starts empty and fills as lines sync.
* **Teammate analysis** counts a game "without" a teammate when he has no box-score minutes, starting from his first game for that team. It cannot tell injury from rest, and the "Isolated" view removes games where another 18+ minute teammate was also absent. Multiple absences are modelled one after another, each inside the games where the previous ones were also out, and discounted by the share already present in the recent sample.
* **Head-to-head** uses `players.json` (80 games) plus `h2h.json` (older games, loaded only when the button is used). Role changes, other-team games and tiny samples are flagged; "comparable minutes only" filters them.
* No secrets are in frontend code; only the GitHub Actions secret `SGO_API_KEY` is used, server-side.

## Pick explanations and line diagnostics
* Every Top 10 card and every row of "Daily recommendations & best statistical edges" has **WHY THIS PICK / WHY**: a scorecard of 7 factors (history, minutes and role, opponent rank allowed by position, game pace, head-to-head, teammates and availability, price) with the numbers behind each, direction-aware for OVER and UNDER (`analysis()` in `engine.js`).
* `lines.py` now writes `data/lines_status.json` on every run (success or failure) and the site shows it: HTTP errors, "0 games returned", "games returned but no player props", unrecognised stat ids. If the Top 10 is empty, that message tells you why.

## Minimum odds filter
Top 10 and the edges table only show picks whose price on the recommended side pays at least **1.70 decimal** (about -143 American). Picks with no price are hidden because their odds cannot be verified. Change it with the "Minimum odds (decimal)" box on the Top 10 tab (saved in your browser; 1.00 turns it off). The default lives in `CFG.minOdds` in `engine.js`, which also governs which picks `tools/snapshot.js` records.

## Prediction history by day, with win/loss and % return
Pick a day (or click a row in "Day by day") to see only that day's games, grouped by game. Totals show wins, losses, pushes, win % (wins / decided picks), net units and return on stake. Units assume a flat 1-unit stake at the price recorded before the game; these are tracked picks, not placed wagers. The math lives in `historyStats` / `historyByDay` (`engine.js`) and is covered by `test_engine.js`.

## My bets (checkboxes in Prediction history)
Tick the box next to each pick you actually bet. "MY BETS" then counts only those: wins, losses, pushes, win %, loss % (both out of decided picks, pushes excluded), net units, return on stake, and profit at the stake you type in. It follows the Day, Prop and Status filters. Ticks and the stake are stored in your browser only (localStorage), so they do not sync between devices. Profit uses the odds recorded when the pick was made.

## Top 10 is now ranked by Analyst Score
`analysis()` in `engine.js` scores every pick on eight factors (history, recent form, minutes and role, opponent rank allowed by position, game pace, head-to-head, teammates and availability, price). Each has a verdict (supports / against / neutral) and a 0-1 strength; the Analyst Desk's game read (projected pace, who gains from today's absences) feeds them. Score = 70% weighted factor strength + 30% model probability, minus 5 per factor against and plus 1.5 per supporting factor beyond three. A pick must have at least `CFG.minSupports` (4) supporting factors and at most `CFG.maxAgainst` (1) against, so a high model percent alone cannot reach the Top 10. Grades: A 72+, B 64+, C 56+, D below. The edges table uses the same score (sortable). The grade measures how strongly independent factors agree; it is not a win probability.
