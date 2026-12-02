// Rubik's Cube solver: optimal-bounded Kociemba two-phase search.
// Reads /input/<id>/cube.txt (54 facelets, U R F D L B order), writes
// /output/<id>/solution.txt. Deterministic: node budgets, never the clock.
//
// Strategy: seed a solution with an improving two-phase search, then spend
// the remaining node budget proving or finding strictly shorter totals
// (T = best-1, best-2, ...). Phase 1 uses twist/slice, flip/slice and
// twist/flip pruning tables; phase 2 is solved optimally for its bound
// with corner/slice-perm and UD-edge/slice-perm pruning tables. The cube
// and its inverse are both searched; the shorter result wins.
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
  // state a ([cp, co, ep, eo]) after applying move b ({cp, co, ep, eo})
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { const f = b.cp[i]; cp[i] = a[0][f]; co[i] = (a[1][f] + b.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { const f = b.ep[i]; ep[i] = a[2][f]; eo[i] = (a[3][f] + b.eo[i]) % 2; }
  return [cp, co, ep, eo];
}
function applyMove(state, mv) {
  return compose(state, { cp: mv.cp, co: mv.co, ep: mv.ep, eo: mv.eo });
}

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
for (let mi = 0; mi < 18; mi++) {
  const m = MOVES[mi];
  if (m.face < 2 || m.power === 2) P2.push(mi);
}
const P2_FACE = P2.map((mi) => MOVES[mi].face);
const MOVE_FACE = new Int8Array(18);
const MOVE_CP = new Int8Array(18 * 8);
const MOVE_EP = new Int8Array(18 * 12);
for (let mi = 0; mi < 18; mi++) {
  MOVE_FACE[mi] = MOVES[mi].face;
  for (let i = 0; i < 8; i++) MOVE_CP[mi * 8 + i] = MOVES[mi].cp[i];
  for (let i = 0; i < 12; i++) MOVE_EP[mi * 12 + i] = MOVES[mi].ep[i];
}

// ---- coordinates ----
const COMB = [];
for (let n = 0; n < 13; n++) { COMB.push([]); for (let k = 0; k < 6; k++) COMB[n].push(k === 0 ? 1 : k > n ? 0 : (COMB[n - 1][k - 1] * n) / k); }
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

function twistCoord(co) { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + co[i]; return t; }
function twistDecode(t) {
  const co = new Array(8).fill(0); let s = 0;
  for (let i = 6; i >= 0; i--) { co[i] = t % 3; t = (t / 3) | 0; s += co[i]; }
  co[7] = (3 - (s % 3)) % 3; return co;
}
function flipCoord(eo) { let f = 0; for (let i = 0; i < 11; i++) f = f * 2 + eo[i]; return f; }
function flipDecode(f) {
  const eo = new Array(12).fill(0); let s = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = f % 2; f = (f / 2) | 0; s += eo[i]; }
  eo[11] = (2 - (s % 2)) % 2; return eo;
}
function sliceCoord(ep) {
  let c = 0, k = 1;
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) { c += COMB[i][k]; k++; }
  return c;
}
function sliceDecode(c) {
  const pos = [];
  let rest = c;
  for (let k = 4; k >= 1; k--) {
    let p = 11;
    while (COMB[p][k] > rest) p--;
    pos.push(p); rest -= COMB[p][k];
  }
  const set = new Set(pos);
  const ep = []; let sc = 8, ot = 0;
  for (let i = 0; i < 12; i++) ep.push(set.has(i) ? sc++ : ot++);
  return ep;
}
const SLICE_SOLVED = sliceCoord([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
function permRank(p, n) {
  let rank = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    rank += c * FACT[n - 1 - i];
  }
  return rank;
}
function permUnrank(rank, n) {
  const avail = new Int8Array(n);
  for (let i = 0; i < n; i++) avail[i] = i;
  const p = new Array(n);
  let left = n;
  for (let i = n - 1; i >= 0; i--) {
    const idx = (rank / FACT[i]) | 0;
    rank %= FACT[i];
    p[n - 1 - i] = avail[idx];
    for (let j = idx; j < left - 1; j++) avail[j] = avail[j + 1];
    left--;
  }
  return p;
}

// ---- move tables (flat) ----
const ID8 = [0, 1, 2, 3, 4, 5, 6, 7];
const ID12 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const ZERO8 = new Array(8).fill(0);
const ZERO12 = new Array(12).fill(0);

const TWIST_MOVE = new Uint16Array(2187 * 18);
for (let t = 0; t < 2187; t++) {
  const st = [ID8, twistDecode(t), ID12, ZERO12];
  for (let mi = 0; mi < 18; mi++) TWIST_MOVE[t * 18 + mi] = twistCoord(applyMove(st, MOVES[mi])[1]);
}
const FLIP_MOVE = new Uint16Array(2048 * 18);
for (let f = 0; f < 2048; f++) {
  const st = [ID8, ZERO8, ID12, flipDecode(f)];
  for (let mi = 0; mi < 18; mi++) FLIP_MOVE[f * 18 + mi] = flipCoord(applyMove(st, MOVES[mi])[3]);
}
const SLICE_MOVE = new Uint16Array(495 * 18);
for (let s = 0; s < 495; s++) {
  const st = [ID8, ZERO8, sliceDecode(s), ZERO12];
  for (let mi = 0; mi < 18; mi++) SLICE_MOVE[s * 18 + mi] = sliceCoord(applyMove(st, MOVES[mi])[2]);
}
const CORNER_MOVE = new Uint16Array(40320 * 10);
const UDEDGE_MOVE = new Uint16Array(40320 * 10);
const CORNER_PERM_MOVE = new Uint16Array(40320 * 18);
for (let r = 0; r < 40320; r++) {
  const p = permUnrank(r, 8);
  const np = new Array(8);
  for (let mi = 0; mi < 18; mi++) {
    const mv = MOVES[mi];
    for (let i = 0; i < 8; i++) np[i] = p[mv.cp[i]];
    CORNER_PERM_MOVE[r * 18 + mi] = permRank(np, 8);
  }
  for (let k = 0; k < 10; k++) {
    const mv = MOVES[P2[k]];
    for (let i = 0; i < 8; i++) np[i] = p[mv.ep[i]];
    UDEDGE_MOVE[r * 10 + k] = permRank(np, 8);
    CORNER_MOVE[r * 10 + k] = CORNER_PERM_MOVE[r * 18 + P2[k]];
  }
}
const SLICEPERM_MOVE = new Uint8Array(24 * 10);
for (let r = 0; r < 24; r++) {
  const p = permUnrank(r, 4);
  for (let k = 0; k < 10; k++) {
    const mv = MOVES[P2[k]];
    const nsp = new Array(4);
    for (let i = 0; i < 4; i++) nsp[i] = p[mv.ep[8 + i] - 8];
    SLICEPERM_MOVE[r * 10 + k] = permRank(nsp, 4);
  }
}

// ---- pruning tables (BFS from the solved coordinate pair) ----
function bfsPair(n1, n2, t1, t2, stride, moves, startKey) {
  const tab = new Uint8Array(n1 * n2).fill(255);
  const q = new Int32Array(n1 * n2);
  let qh = 0, qt = 0;
  tab[startKey] = 0;
  q[qt++] = startKey;
  while (qh < qt) {
    const cur = q[qh++];
    const a = (cur / n2) | 0, b = cur % n2, d = tab[cur] + 1;
    const aBase = a * stride, bBase = b * stride;
    for (let mi = 0; mi < moves; mi++) {
      const nk = t1[aBase + mi] * n2 + t2[bBase + mi];
      if (tab[nk] === 255) { tab[nk] = d; q[qt++] = nk; }
    }
  }
  return tab;
}
const PRUNE_TS = bfsPair(2187, 495, TWIST_MOVE, SLICE_MOVE, 18, 18, SLICE_SOLVED);
const PRUNE_FS = bfsPair(2048, 495, FLIP_MOVE, SLICE_MOVE, 18, 18, SLICE_SOLVED);
const PRUNE_CS = bfsPair(40320, 24, CORNER_MOVE, SLICEPERM_MOVE, 10, 10, 0);
const PRUNE_US = bfsPair(40320, 24, UDEDGE_MOVE, SLICEPERM_MOVE, 10, 10, 0);

function h1(tw, fl, sl) {
  const a = PRUNE_TS[tw * 495 + sl];
  const b = PRUNE_FS[fl * 495 + sl];
  return a > b ? a : b;
}

// Corner-permutation distance in the full move set: an admissible bound on
// the moves still needed from any state (solving the cube solves corners).
const CP_DIST = (() => {
  const tab = new Uint8Array(40320).fill(255);
  const q = new Int32Array(40320);
  let qh = 0, qt = 0;
  tab[0] = 0; q[qt++] = 0;
  while (qh < qt) {
    const cur = q[qh++], d = tab[cur] + 1, base = cur * 18;
    for (let mi = 0; mi < 18; mi++) {
      const nk = CORNER_PERM_MOVE[base + mi];
      if (tab[nk] === 255) { tab[nk] = d; q[qt++] = nk; }
    }
  }
  return tab;
})();

function h2(cp, ue, sp) {
  const a = PRUNE_CS[cp * 24 + sp];
  const b = PRUNE_US[ue * 24 + sp];
  return a > b ? a : b;
}

// ---- search ----
let nodes = 0;
let nodeLimit = 0;
let budgetOut = false;

const path1 = new Int32Array(24);
const path2 = new Int32Array(24);
const succ1 = [];
for (let d = 0; d < 24; d++) succ1.push(new Int32Array(18 * 5));
const succ2 = [];
for (let d = 0; d < 24; d++) succ2.push(new Int32Array(10 * 4));

const moveIdx2 = [];
for (let d = 0; d < 24; d++) moveIdx2.push(new Int32Array(10));
const moveIdx1 = [];
for (let d = 0; d < 24; d++) moveIdx1.push(new Int32Array(18));

function phase2DfsExact(cp, ue, sp, depthLeft, prevFace, depth) {
  if (depthLeft === 0) return cp === 0 && ue === 0 && sp === 0;
  nodes++;
  if (nodes > nodeLimit) { budgetOut = true; return false; }
  const sc = succ2[depth];
  const midx = moveIdx2[depth];
  let cnt = 0;
  const dl1 = depthLeft - 1;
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
      sc[j * 4] = sc[(j - 1) * 4]; sc[j * 4 + 1] = sc[(j - 1) * 4 + 1];
      sc[j * 4 + 2] = sc[(j - 1) * 4 + 2]; sc[j * 4 + 3] = sc[(j - 1) * 4 + 3];
      midx[j] = midx[j - 1];
      j--;
    }
    sc[j * 4] = hh; sc[j * 4 + 1] = ncp; sc[j * 4 + 2] = nue; sc[j * 4 + 3] = nsp;
    midx[j] = k;
  }
  for (let j = 0; j < cnt; j++) {
    const k = midx[j];
    path2[depth] = P2[k];
    if (phase2DfsExact(sc[j * 4 + 1], sc[j * 4 + 2], sc[j * 4 + 3], dl1, P2_FACE[k], depth + 1)) return true;
    if (budgetOut) return false;
  }
  return false;
}
function phase2Solve(cp, ue, sp, limit) {
  if (cp === 0 && ue === 0 && sp === 0) return [];
  const start = h2(cp, ue, sp);
  if (start > limit) return null;
  for (let d = start; d <= limit; d++) {
    if (phase2DfsExact(cp, ue, sp, d, -1, 0)) {
      const out = [];
      for (let i = 0; i < d; i++) out.push(path2[i]);
      return out;
    }
    if (budgetOut) return null;
  }
  return null;
}

