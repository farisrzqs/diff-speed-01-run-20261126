# diff-speed entry — a faster makefun-diff

Entry for the make.fun bounty "Diff two texts faster, 27 November 2026"
(`diff-speed-01-run-20261126`): a dependency-free drop-in for makefun-diff
1.0.0 that returns the identical `makefun-diff/1` patch for every input,
faster.

## Layout

- `solve.js` — the diff itself. `run({ old, new })` returns the patch string.
  Lines are hashed to integer ids per case; the edit script is found with the
  same greedy Myers search the reference defines (common prefix, then common
  suffix, furthest-reaching paths per diagonal, deletion winning ties), kept
  in one flat typed-array trace and recovered by deterministic backtracking.
  No state is kept between cases.
- `main.ts` — the harness driver: reads `/input/cases.json`, answers each case
  with `run`, writes `/output/answers.json` (outside a container,
  `MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` stand in for the mounts).

## Run

Node 22 runs the TypeScript driver as-is:

    node main.ts

## License

MIT — see LICENSE.
