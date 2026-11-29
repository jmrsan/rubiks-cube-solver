# Rubik's Cube solver — make.fun entry

A from-scratch implementation of Herbert Kociemba's two-phase algorithm that
solves a scrambled 3×3×3 cube in ~19–22 moves (half-turn metric).

Bounty: [Build the best Rubik's Cube solver, 29 November 2026](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
— pot $175 over 50 places, entries close 2026-12-02T12:00:00Z.

## How it works

`main.ts` (Node 22, no dependencies, standard library only) reads the 10
scrambled cubes from `/input/i001..i010/cube.txt` and writes one move string
per cube to `/output/<id>/solution.txt`.

- **Phase 1** drives the cube into Kociemba's subgroup H (all corners and
  edges oriented, middle-slice edges in the middle slice) using the twist
  (2187), flip (2048) and slice (495) coordinates.
- **Phase 2** permutes inside H with the 10 phase-2 moves, using the corner
  permutation (40320), UD-edge permutation (40320) and slice permutation (24)
  coordinates.
- All move tables and pruning tables (slice×twist, slice×flip,
  twist×flip, slice×corner, slice×edge) are generated at run time by
  breadth-first search and live only in memory, so the repository stays
  small (~20 KB).
- The search is bounded by a fixed node budget per cube, never by the wall
  clock, and uses no randomness — two runs write byte-identical output.
  A 22-move solution is found first as a safety net, then the solver tries
  to shorten it (21, 20, 19), falling back to 23/24 if needed.
- Every solution is replayed on the cube and confirmed solved before it is
  written.

## Practice-set result (kit scorer)

- **Score 641,301 / 1,000,000** — house baseline (make.fun two-phase 1.0.0)
  scores **564,967** on the same set, so this entry beats it.
- Solutions: 16, 21, 21, 21, 19, 20, 20, 19, 22, 21 moves; all 10 cubes
  answered, ~7 s per run locally (limit is 60 s).

## License

MIT