let bestLen = 1e9;
let bestMoves = null;
let searchTarget = 0; // when >0, only totals <= searchTarget count

const leafCp = new Int32Array(8), leafEp = new Int32Array(12);
const leafCp2 = new Int32Array(8), leafEp2 = new Int32Array(12);
let leafState = null;
function phase1Leaf(d1) {
  nodes += 4;
  if (nodes > nodeLimit) { budgetOut = true; return; }
  for (let i = 0; i < 8; i++) leafCp[i] = leafState[0][i];
  for (let i = 0; i < 12; i++) leafEp[i] = leafState[2][i];
  for (let k = 0; k < d1; k++) {
    const mi = path1[k];
    const cpOff = mi * 8, epOff = mi * 12;
    for (let i = 0; i < 8; i++) leafCp2[i] = leafCp[MOVE_CP[cpOff + i]];
    for (let i = 0; i < 12; i++) leafEp2[i] = leafEp[MOVE_EP[epOff + i]];
    for (let i = 0; i < 8; i++) leafCp[i] = leafCp2[i];
    for (let i = 0; i < 12; i++) leafEp[i] = leafEp2[i];
  }
  const cpA = leafCp, epA = leafEp;
  const cp = permRank(cpA, 8);
  const ue = permRank(epA, 8);
  let sp = 0;
  for (let i = 0; i < 4; i++) {
    let c = 0;
    for (let j = i + 1; j < 4; j++) if (epA[8 + j] < epA[8 + i]) c++;
    sp += c * FACT[3 - i];
  }
  let limit = (searchTarget > 0 ? searchTarget : bestLen - 1) - d1;
  if (limit < 0) return;
  if (limit > 20) limit = 20; // phase-2 diameter bound; also caps DFS depth
  const lbA = PRUNE_CS[cp * 24 + sp], lbB = PRUNE_US[ue * 24 + sp];
  if ((lbA > lbB ? lbA : lbB) > limit) return;
  const sol2 = phase2Solve(cp, ue, sp, limit);
  if (sol2) {
    const total = d1 + sol2.length;
    if (total < bestLen) {
      bestLen = total;
      bestMoves = [];
      for (let i = 0; i < d1; i++) bestMoves.push(path1[i]);
      for (const mi of sol2) bestMoves.push(mi);
    }
  }
}

