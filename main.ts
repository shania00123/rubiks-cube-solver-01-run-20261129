// Rubik's Cube solver: near-optimal Kociemba two-phase search.
// Reads /input/<id>/cube.txt (54 facelets, U R F D L B order), writes
// /output/<id>/solution.txt. Deterministic: node budgets, never the clock.
//
// Strategy: branch-and-bound two-phase search (phase 1 exact-depth
// enumeration with twist/slice, flip/slice and twist/flip pruning plus a
// corner-permutation bound; phase 2 bounded DFS with a failure cache),
// run on the cube and its inverse for each of the three subgroup axes
// (UD, RL, FB via whole-cube rotations), keeping the shortest solution
// found. A bidirectional-BFS window pass post-optimises the sequence.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---- cubie model (corners URF UFL ULB UBR DFR DLF DBL DRB,
// ---- edges UR UF UL UB DR DF DL DB FR FL BL BR) ----
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLORS = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLORS = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
const CORNER_BY_COLORS = new Map(CORNER_COLORS.map((c, i) => [[...c].sort().join(''), i]));
const EDGE_BY_COLORS = new Map(EDGE_COLORS.map((c, i) => [[...c].sort().join(''), i]));

function toCubies(facelets) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    const fl = CORNER_FACELET[i];
    const colors = [facelets[fl[0]], facelets[fl[1]], facelets[fl[2]]];
    const cub = CORNER_BY_COLORS.get([...colors].sort().join(''));
    cp[i] = cub;
    co[i] = colors.indexOf(CORNER_COLORS[cub][0]);
  }
  for (let i = 0; i < 12; i++) {
    const fl = EDGE_FACELET[i];
    const colors = [facelets[fl[0]], facelets[fl[1]]];
    const cub = EDGE_BY_COLORS.get([...colors].sort().join(''));
    ep[i] = cub;
    eo[i] = colors[0] === EDGE_COLORS[cub][0] ? 0 : 1;
  }
  return [cp, co, ep, eo];
}

