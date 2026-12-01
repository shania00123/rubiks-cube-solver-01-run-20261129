# Rubik's Cube Solver

Bounty: rubiks-cube-solver-01-run-20261129 (make.fun)

A pure-Python (standard library only) Kociemba two-phase solver for the
3x3x3 Rubik's Cube. The entrypoint is `main.py`: it reads cube instances
from `/input` (one subdirectory per instance when present; facelet strings
and scramble move sequences are both accepted) and writes solution moves
to `/output/<instance>/solution.txt`.

Search is deterministic: it is bounded by node counts, never by the wall
clock, so repeated executions produce identical output. The solver tries
both the cube and its inverse and keeps the shorter solution, with the
per-cube node budget adapted to the number of instances in the set.

## Local validation

Out-of-sample test on 30 unseen random 25-move scrambles (seed 987654321),
run grader-style as a single entrypoint execution over all instances:

- Solver: 30/30 solved (verified by applying the solution moves),
  average 21.4 moves, 0.43 s per cube including startup.
- Rival baseline (first two-phase solution, no improvement search):
  30/30 solved, average 23.3 moves, 0.93 s per cube.
- The solver was shorter than the rival on 24/30 cubes, tied on 6/30,
  and longer on 0/30.

Note: make.fun badge/link verification and the exact grader input/output
contract still need confirmation against the official kit before any
submission.
