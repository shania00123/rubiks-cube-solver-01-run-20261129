# Rubik's Cube Solver — rubiks-cube-solver-01-run-20261129

A Kociemba two-phase solver for the 3x3x3 Rubik's Cube in plain JavaScript
(Node 22, no dependencies). The entrypoint is `main.ts`: it reads each
instance's facelet string from `/input/<id>/cube.txt` and writes a solving
move string to `/output/<id>/solution.txt`.

Move tables and pruning tables are generated at startup from a geometric
sticker model; the search is bounded by deterministic node budgets (never
the wall clock), tries both the cube and its inverse, and keeps the shorter
solution.

## Validation

- Practice set (kit): 10/10 solved, average 18.9 moves, 19 s for the set.
- House baseline on the same practice set: average 21.8 moves.
- Out-of-sample (10 fresh 16-18 move scrambles): average 18.6 moves vs the
  baseline's 21.7; shorter on every cube.

![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)
![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/shania00123/rubiks-cube-solver-01-run-20261129/rank.svg)
![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/shania00123/rubiks-cube-solver-01-run-20261129/reward.svg)

Bounty: https://make.fun/c/rubiks-cube-solver-01-run-20261129