// Quarter turns for U, R, F, D, L, B in the cubie model above.
const QUARTER = {
  U: { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  R: { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  F: { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  D: { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  L: { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  B: { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
};

function compose(a, b) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { const f = b.cp[i]; cp[i] = a[0][f]; co[i] = (a[1][f] + b.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { const f = b.ep[i]; ep[i] = a[2][f]; eo[i] = (a[3][f] + b.eo[i]) % 2; }
  return [cp, co, ep, eo];
}
function applyMove(state, mv) { return compose(state, mv); }

// Move list ordered U D R L F B so opposite faces share an axis index.
const MFACES = ['U', 'D', 'R', 'L', 'F', 'B'];
const AXIS = [0, 0, 1, 1, 2, 2];
const MOVES = [];
for (let fi = 0; fi < 6; fi++) {
  const q = QUARTER[MFACES[fi]];
  let cur = [q.cp, q.co, q.ep, q.eo];
  for (let power = 1; power <= 3; power++) {
    if (power > 1) cur = applyMove(cur, q);
    MOVES.push({
      name: MFACES[fi] + (power === 1 ? '' : power === 2 ? '2' : "'"),
      face: fi, power, cp: cur[0], co: cur[1], ep: cur[2], eo: cur[3],
    });
  }
}
const P2 = [];
for (let mi = 0; mi < 18; mi++) { const m = MOVES[mi]; if (m.face < 2 || m.power === 2) P2.push(mi); }
const P2_FACE = P2.map((mi) => MOVES[mi].face);
const MOVE_FACE = new Int8Array(18);
const MOVE_CP = new Int8Array(18 * 8);
const MOVE_CO = new Int8Array(18 * 8);
const MOVE_EP = new Int8Array(18 * 12);
const MOVE_EO = new Int8Array(18 * 12);
for (let mi = 0; mi < 18; mi++) {
  MOVE_FACE[mi] = MOVES[mi].face;
  for (let i = 0; i < 8; i++) { MOVE_CP[mi * 8 + i] = MOVES[mi].cp[i]; MOVE_CO[mi * 8 + i] = MOVES[mi].co[i]; }
  for (let i = 0; i < 12; i++) { MOVE_EP[mi * 12 + i] = MOVES[mi].ep[i]; MOVE_EO[mi * 12 + i] = MOVES[mi].eo[i]; }
}
function invMoveIdx(mi) { const m = MOVES[mi]; return m.face * 3 + (m.power === 2 ? 1 : m.power === 1 ? 2 : 0); }

// Valid phase-1 moves per previous face (index prevFace + 1).
const VALID1 = [];
for (let pf = -1; pf < 6; pf++) {
  const list = [];
  for (let mi = 0; mi < 18; mi++) {
    const face = MOVE_FACE[mi];
    if (pf >= 0 && (face === pf || (AXIS[face] === AXIS[pf] && face < pf))) continue;
    list.push(mi);
  }
  VALID1.push(Int8Array.from(list));
}

// ---- coordinates ----
const COMB = [];
for (let n = 0; n < 13; n++) { COMB.push([]); for (let k = 0; k < 6; k++) COMB[n].push(k === 0 ? 1 : k > n ? 0 : (COMB[n - 1][k - 1] * n) / k); }
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

function twistCoord(co) { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + co[i]; return t; }
function twistDecode(t) { const co = new Array(8).fill(0); let s = 0; for (let i = 6; i >= 0; i--) { co[i] = t % 3; t = (t / 3) | 0; s += co[i]; } co[7] = (3 - (s % 3)) % 3; return co; }
function flipCoord(eo) { let f = 0; for (let i = 0; i < 11; i++) f = f * 2 + eo[i]; return f; }
function flipDecode(f) { const eo = new Array(12).fill(0); let s = 0; for (let i = 10; i >= 0; i--) { eo[i] = f % 2; f = (f / 2) | 0; s += eo[i]; } eo[11] = (2 - (s % 2)) % 2; return eo; }
function sliceCoord(ep) { let c = 0, k = 1; for (let i = 0; i < 12; i++) if (ep[i] >= 8) { c += COMB[i][k]; k++; } return c; }
function sliceDecode(c) {
  const pos = []; let rest = c;
  for (let k = 4; k >= 1; k--) { let p = 11; while (COMB[p][k] > rest) p--; pos.push(p); rest -= COMB[p][k]; }
  const set = new Set(pos); const ep = []; let sc = 8, ot = 0;
  for (let i = 0; i < 12; i++) ep.push(set.has(i) ? sc++ : ot++);
  return ep;
}
const SLICE_SOLVED = sliceCoord([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
function permRank(p, n) { let rank = 0; for (let i = 0; i < n; i++) { let c = 0; for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++; rank += c * FACT[n - 1 - i]; } return rank; }
function permUnrank(rank, n) {
  const avail = new Int8Array(n); for (let i = 0; i < n; i++) avail[i] = i;
  const p = new Array(n); let left = n;
  for (let i = n - 1; i >= 0; i--) { const idx = (rank / FACT[i]) | 0; rank %= FACT[i]; p[n - 1 - i] = avail[idx]; for (let j = idx; j < left - 1; j++) avail[j] = avail[j + 1]; left--; }
  return p;
}

// ---- move tables (flat) ----
const ID8 = [0, 1, 2, 3, 4, 5, 6, 7];
const ID12 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const ZERO8 = new Array(8).fill(0);
const ZERO12 = new Array(12).fill(0);

const TWIST_MOVE = new Uint16Array(2187 * 18);
for (let t = 0; t < 2187; t++) { const st = [ID8, twistDecode(t), ID12, ZERO12]; for (let mi = 0; mi < 18; mi++) TWIST_MOVE[t * 18 + mi] = twistCoord(applyMove(st, MOVES[mi])[1]); }
const FLIP_MOVE = new Uint16Array(2048 * 18);
for (let f = 0; f < 2048; f++) { const st = [ID8, ZERO8, ID12, flipDecode(f)]; for (let mi = 0; mi < 18; mi++) FLIP_MOVE[f * 18 + mi] = flipCoord(applyMove(st, MOVES[mi])[3]); }
const SLICE_MOVE = new Uint16Array(495 * 18);
for (let s = 0; s < 495; s++) { const st = [ID8, ZERO8, sliceDecode(s), ZERO12]; for (let mi = 0; mi < 18; mi++) SLICE_MOVE[s * 18 + mi] = sliceCoord(applyMove(st, MOVES[mi])[2]); }
const CORNER_MOVE = new Uint16Array(40320 * 10);
const UDEDGE_MOVE = new Uint16Array(40320 * 10);
const CORNER_PERM_MOVE = new Uint16Array(40320 * 18);
for (let r = 0; r < 40320; r++) {
  const p = permUnrank(r, 8); const np = new Array(8);
  for (let mi = 0; mi < 18; mi++) { const mv = MOVES[mi]; for (let i = 0; i < 8; i++) np[i] = p[mv.cp[i]]; CORNER_PERM_MOVE[r * 18 + mi] = permRank(np, 8); }
  for (let k = 0; k < 10; k++) { const mv = MOVES[P2[k]]; for (let i = 0; i < 8; i++) np[i] = p[mv.ep[i]]; UDEDGE_MOVE[r * 10 + k] = permRank(np, 8); CORNER_MOVE[r * 10 + k] = CORNER_PERM_MOVE[r * 18 + P2[k]]; }
}
const SLICEPERM_MOVE = new Uint8Array(24 * 10);
for (let r = 0; r < 24; r++) { const p = permUnrank(r, 4); for (let k = 0; k < 10; k++) { const mv = MOVES[P2[k]]; const nsp = new Array(4); for (let i = 0; i < 4; i++) nsp[i] = p[mv.ep[8 + i] - 8]; SLICEPERM_MOVE[r * 10 + k] = permRank(nsp, 4); } }

// ---- pruning tables (BFS from the solved coordinate pair) ----
function bfsPair(n1, n2, t1, t2, stride, moves, startKey) {
  const tab = new Uint8Array(n1 * n2).fill(255);
  const q = new Int32Array(n1 * n2);
  let qh = 0, qt = 0;
  tab[startKey] = 0; q[qt++] = startKey;
  while (qh < qt) {
    const cur = q[qh++]; const a = (cur / n2) | 0, b = cur % n2, d = tab[cur] + 1;
    const aBase = a * stride, bBase = b * stride;
    for (let mi = 0; mi < moves; mi++) { const nk = t1[aBase + mi] * n2 + t2[bBase + mi]; if (tab[nk] === 255) { tab[nk] = d; q[qt++] = nk; } }
  }
  return tab;
}
const PRUNE_TS = bfsPair(2187, 495, TWIST_MOVE, SLICE_MOVE, 18, 18, SLICE_SOLVED);
const PRUNE_FS = bfsPair(2048, 495, FLIP_MOVE, SLICE_MOVE, 18, 18, SLICE_SOLVED);
const PRUNE_TF = bfsPair(2187, 2048, TWIST_MOVE, FLIP_MOVE, 18, 18, 0);
const PRUNE_CS = bfsPair(40320, 24, CORNER_MOVE, SLICEPERM_MOVE, 10, 10, 0);
const PRUNE_US = bfsPair(40320, 24, UDEDGE_MOVE, SLICEPERM_MOVE, 10, 10, 0);
// Corner-permutation distance in the full move set: an admissible bound
// on the moves still needed from any state.
const CP_DIST = (() => {
  const tab = new Uint8Array(40320).fill(255);
  const q = new Int32Array(40320); let qh = 0, qt = 0;
  tab[0] = 0; q[qt++] = 0;
  while (qh < qt) { const cur = q[qh++], d = tab[cur] + 1, base = cur * 18; for (let mi = 0; mi < 18; mi++) { const nk = CORNER_PERM_MOVE[base + mi]; if (tab[nk] === 255) { tab[nk] = d; q[qt++] = nk; } } }
  return tab;
})();

function h1(tw, fl, sl) {
  let h = PRUNE_TS[tw * 495 + sl];
  const b = PRUNE_FS[fl * 495 + sl]; if (b > h) h = b;
  const c = PRUNE_TF[tw * 2048 + fl]; if (c > h) h = c;
  return h;
}
function h2(cp, ue, sp) { const a = PRUNE_CS[cp * 24 + sp], b = PRUNE_US[ue * 24 + sp]; return a > b ? a : b; }

// ---- search state ----
let nodes = 0, nodeLimit = 0, budgetOut = false, stopSearch = false;
let bestLen = 1e9, bestMoves = null;
let seedMode = false;

const path1 = new Int32Array(24);
const path2 = new Int32Array(24);
const cpRankAt = new Int32Array(24);
const succ1 = []; for (let d = 0; d < 24; d++) succ1.push(new Int32Array(18 * 5));
const succ2 = []; for (let d = 0; d < 24; d++) succ2.push(new Int32Array(10 * 4));
const moveIdx1 = []; for (let d = 0; d < 24; d++) moveIdx1.push(new Int32Array(18));
const moveIdx2 = []; for (let d = 0; d < 24; d++) moveIdx2.push(new Int32Array(10));

// Phase-2 failure cache (typed open-addressing hash): key -> largest
// depthLeft proven to have no solution. Valid across cubes.
const P2C_SIZE = 1 << 21;
const p2cKeys = new Float64Array(P2C_SIZE).fill(-1);
const p2cVals = new Int8Array(P2C_SIZE);
let p2cCount = 0;
function p2Key(cp, ue, sp, prevFace) { return ((cp * 40320 + ue) * 24 + sp) * 8 + (prevFace + 1); }
function p2cGet(key) {
  let h = (key % P2C_SIZE) | 0;
  while (true) {
    const k = p2cKeys[h];
    if (k === -1) return -1;
    if (k === key) return p2cVals[h];
    h = (h + 1) & (P2C_SIZE - 1);
  }
}
function p2cSet(key, val) {
  if (p2cCount > P2C_SIZE * 0.7) { p2cKeys.fill(-1); p2cCount = 0; }
  let h = (key % P2C_SIZE) | 0;
  while (true) {
    const k = p2cKeys[h];
    if (k === -1) { p2cKeys[h] = key; p2cVals[h] = val; p2cCount++; return; }
    if (k === key) { if (val > p2cVals[h]) p2cVals[h] = val; return; }
    h = (h + 1) & (P2C_SIZE - 1);
  }
}

// Bounded phase-2 DFS: finds any solution of length <= limit (children
// ordered by h2, so usually near-optimal), then retries one shorter.
// Failure at a limit proves no solution <= limit (admissible pruning),
// so the failure cache stays valid.
function phase2DfsBounded(cp, ue, sp, depthLeft, prevFace, depth) {
  if (cp === 0 && ue === 0 && sp === 0) return depth;
  if (depthLeft === 0) return -1;
  nodes++;
  if (nodes > nodeLimit) { budgetOut = true; return -1; }
  const key = p2Key(cp, ue, sp, prevFace);
  if (p2cGet(key) >= depthLeft) return -1;
  const sc = succ2[depth]; const midx = moveIdx2[depth];
  let cnt = 0; const dl1 = depthLeft - 1;
  const cpBase = cp * 10, ueBase = ue * 10, spBase = sp * 10;
  for (let k = 0; k < 10; k++) {
    const face = P2_FACE[k];
    if (prevFace >= 0 && (face === prevFace || (AXIS[face] === AXIS[prevFace] && face < prevFace))) continue;
    const ncp = CORNER_MOVE[cpBase + k], nue = UDEDGE_MOVE[ueBase + k], nsp = SLICEPERM_MOVE[spBase + k];
    const ha = PRUNE_CS[ncp * 24 + nsp], hb = PRUNE_US[nue * 24 + nsp];
    const hh = ha > hb ? ha : hb;
    if (hh > dl1) continue;
    let j = cnt++;
    while (j > 0 && sc[(j - 1) * 4] > hh) {
      sc[j * 4] = sc[(j - 1) * 4]; sc[j * 4 + 1] = sc[(j - 1) * 4 + 1]; sc[j * 4 + 2] = sc[(j - 1) * 4 + 2]; sc[j * 4 + 3] = sc[(j - 1) * 4 + 3];
      midx[j] = midx[j - 1]; j--;
    }
    sc[j * 4] = hh; sc[j * 4 + 1] = ncp; sc[j * 4 + 2] = nue; sc[j * 4 + 3] = nsp; midx[j] = k;
  }
  for (let j = 0; j < cnt; j++) {
    const k = midx[j];
    path2[depth] = P2[k];
    const r = phase2DfsBounded(sc[j * 4 + 1], sc[j * 4 + 2], sc[j * 4 + 3], dl1, P2_FACE[k], depth + 1);
    if (r >= 0) return r;
    if (budgetOut) return -1;
  }
  p2cSet(key, depthLeft);
  return -1;
}
function phase2SolveBounded(cp, ue, sp, limit) {
  if (cp === 0 && ue === 0 && sp === 0) return [];
  const start = h2(cp, ue, sp);
  if (start > limit) return null;
  let best = null;
  let lim = limit;
  for (let attempt = 0; attempt < 8; attempt++) {
    const r = phase2DfsBounded(cp, ue, sp, lim, -1, 0);
    if (r < 0) break;
    best = [];
    for (let i = 0; i < r; i++) best.push(path2[i]);
    if (r <= start) break;
    lim = r - 1;
    if (budgetOut) break;
  }
  return best;
}

const leafCp = new Int32Array(8), leafEp = new Int32Array(12);
const leafCp2 = new Int32Array(8), leafEp2 = new Int32Array(12);
let leafState = null;
function phase1Leaf(d1) {
  nodes += 2;
  if (nodes > nodeLimit) { budgetOut = true; return; }
  for (let i = 0; i < 8; i++) leafCp[i] = leafState[0][i];
  for (let i = 0; i < 12; i++) leafEp[i] = leafState[2][i];
  for (let k = 0; k < d1; k++) {
    const mi = path1[k]; const cpOff = mi * 8, epOff = mi * 12;
    for (let i = 0; i < 8; i++) leafCp2[i] = leafCp[MOVE_CP[cpOff + i]];
    for (let i = 0; i < 12; i++) leafEp2[i] = leafEp[MOVE_EP[epOff + i]];
    for (let i = 0; i < 8; i++) leafCp[i] = leafCp2[i];
    for (let i = 0; i < 12; i++) leafEp[i] = leafEp2[i];
  }
  const cp = cpRankAt[d1];
  const ue = permRank(leafEp, 8);
  let sp = 0;
  for (let i = 0; i < 4; i++) { let c = 0; for (let j = i + 1; j < 4; j++) if (leafEp[8 + j] < leafEp[8 + i]) c++; sp += c * FACT[3 - i]; }
  let limit = bestLen - 1 - d1;
  if (limit < 0) return;
  if (limit > 20) limit = 20;
  if (h2(cp, ue, sp) > limit) return;
  const sol2 = phase2SolveBounded(cp, ue, sp, limit);
  if (sol2) {
    const total = d1 + sol2.length;
    if (total < bestLen) {
      bestLen = total;
      bestMoves = [];
      for (let i = 0; i < d1; i++) bestMoves.push(path1[i]);
      for (const mi of sol2) bestMoves.push(mi);
      if (seedMode) stopSearch = true;
    }
  }
}

function phase1Dfs(tw, fl, sl, depthLeft, prevFace, depth, d1) {
  if (budgetOut || stopSearch) return;
  if (depthLeft === 0) { if (tw === 0 && fl === 0 && sl === SLICE_SOLVED) phase1Leaf(d1); return; }
  nodes++;
  if (nodes > nodeLimit) { budgetOut = true; return; }
  const bound = bestLen - 1;
  const dl1 = depthLeft - 1; const childDepth = depth + 1;
  const twBase = tw * 18, flBase = fl * 18, slBase = sl * 18, cpBase = cpRankAt[depth] * 18;
  const valid = VALID1[prevFace + 1];
  const sc = succ1[depth]; const midx = moveIdx1[depth];
  let cnt = 0;
  for (let vi = 0; vi < valid.length; vi++) {
    const mi = valid[vi];
    const ntw = TWIST_MOVE[twBase + mi], nfl = FLIP_MOVE[flBase + mi], nsl = SLICE_MOVE[slBase + mi];
    let hh = PRUNE_TS[ntw * 495 + nsl];
    const hb = PRUNE_FS[nfl * 495 + nsl]; if (hb > hh) hh = hb;
    if (hh > dl1) continue;
    const hc = PRUNE_TF[ntw * 2048 + nfl]; if (hc > hh) hh = hc;
    if (hh > dl1) continue;
    const ncpRank = CORNER_PERM_MOVE[cpBase + mi];
    let hTot = hh;
    const hcp = CP_DIST[ncpRank]; if (hcp > hTot) hTot = hcp;
    if (childDepth + hTot > bound) continue;
    let j = cnt++;
    while (j > 0 && sc[(j - 1) * 5] > hTot) {
      sc[j * 5] = sc[(j - 1) * 5]; sc[j * 5 + 1] = sc[(j - 1) * 5 + 1]; sc[j * 5 + 2] = sc[(j - 1) * 5 + 2]; sc[j * 5 + 3] = sc[(j - 1) * 5 + 3]; sc[j * 5 + 4] = sc[(j - 1) * 5 + 4];
      midx[j] = midx[j - 1]; j--;
    }
    sc[j * 5] = hTot; sc[j * 5 + 1] = ntw; sc[j * 5 + 2] = nfl; sc[j * 5 + 3] = nsl; sc[j * 5 + 4] = ncpRank; midx[j] = mi;
  }
  for (let j = 0; j < cnt; j++) {
    const mi = midx[j];
    cpRankAt[depth + 1] = sc[j * 5 + 4];
    path1[depth] = mi;
    phase1Dfs(sc[j * 5 + 1], sc[j * 5 + 2], sc[j * 5 + 3], dl1, MOVE_FACE[mi], depth + 1, d1);
    if (budgetOut || stopSearch) return;
  }
}

function runPhase1(state, d1) {
  leafState = state;
  cpRankAt[0] = permRank(state[0], 8);
  phase1Dfs(twistCoord(state[1]), flipCoord(state[3]), sliceCoord(state[2]), d1, -1, 0, d1);
}

// Branch-and-bound over phase-1 depths d1lo..d1max, two passes (the
// second pass reuses the tightened bound from the first).
function searchCube(state, limit, d1max, d1min) {
  nodeLimit = limit; budgetOut = false; stopSearch = false;
  const h = h1(twistCoord(state[1]), flipCoord(state[3]), sliceCoord(state[2]));
  const d1lo = d1min === undefined ? h : Math.max(h, d1min);
  for (let pass = 0; pass < 2; pass++) {
    const before = bestLen;
    for (let d1 = d1lo; d1 <= d1max; d1++) {
      if (d1 >= bestLen) break;
      runPhase1(state, d1);
      if (budgetOut || stopSearch) return;
    }
    if (bestLen >= before) break;
  }
}

function inverseState(state) {
  const [cp, co, ep, eo] = state;
  const icp = new Array(8), ico = new Array(8), iep = new Array(12), ieo = new Array(12);
  for (let i = 0; i < 8; i++) { icp[cp[i]] = i; ico[cp[i]] = (3 - co[i]) % 3; }
  for (let i = 0; i < 12; i++) { iep[ep[i]] = i; ieo[ep[i]] = eo[i]; }
  return [icp, ico, iep, ieo];
}
function invertMoves(moves) { const out = []; for (let i = moves.length - 1; i >= 0; i--) out.push(invMoveIdx(moves[i])); return out; }

// Merge same-face neighbours and canonicalise opposite-face pairs, which
// commute. Only ever shortens the sequence; the cube effect is unchanged.
function simplifyMoves(moves) {
  let seq = moves.map((mi) => [MOVE_FACE[mi], MOVES[mi].power]);
  let changed = true;
  while (changed) {
    changed = false;
    const out = [];
    for (const [f, p] of seq) {
      if (out.length && out[out.length - 1][0] === f) {
        const np = (out[out.length - 1][1] + p) % 4;
        if (np === 0) out.pop(); else out[out.length - 1][1] = np;
        changed = true;
      } else out.push([f, p]);
    }
    seq = out;
    for (let i = 0; i + 1 < seq.length; i++) {
      const a = seq[i], b = seq[i + 1];
      if (AXIS[a[0]] === AXIS[b[0]] && a[0] > b[0]) { seq[i] = b; seq[i + 1] = a; changed = true; }
    }
  }
  return seq.map(([f, p]) => f * 3 + (p - 1));
}

// ---- window shortening (bidirectional BFS on flat cubie states) ----
// Flat state: Int8Array(40): cp[0..7] co[8..15] ep[16..27] eo[28..39].
function toFlat(state) {
  const f = new Int8Array(40);
  for (let i = 0; i < 8; i++) { f[i] = state[0][i]; f[8 + i] = state[1][i]; }
  for (let i = 0; i < 12; i++) { f[16 + i] = state[2][i]; f[28 + i] = state[3][i]; }
  return f;
}
function applyFlat(st, mi) {
  const out = new Int8Array(40);
  const cOff = mi * 8, eOff = mi * 12;
  for (let i = 0; i < 8; i++) { const s = MOVE_CP[cOff + i]; out[i] = st[s]; out[8 + i] = (st[8 + s] + MOVE_CO[cOff + i]) % 3; }
  for (let i = 0; i < 12; i++) { const s = MOVE_EP[eOff + i]; out[16 + i] = st[16 + s]; out[28 + i] = (st[28 + s] + MOVE_EO[eOff + i]) & 1; }
  return out;
}
function flatKey(f) {
  let s = '';
  for (let i = 0; i < 40; i++) s += String.fromCharCode(f[i] + 1);
  return s;
}
let winBudget = 0;
function bfsSide(start, depth, backward) {
  const seen = new Map();
  seen.set(flatKey(start), { st: start, seq: [] });
  let frontier = [{ st: start, seq: [] }];
  for (let d = 0; d < depth; d++) {
    const next = [];
    for (const node of frontier) {
      const lastFace = backward ? (node.seq.length ? MOVE_FACE[node.seq[0]] : -1) : (node.seq.length ? MOVE_FACE[node.seq[node.seq.length - 1]] : -1);
      for (let mi = 0; mi < 18; mi++) {
        if (MOVE_FACE[mi] === lastFace) continue;
        if (winBudget-- <= 0) return seen;
        const nst = applyFlat(node.st, backward ? invMoveIdx(mi) : mi);
        const k = flatKey(nst);
        if (seen.has(k)) continue;
        const entry = { st: nst, seq: backward ? [mi, ...node.seq] : [...node.seq, mi] };
        seen.set(k, entry);
        next.push(entry);
      }
    }
    frontier = next;
    if (!frontier.length) break;
  }
  return seen;
}
function shortenWindow(fromSt, toSt, w) {
  const total = w - 1;
  const df = (total + 1) >> 1, db = total - df;
  const fwd = bfsSide(fromSt, df, false);
  if (winBudget <= 0) return null;
  const bwd = bfsSide(toSt, db, true);
  for (const [k, fe] of fwd) {
    const be = bwd.get(k);
    if (be && fe.seq.length + be.seq.length === total) return [...fe.seq, ...be.seq];
  }
  return null;
}
function windowOptimize(state, moves) {
  let cur = simplifyMoves(moves);
  winBudget = 600000;
  const startFlat = toFlat(state);
  for (let pass = 0; pass < 2; pass++) {
    let improved = false;
    for (let w = 7; w >= 5 && winBudget > 0; w--) {
      let states = [startFlat];
      for (const mi of cur) states.push(applyFlat(states[states.length - 1], mi));
      for (let i = 0; i + w <= cur.length && winBudget > 0; i++) {
        const rep = shortenWindow(states[i], states[i + w], w);
        if (rep && rep.length < w) {
          cur = simplifyMoves([...cur.slice(0, i), ...rep, ...cur.slice(i + w)]);
          improved = true;
          states = [startFlat];
          for (const mi of cur) states.push(applyFlat(states[states.length - 1], mi));
          i = -1;
        }
      }
    }
    if (!improved) break;
  }
  return cur;
}

function verifySolves(state, moves) {
  let st = state;
  for (const mi of moves) st = applyMove(st, MOVES[mi]);
  for (let i = 0; i < 8; i++) if (st[0][i] !== i || st[1][i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (st[2][i] !== i || st[3][i] !== 0) return false;
  return true;
}

// ---- whole-cube rotations (multi-axis two-phase) ----
// Sticker geometry in kit facelet order (U R F D L B, row-major per face).
const STICKER_POS = [];
const STICKER_NOR = [];
{
  const add = (p, n) => { STICKER_POS.push(p); STICKER_NOR.push(n); };
  for (let z = -1; z <= 1; z++) for (let x = -1; x <= 1; x++) add([x, 1, z], [0, 1, 0]);
  for (let y = 1; y >= -1; y--) for (let z = 1; z >= -1; z--) add([1, y, z], [1, 0, 0]);
  for (let y = 1; y >= -1; y--) for (let x = -1; x <= 1; x++) add([x, y, 1], [0, 0, 1]);
  for (let z = 1; z >= -1; z--) for (let x = -1; x <= 1; x++) add([x, -1, z], [0, -1, 0]);
  for (let y = 1; y >= -1; y--) for (let z = -1; z <= 1; z++) add([-1, y, z], [-1, 0, 0]);
  for (let y = 1; y >= -1; y--) for (let x = 1; x >= -1; x--) add([x, y, -1], [0, 0, -1]);
}
const FACE_OF_NORMAL = new Map([['0,1,0', 'U'], ['1,0,0', 'R'], ['0,0,1', 'F'], ['0,-1,0', 'D'], ['-1,0,0', 'L'], ['0,0,-1', 'B']]);
const NORMAL_OF_FACE = { U: [0, 1, 0], R: [1, 0, 0], F: [0, 0, 1], D: [0, -1, 0], L: [-1, 0, 0], B: [0, 0, -1] };
function makeRotation(rotFn) {
  const idx = new Map();
  for (let i = 0; i < 54; i++) idx.set(STICKER_POS[i].join(',') + '|' + STICKER_NOR[i].join(','), i);
  const perm = new Array(54); // new[j] = old[perm[j]]
  for (let i = 0; i < 54; i++) {
    const p = rotFn(STICKER_POS[i]), n = rotFn(STICKER_NOR[i]);
    perm[idx.get(p.join(',') + '|' + n.join(','))] = i;
  }
  const relabel = {}; // letter -> letter after rotation (centres restored)
  const faceBack = {}; // transformed move face -> original move face
  for (const f of ['U', 'R', 'F', 'D', 'L', 'B']) relabel[f] = FACE_OF_NORMAL.get(rotFn(NORMAL_OF_FACE[f]).join(','));
  for (const f of ['U', 'R', 'F', 'D', 'L', 'B']) faceBack[relabel[f]] = f;
  return { perm, relabel, faceBack };
}
const ROTATIONS = [
  null, // UD axis (identity)
  makeRotation(([x, y, z]) => [-y, x, z]), // UD -> RL axis
  makeRotation(([x, y, z]) => [x, -z, y]), // UD -> FB axis
];
function transformFacelets(facelets, rot) {
  if (!rot) return facelets;
  const out = new Array(54);
  for (let j = 0; j < 54; j++) out[j] = rot.relabel[facelets[rot.perm[j]]];
  return out.join('');
}
function mapMovesBack(moves, rot) {
  if (!rot) return moves;
  return moves.map((mi) => {
    const m = MOVES[mi];
    const origFace = MFACES.indexOf(rot.faceBack[MFACES[m.face]]);
    return origFace * 3 + (m.power - 1);
  });
}

function solveState(state, budget, facelets) {
  nodes = 0;
  let chosen = null;
  let chosenLen = 1e9;
  const axisCaps = [0.22, 0.44, 0.64, 0.82, 0.92, 1.0];
  let stage = 0;
  for (let axis = 0; axis < 3; axis++) {
    const rot = ROTATIONS[axis];
    const stT = axis === 0 ? state : toCubies(transformFacelets(facelets, rot));
    for (let invFlag = 0; invFlag < 2; invFlag++) {
      const cap = (budget * axisCaps[stage]) | 0;
      stage++;
      if (nodes >= budget) break;
      bestLen = chosen ? chosenLen : 22;
      bestMoves = null;
      seedMode = !chosen;
      const st = invFlag ? inverseState(stT) : stT;
      searchCube(st, cap, 12);
      seedMode = false;
      if (bestMoves) {
        let cand = invFlag ? invertMoves(bestMoves) : [...bestMoves];
        cand = simplifyMoves(mapMovesBack(cand, rot));
        if (cand.length < chosenLen && verifySolves(state, cand)) { chosen = cand; chosenLen = cand.length; }
      }
    }
    if (nodes >= budget) break;
  }
  // Deep phase-1 stage (d1 = 13), each axis/direction capped to an
  // equal slice of the remaining budget.
  if (chosen && nodes < budget) {
    let deepStage = 0;
    for (let axis = 0; axis < 3 && nodes < budget; axis++) {
      const rot = ROTATIONS[axis];
      const stT = axis === 0 ? state : toCubies(transformFacelets(facelets, rot));
      for (let invFlag = 0; invFlag < 2 && nodes < budget; invFlag++) {
        bestLen = chosenLen;
        bestMoves = null;
        seedMode = false;
        const st = invFlag ? inverseState(stT) : stT;
        const sliceCap = nodes + Math.max(200000, ((budget - nodes) / (6 - deepStage)) | 0);
        deepStage++;
        searchCube(st, Math.min(sliceCap, budget), 13, 13);
        if (bestMoves) {
          let cand = invFlag ? invertMoves(bestMoves) : [...bestMoves];
          cand = simplifyMoves(mapMovesBack(cand, rot));
          if (cand.length < chosenLen && verifySolves(state, cand)) { chosen = cand; chosenLen = cand.length; }
        }
      }
    }
  }
  if (!chosen) return null;
  const opt = windowOptimize(state, chosen);
  if (opt.length < chosen.length && verifySolves(state, opt)) chosen = opt;
  return verifySolves(state, chosen) ? chosen : null;
}

function solveFacelets(facelets, budget) {
  const state = toCubies(facelets);
  let sol = solveState(state, budget, facelets);
  if (!sol) sol = solveState(state, budget * 6, facelets);
  return sol ? sol.map((i) => MOVES[i].name) : null;
}

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const ids = readdirSync(INPUT_DIR).sort();
const BUDGET_PER_CUBE = 6500000;
for (const id of ids) {
  const text = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8');
  const m = text.match(/[URFDLB]{54}/);
  const sol = m ? solveFacelets(m[0], BUDGET_PER_CUBE) : null;
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), sol ? sol.join(' ') + '\n' : '\n');
}
