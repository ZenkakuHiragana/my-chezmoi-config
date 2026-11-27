# CPU cache HTML — work record

## Deliverable
- `index.html`: standalone Japanese explanation, inline CSS/JS, no external assets or runtime requests.
- Embedded complete `bench.c`, primary CSV, scalar-control CSV; each can be saved from the page.

## Coverage
1. Cache lines, locality, address-to-line mapping, hierarchical misses.
2. C row-major address math; interactive 16×16 fully associative LRU model.
3. AoS/SoA single-field reads, working-set and SIMD caveats.
4. Fixed-buffer, fixed-visit stride experiment; interactive measured chart.
5. Loop interchange, tiling/transposition example, layout choices, diagnostic checklist.
6. Exact compiler flags, environment, warmup, trial order, timing, correctness, source/raw data, references.

## Actual measurements
- CPU: AMD Ryzen 7 3800X, Windows/MSYS2, MinGW-w64 GCC 15.2.0.
- Primary: `gcc -O2 -std=c11 -Wall -Wextra bench.c -o bench.exe`.
- Control: additional `-fno-tree-loop-vectorize -fno-tree-slp-vectorize`.
- Seven samples per case after warmup, rotating order, QPC wall time, allocation/initialization/output excluded.
- Row/column/tile and stride use the same 64 MiB array, every element once. All checksums match.
- Layout: 4,194,304 particles, 16 fields each; both layouts allocate all fields (256 MiB each), x-only sum.
- Primary medians: row 3.7585 ms, column 29.5099 ms, tile32 49.7416 ms; AoS 11.6876 ms, SoA 0.9429 ms.
- Control medians: row 5.6416 ms, column 193.1947 ms, tile32 50.1567 ms.
- Assembly confirms primary row, column, SoA use 16 B vector instructions. Column processes four adjacent columns together; tile32/AoS/variable stride are scalar.
- No hardware-counter attribution is claimed. CPU affinity, explicit flushing and frequency control were not applied; these limitations are disclosed.

## Independent review
- Technical planning and final artifact reviewed by general-strong subagents, using the original user request and artifact paths.
- Addressed final findings: clarify stride as index increment (not skipped-element count); define POSIX feature macro before headers for strict C11 builds on POSIX.
- The POSIX macro is excluded on Windows; it does not alter measured Windows code.

## Validation
- `gcc -O2 -std=c11 -Wall -Wextra -fsyntax-only bench.c`: success.
- `test-browser.mjs` uses installed headless Chrome via CDP (no test dependency installation).
- Tested widths 1365, 768, 390, 320 pixels: no page-level horizontal overflow.
- Verified simulator totals: row 16 misses / 240 hits; column 256 / 0; tile 16 / 240.
- Verified step, 16-step, complete, reset, autoplay, pause, mode changes, all stride selections.
- Embedded C and CSV match original artifacts; all three downloaded files match exactly.
- No JS exceptions, no external runtime requests, no duplicate IDs or broken internal anchors.
- Static article/source/data are available with JS disabled.
- Desktop/mobile hero and simulator screenshots reviewed. Mobile controls moved above the grid to keep them usable.
- Results in `browser-test.json`; screenshots stored beside the deliverable.

## Research
- Searched prior sessions with `session.sh` before task actions; no directly reusable task-specific guidance found.
- Retrieved official Intel locality/blocking material and GCC optimization documentation with `web_search.sh`; references linked in HTML.
