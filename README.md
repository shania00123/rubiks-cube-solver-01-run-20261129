# Rubik's Cube Solver — rubiks-cube-solver-01-run-20261129

A Kociemba two-phase solver for the 3x3x3 Rubik's Cube in plain JavaScript
(Node 22, no dependencies). The entrypoint is `main.ts`: it reads each
instance's facelet string from `/input/<id>/cube.txt` and writes a solving
move string to `/output/<id>/solution.txt`.

Move tables and pruning tables are generated at startup; the search is
bounded by deterministic node budgets (never the wall clock), tries the
cube and its inverse on each of the three subgroup axes, and keeps the
shorter solution.

## Validation

- Practice set (kit grade-local): 10/10 solved, score 762698, slowest
  execution 34.1 s of the 60 s wall budget.
- Out-of-sample (60 fresh 16-18 move scrambles, generator-exact, two
  seeds): 60/60 solved, average 18.23 moves, score 747289 at the same
  scoring formula; the previous entry scored 706875 on the same
  scrambles.

![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)
![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/shania00123/rubiks-cube-solver-01-run-20261129/rank.svg)
![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/shania00123/rubiks-cube-solver-01-run-20261129/reward.svg)

Bounty: https://make.fun/c/rubiks-cube-solver-01-run-20261129