// Admissible-bound coordinates maintained along the phase-1 path.
const cpRankAt = new Int32Array(24);

function phase1Dfs(tw, fl, sl, depthLeft, prevFace, depth, d1) {
  if (budgetOut) return;
  if (depthLeft === 0) {
    if (tw === 0 && fl === 0 && sl === SLICE_SOLVED) phase1Leaf(d1);
    return;
  }
  nodes++;
  if (nodes > nodeLimit) { budgetOut = true; return; }
  const bound = searchTarget > 0 ? searchTarget : bestLen - 1;
  const sc = succ1[depth];
  const midx = moveIdx1[depth];
  let cnt = 0;
  const dl1 = depthLeft - 1;
  const twBase = tw * 18, flBase = fl * 18, slBase = sl * 18;
  const cpBase = cpRankAt[depth] * 18;
  const childDepth = depth + 1;
  for (let mi = 0; mi < 18; mi++) {
    const face = MOVE_FACE[mi];
    if (prevFace >= 0 && (face === prevFace || (AXIS[face] === AXIS[prevFace] && face < prevFace))) continue;
    const ntw = TWIST_MOVE[twBase + mi], nfl = FLIP_MOVE[flBase + mi], nsl = SLICE_MOVE[slBase + mi];
    const ha = PRUNE_TS[ntw * 495 + nsl], hb = PRUNE_FS[nfl * 495 + nsl];
    const hh = ha > hb ? ha : hb;
    if (hh > dl1) continue;
    if (childDepth + hh > bound) continue;
    const ncpRank = 0;
    let j = cnt++;
    while (j > 0 && sc[(j - 1) * 5] > hh) {
      sc[j * 5] = sc[(j - 1) * 5]; sc[j * 5 + 1] = sc[(j - 1) * 5 + 1];
      sc[j * 5 + 2] = sc[(j - 1) * 5 + 2]; sc[j * 5 + 3] = sc[(j - 1) * 5 + 3];
      sc[j * 5 + 4] = sc[(j - 1) * 5 + 4];
      midx[j] = midx[j - 1];
      j--;
    }
    sc[j * 5] = hh; sc[j * 5 + 1] = ntw; sc[j * 5 + 2] = nfl; sc[j * 5 + 3] = nsl; sc[j * 5 + 4] = ncpRank;
    midx[j] = mi;
  }
  for (let j = 0; j < cnt; j++) {
    const mi = midx[j];
    cpRankAt[depth + 1] = sc[j * 5 + 4];
    path1[depth] = mi;
    phase1Dfs(sc[j * 5 + 1], sc[j * 5 + 2], sc[j * 5 + 3], dl1, MOVE_FACE[mi], depth + 1, d1);
    if (budgetOut) return;
  }
}

