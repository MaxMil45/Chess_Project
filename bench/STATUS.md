# 100x performance work: stopped 2026-12-23

Working notes. The work was stopped here by choice, without the final benchmark runs. Build, drills and 79 tests pass.
**All numbers here are preliminary**: laptop, 1 to 7 runs, not the final interleaved runs.

| Measure (laptop) | Before | Now | Note |
|---|---|---|---|
| 40-move review, uncached | 17.5 s (1 run) | ~4.0-4.4 s | first grade 420 -> ~390 ms |
| 20 games, uncached | 587 s (1 run) | ~82 s (2 runs) | up to 12 engines |
| Open reviewed game | 63 ms | ~31 ms | |
| First useful line, engine warm | 218 ms | ~14 ms | *feels* faster: searched before you ask |
| First useful line, engine cold, from click | 224 ms | ~409 ms | slower from the click, but 875 -> 758 ms from page load (button appears sooner) |
| First visit | ~260 ms | ~256 ms | no real change; range is wide |
| Repeat visit | 181 ms | ~75 ms | phone profile 632 -> ~259 ms |
| Tab, first open / again | 313 / 8.7 ms | 10.7 / 8.8 ms | |
| Click-move seen / landed | 31 / 158 ms | 13 / 13 ms | own click moves now snap instead of gliding |
| Idle CPU | 0.5 % | 0.7 % (1 run) | blank page 0.2-0.3 %; Play 0.3 -> 0.7 % needs a repeat |

Worse: review memory 564 MB -> ~1.7 GB (batch 525 MB -> ~2.2 GB), freed after 20 s idle. CPU per review 24 -> ~31 s
(battery). First-visit download 298 -> 409 KB (idle prefetch of the other tabs).

Floors: empty page repeat 88 ms with network, 28 ms without; empty click 2-3 ms; the longest single search caps
splitting a game at 11.4x on average (18x for the benchmark game).

## Grading check (41 games, 3447 moves), final `analyzeGame` with 8 engines = `results/raw/m4.json`
With one engine: 0 differences from the current version. With 8, against the four baseline runs:
grade 22.7-25.1 %, best move 24.7-28.8 %, serious flips 1.16-1.68 %, win % 0.85-1.02, accuracy 0.50-0.54.
Baseline against itself: 20.3-25.3 %, 22.3-28.0 %, 1.02-1.63 %, 0.81-1.01, 0.40-0.54.
So best move, serious flips and win % each exceed the baseline's highest pair slightly on one pair. NOT a clean pass
under "must not differ by more than that": decide or improve, and say so in the report.

## Tried and dropped
Searching positions independently (fails the grading check); 4-move chunks (over the ceiling); stopping deep searches
early on a clear margin (lower depth, biased); reusing the played line's score (small gain, more serious flips);
warming up 2-4 moves (more work, no better); precomputed book positions (book is 1.0 % of search work); deferred move
list, `content-visibility`, partly drawn move list (0-2 ms or slower); font preload links in the HTML and
`document.fonts.load` (slower first or repeat visit; the service worker adds the links to its cached copy instead);
4 engines on a 4-core phone (10 % faster, leaves no core for the page).

## Left to do
1. Settle the grading question above. Optional: deeper reference run (`--depth 16`, slow) on a few games.
2. `searches.json` for `--engine-floor` (game 0 searches from `results/raw/q-base-fresh.json`), then run the floors.
3. Final runs, quiet machine, about 3.5 h:
   `node bench/run.mjs --build before=bench/baseline/dist --build after=dist --runs 5 --out bench/results/final.json`
   (`bench/baseline/` is the frozen original and is git-ignored: do not delete it).
4. Write `docs/PERFORMANCE.md`; delete this file and the R&D scripts `an`, `profile`, `trace`, `visit-trace`.

Benchmark changes made before the final runs, to disclose: Chrome now trusts the test certificate properly (its HTTP
cache was off before); idle waits 25 s for Chrome's own start-up; `coldFromLoadMs` added.
`offline.mjs`: offline start and update after a deploy pass. Not tested: real phones, Tauri, Safari, Firefox.