function runPhase1(state, d1) {
  leafState = state;
  cpRankAt[0] = permRank(state[0], 8);
  const tw = twistCoord(state[1]), fl = flipCoord(state[3]), sl = sliceCoord(state[2]);
  phase1Dfs(tw, fl, sl, d1, -1, 0, d1);
}


function seedSearch(state, limit, d1max) {
  nodeLimit = limit;
  budgetOut = false;
  searchTarget = 0;
  const tw = twistCoord(state[1]), fl = flipCoord(state[3]), sl = sliceCoord(state[2]);
  const h = h1(tw, fl, sl);
  for (let d1 = h; d1 <= d1max; d1++) {
    if (d1 >= bestLen) break;
    runPhase1(state, d1);
    if (budgetOut) break;
  }
}

function inverseState(state) {
  const [cp, co, ep, eo] = state;
  const icp = new Array(8), ico = new Array(8), iep = new Array(12), ieo = new Array(12);
  for (let i = 0; i < 8; i++) { icp[cp[i]] = i; ico[cp[i]] = (3 - co[i]) % 3; }
  for (let i = 0; i < 12; i++) { iep[ep[i]] = i; ieo[ep[i]] = eo[i]; }
  return [icp, ico, iep, ieo];
}
function invertMoves(moves) {
  const out = [];
  for (let i = moves.length - 1; i >= 0; i--) {
    const m = MOVES[moves[i]];
    out.push(m.face * 3 + (m.power === 2 ? 1 : m.power === 1 ? 2 : 0));
  }
  return out;
}

function solveState(state, budget) {
  bestLen = 1e9;
  bestMoves = null;
  nodes = 0;
  const inv = inverseState(state);
  // Branch-and-bound on the cube, then on its inverse against the same bound.
  seedSearch(state, (budget * 0.85) | 0, 18);
  const directMoves = bestMoves ? [...bestMoves] : null;
  const directLen = bestLen;
  bestMoves = null;
  seedSearch(inv, budget, 18);
  if (bestMoves) {
    const cand = invertMoves(bestMoves);
    if (cand.length < directLen) { bestMoves = cand; bestLen = cand.length; return bestMoves; }
  }
  bestMoves = directMoves;
  bestLen = directLen;
  return bestMoves;
}

// Merge same-face neighbours (the phase-1/phase-2 boundary can create
// them) and canonicalise opposite-face pairs, which commute. Only ever
// shortens the sequence; the cube effect is unchanged.
function simplifyMoves(moves) {
  let seq = moves.map((mi) => [MOVE_FACE[mi], MOVES[mi].power]);
  let changed = true;
  while (changed) {
    changed = false;
    const out = [];
    for (const [f, p] of seq) {
      if (out.length && out[out.length - 1][0] === f) {
        const np = (out[out.length - 1][1] + p) % 4;
        if (np === 0) out.pop();
        else out[out.length - 1][1] = np;
        changed = true;
      } else out.push([f, p]);
    }
    seq = out;
    for (let i = 0; i + 1 < seq.length; i++) {
      const a = seq[i], b = seq[i + 1];
      if (AXIS[a[0]] === AXIS[b[0]] && a[0] > b[0]) {
        seq[i] = b;
        seq[i + 1] = a;
        changed = true;
      }
    }
  }
  return seq.map(([f, p]) => f * 3 + (p - 1));
}

function solveFacelets(facelets, budget) {
  const state = toCubies(facelets);
  let sol = solveState(state, budget);
  if (!sol) sol = solveState(state, budget * 8);
  if (!sol) sol = solveState(state, budget * 64);
  return sol ? simplifyMoves(sol).map((i) => MOVES[i].name) : null;
}

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const ids = readdirSync(INPUT_DIR).sort();
const BUDGET_PER_CUBE = 1600000;
for (const id of ids) {
  const text = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8');
  const m = text.match(/[URFDLB]{54}/);
  const sol = m ? solveFacelets(m[0], BUDGET_PER_CUBE) : null;
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), sol ? sol.join(' ') + '\n' : '\n');
}
