// Rubik's Cube solver: Kociemba two-phase search in plain JavaScript.
// Reads /input/<id>/cube.txt (54 facelets, U R F D L B order), writes
// /output/<id>/solution.txt. Deterministic: node budgets, never the clock.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = ['U', 'R', 'F', 'D', 'L', 'B'];
const NORMAL = { U: [0, 1, 0], R: [1, 0, 0], F: [0, 0, 1], D: [0, -1, 0], L: [-1, 0, 0], B: [0, 0, -1] };
const STICKERS = [];
for (let z = -1; z <= 1; z++) for (let x = -1; x <= 1; x++) STICKERS.push([[x, 1, z], NORMAL.U]);
for (let y = 1; y >= -1; y--) for (let z = 1; z >= -1; z--) STICKERS.push([[1, y, z], NORMAL.R]);
for (let y = 1; y >= -1; y--) for (let x = -1; x <= 1; x++) STICKERS.push([[x, y, 1], NORMAL.F]);
for (let z = 1; z >= -1; z--) for (let x = -1; x <= 1; x++) STICKERS.push([[x, -1, z], NORMAL.D]);
for (let y = 1; y >= -1; y--) for (let z = -1; z <= 1; z++) STICKERS.push([[-1, y, z], NORMAL.L]);
for (let y = 1; y >= -1; y--) for (let x = 1; x >= -1; x--) STICKERS.push([[x, y, -1], NORMAL.B]);
const SIDX = new Map(STICKERS.map((s, i) => [s[0].join(',') + '|' + s[1].join(','), i]));
const SOLVED = FACES.map((f) => f.repeat(9)).join('');
function rot(face, v) {
  const [x, y, z] = v;
  if (face === 'U') return [-z, y, x];
  if (face === 'D') return [z, y, -x];
  if (face === 'R') return [x, z, -y];
  if (face === 'L') return [x, -z, y];
  if (face === 'F') return [y, -x, z];
  return [-y, x, z];
}
function inLayer(face, p) {
  return { U: p[1] === 1, D: p[1] === -1, R: p[0] === 1, L: p[0] === -1, F: p[2] === 1, B: p[2] === -1 }[face];
}
function stickerPerm(face) {
  const src = Array.from({ length: 54 }, (_, i) => i);
  STICKERS.forEach(([pos, nor], i) => {
    if (inLayer(face, pos)) src[SIDX.get(rot(face, pos).join(',') + '|' + rot(face, nor).join(','))] = i;
  });
  return src;
}
const SPERM = Object.fromEntries(FACES.map((f) => [f, stickerPerm(f)]));
function applySticker(state, face, power = 1) {
  let s = state;
  for (let k = 0; k < power % 4; k++) s = SPERM[face].map((i) => s[i]);
  return s;
}
const CORNERS = [
  [[1, 1, 1], ['U', 'R', 'F']], [[-1, 1, 1], ['U', 'F', 'L']], [[-1, 1, -1], ['U', 'L', 'B']], [[1, 1, -1], ['U', 'B', 'R']],
  [[1, -1, 1], ['D', 'F', 'R']], [[-1, -1, 1], ['D', 'L', 'F']], [[-1, -1, -1], ['D', 'B', 'L']], [[1, -1, -1], ['D', 'R', 'B']],
];
const EDGES = [
  [[1, 1, 0], ['U', 'R']], [[0, 1, 1], ['U', 'F']], [[-1, 1, 0], ['U', 'L']], [[0, 1, -1], ['U', 'B']],
  [[1, -1, 0], ['D', 'R']], [[0, -1, 1], ['D', 'F']], [[-1, -1, 0], ['D', 'L']], [[0, -1, -1], ['D', 'B']],
  [[1, 0, 1], ['F', 'R']], [[-1, 0, 1], ['F', 'L']], [[-1, 0, -1], ['B', 'L']], [[1, 0, -1], ['B', 'R']],
];
const fi = (pos, face) => SIDX.get(pos.join(',') + '|' + NORMAL[face].join(','));
const CFL = CORNERS.map(([p, fs]) => fs.map((f) => fi(p, f)));
const EFL = EDGES.map(([p, fs]) => fs.map((f) => fi(p, f)));
const CHOME = CORNERS.map((c) => c[1]);
const EHOME = EDGES.map((e) => e[1]);
const CBY = new Map(CHOME.map((h, i) => [[...h].sort().join(''), i]));
const EBY = new Map(EHOME.map((h, i) => [[...h].sort().join(''), i]));
function toCubies(facelets) {
  const cp = [], co = [], ep = [], eo = [];
  CFL.forEach((fl) => {
    const colors = fl.map((j) => facelets[j]);
    const cub = CBY.get([...colors].sort().join(''));
    cp.push(cub); co.push(colors.indexOf(CHOME[cub][0]));
  });
  EFL.forEach((fl) => {
    const colors = fl.map((j) => facelets[j]);
    const cub = EBY.get([...colors].sort().join(''));
    ep.push(cub); eo.push(colors[0] === EHOME[cub][0] ? 0 : 1);
  });
  return [cp, co, ep, eo];
}
const BASIC = Object.fromEntries(FACES.map((f) => [f, toCubies(applySticker(SOLVED.split(''), f).join(''))]));
function applyCubie(state, mv) {
  const [cp, co, ep, eo] = state; const [mp, mco, mep, meo] = mv;
  return [mp.map((i) => cp[i]), mp.map((i, k) => (co[i] + mco[k]) % 3), mep.map((i) => ep[i]), mep.map((i, k) => (eo[i] + meo[k]) % 2)];
}
const MFACES = ['U', 'D', 'R', 'L', 'F', 'B'];
const MOVES = [];
MFACES.forEach((f, fi2) => {
  let m = BASIC[f];
  for (let power = 1; power <= 3; power++) {
    if (power > 1) m = applyCubie(m, BASIC[f]);
    MOVES.push({ name: f + (power === 1 ? '' : power === 2 ? '2' : "'"), face: fi2, power, mv: m });
  }
});
const P2IDX = MOVES.map((m, i) => i).filter((i) => MFACES[MOVES[i].face] === 'U' || MFACES[MOVES[i].face] === 'D' || MOVES[i].power === 2);
const AXIS = [0, 0, 1, 1, 2, 2];
const comb = (n, k) => (k < 0 || k > n ? 0 : k === 0 ? 1 : (comb(n - 1, k - 1) * n) / k);
function twistCoord(co) { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + co[i]; return t; }
function twistDecode(t) { const co = Array(8).fill(0); let s = 0; for (let i = 6; i >= 0; i--) { co[i] = t % 3; t = (t / 3) | 0; s += co[i]; } co[7] = (3 - (s % 3)) % 3; return co; }
function flipCoord(eo) { let f = 0; for (let i = 0; i < 11; i++) f = f * 2 + eo[i]; return f; }
function flipDecode(f) { const eo = Array(12).fill(0); let s = 0; for (let i = 10; i >= 0; i--) { eo[i] = f % 2; f = (f / 2) | 0; s += eo[i]; } eo[11] = (2 - (s % 2)) % 2; return eo; }
function sliceCoord(ep) {
  const pos = ep.map((v, i) => (v >= 8 ? i : -1)).filter((i) => i >= 0);
  return 494 - (comb(pos[0], 1) + comb(pos[1], 2) + comb(pos[2], 3) + comb(pos[3], 4));
}
function sliceDecode(s) {
  let rank = 494 - s; let p3 = 11;
  while (comb(p3, 4) > rank) p3--; rank -= comb(p3, 4);
  let p2 = p3 - 1; while (comb(p2, 3) > rank) p2--; rank -= comb(p2, 3);
  let p1 = p2 - 1; while (comb(p1, 2) > rank) p1--; rank -= comb(p1, 2);
  const posset = new Set([rank, p1, p2, p3]); const ep = []; let sc = 8, ot = 0;
  for (let i = 0; i < 12; i++) ep.push(posset.has(i) ? sc++ : ot++);
  return ep;
}
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function permRank(p) {
  let rank = 0;
  for (let i = 0; i < p.length; i++) { let c = 0; for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) c++; rank += c * FACT[p.length - 1 - i]; }
  return rank;
}
function perms(n) {
  if (n === 0) return [[]];
  const out = [];
  for (const p of perms(n - 1)) for (let i = 0; i < n; i++) out.push([...p.slice(0, i), n - 1, ...p.slice(i)]);
  return out;
}
const ID8 = [0, 1, 2, 3, 4, 5, 6, 7]; const ID12 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const TWIST_MOVE = [], FLIP_MOVE = [], SLICE_MOVE = [];
for (let t = 0; t < 2187; t++) { const st = [ID8, twistDecode(t), ID12, Array(12).fill(0)]; TWIST_MOVE.push(MOVES.map((m) => twistCoord(applyCubie(st, m.mv)[1]))); }
for (let f = 0; f < 2048; f++) { const st = [ID8, Array(8).fill(0), ID12, flipDecode(f)]; FLIP_MOVE.push(MOVES.map((m) => flipCoord(applyCubie(st, m.mv)[3]))); }
for (let s = 0; s < 495; s++) { const st = [ID8, Array(8).fill(0), sliceDecode(s), Array(12).fill(0)]; SLICE_MOVE.push(MOVES.map((m) => sliceCoord(applyCubie(st, m.mv)[2]))); }
function permUnrank(rank, n) {
  const avail = Array.from({ length: n }, (_, i) => i); const p = [];
  for (let i = n - 1; i >= 0; i--) { const f = FACT[i]; const idx = (rank / f) | 0; rank %= f; p.push(avail.splice(idx, 1)[0]); }
  return p;
}
const CORNER_MOVE = [], UDEDGE_MOVE = [];
for (let r = 0; r < 40320; r++) {
  const p = permUnrank(r, 8);
  CORNER_MOVE.push(P2IDX.map((mi) => permRank(MOVES[mi].mv[0].map((i) => p[i]))));
  UDEDGE_MOVE.push(P2IDX.map((mi) => permRank(MOVES[mi].mv[2].slice(0, 8).map((i) => p[i]))));
}
const SLICEPERM_MOVE = [];
for (let r = 0; r < 24; r++) {
  const p = permUnrank(r, 4);
  SLICEPERM_MOVE.push(P2IDX.map((mi) => permRank([0, 1, 2, 3].map((i) => p[MOVES[mi].mv[2][8 + i] - 8]))));
}
function bfs(n1, n2, t1, t2, moves) {
  const tab = new Uint8Array(n1 * n2).fill(255); tab[0] = 0;
  const q = new Int32Array(n1 * n2); let qh = 0, qt = 0; q[qt++] = 0;
  while (qh < qt) {
    const cur = q[qh++]; const a = (cur / n2) | 0, b = cur % n2; const d = tab[cur];
    for (const mi of moves) {
      const na = t1[a][mi], nb = t2[b][mi]; const nk = na * n2 + nb;
      if (tab[nk] === 255) { tab[nk] = d + 1; q[qt++] = nk; }
    }
  }
  return tab;
}
const ALL18 = MOVES.map((_, i) => i);
const TS = bfs(2187, 495, TWIST_MOVE, SLICE_MOVE, ALL18);
const FS = bfs(2048, 495, FLIP_MOVE, SLICE_MOVE, ALL18);
const CS = bfs(40320, 24, CORNER_MOVE, SLICEPERM_MOVE, P2IDX.map((_, i) => i));
const US = bfs(40320, 24, UDEDGE_MOVE, SLICEPERM_MOVE, P2IDX.map((_, i) => i));
function inverseState(state) {
  const [cp, co, ep, eo] = state; const icp = Array(8), ico = Array(8), iep = Array(12), ieo = Array(12);
  for (let i = 0; i < 8; i++) { icp[cp[i]] = i; ico[cp[i]] = (3 - co[i]) % 3; }
  for (let i = 0; i < 12; i++) { iep[ep[i]] = i; ieo[ep[i]] = eo[i]; }
  return [icp, ico, iep, ieo];
}
const invertMoves = (moves) => [...moves].reverse().map((mi) => MOVES[mi].face * 3 + ({ 1: 3, 2: 2, 3: 1 }[MOVES[mi].power] - 1));
class Solver {
  constructor(budget) { this.budget = budget; }
  solve(state) {
    const half = (this.budget / 2) | 0;
    let best = this.solveOne(state, half);
    const sol2 = this.solveOne(inverseState(state), half);
    if (sol2) { const inv = invertMoves(sol2); if (!best || inv.length < best.length) best = inv; }
    return best;
  }
  solveOne(state, budget) {
    this.nodes = 0; this.best = 1e9; this.bestMoves = null; this.limit = budget;
    const tw = twistCoord(state[1]), fl = flipCoord(state[3]), sl = sliceCoord(state[2]);
    if (tw === 0 && fl === 0 && sl === 0) return this.solvePhase2(state, 30);
    const h = Math.max(TS[tw * 495 + sl], FS[fl * 495 + sl]);
    for (let d1 = h; d1 < 13; d1++) {
      if (d1 >= this.best) break;
      this.phase1(state, tw, fl, sl, d1, [], -1);
      if (this.nodes > budget) break;
    }
    return this.bestMoves;
  }
  phase1(state, tw, fl, sl, depthLeft, path, prevFace) {
    if (this.nodes > this.limit) return;
    this.nodes++;
    if (depthLeft === 0) {
      if (tw === 0 && fl === 0 && sl === 0) {
        let st = state;
        for (const mi of path) st = applyCubie(st, MOVES[mi].mv);
        const limit = this.best - path.length - 1;
        if (limit < 0) return;
        const sol2 = this.solvePhase2(st, limit);
        if (sol2) { const total = path.length + sol2.length; if (total < this.best) { this.best = total; this.bestMoves = [...path, ...sol2]; } }
      }
      return;
    }
    if (path.length + depthLeft >= this.best) return;
    const succ = []; const dl1 = depthLeft - 1;
    for (let mi = 0; mi < 18; mi++) {
      const face = MOVES[mi].face;
      if (prevFace !== -1 && (face === prevFace || (AXIS[face] === AXIS[prevFace] && face < prevFace))) continue;
      const ntw = TWIST_MOVE[tw][mi], nfl = FLIP_MOVE[fl][mi], nsl = SLICE_MOVE[sl][mi];
      const hh = Math.max(TS[ntw * 495 + nsl], FS[nfl * 495 + nsl]);
      if (hh > dl1) continue;
      succ.push([hh, mi, ntw, nfl, nsl]);
    }
    succ.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (const [, mi, ntw, nfl, nsl] of succ) {
      path.push(mi);
      this.phase1(state, ntw, nfl, nsl, dl1, path, MOVES[mi].face);
      path.pop();
      if (this.nodes > this.limit) return;
    }
  }
  solvePhase2(state, limit) {
    const cpc = permRank(state[0]), uec = permRank(state[2].slice(0, 8)), spc = permRank(state[2].slice(8).map((x) => x - 8));
    if (cpc === 0 && uec === 0 && spc === 0) return [];
    const start = Math.max(CS[cpc * 24 + spc], US[uec * 24 + spc]);
    for (let d = start; d <= limit; d++) { const res = []; if (this.phase2(cpc, uec, spc, d, [], -1, res)) return res; }
    return null;
  }
  phase2(cpc, uec, spc, depthLeft, path, prevFace, res) {
    this.nodes++;
    if (this.nodes > this.limit * 2) return false;
    if (depthLeft === 0) {
      if (cpc === 0 && uec === 0 && spc === 0) { res.push(...path); return true; }
      return false;
    }
    const succ = []; const dl1 = depthLeft - 1;
    P2IDX.forEach((mi, p2i) => {
      const face = MOVES[mi].face;
      if (prevFace !== -1 && (face === prevFace || (AXIS[face] === AXIS[prevFace] && face < prevFace))) return;
      const ncp = CORNER_MOVE[cpc][p2i], nue = UDEDGE_MOVE[uec][p2i], nsp = SLICEPERM_MOVE[spc][p2i];
      const hh = Math.max(CS[ncp * 24 + nsp], US[nue * 24 + nsp]);
      if (hh > dl1) return;
      succ.push([hh, mi, ncp, nue, nsp]);
    });
    succ.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (const [, mi, ncp, nue, nsp] of succ) {
      path.push(mi);
      if (this.phase2(ncp, nue, nsp, dl1, path, MOVES[mi].face, res)) return true;
      path.pop();
    }
    return false;
  }
}
function solveFacelets(facelets, budget) {
  const state = toCubies(facelets);
  let sol = new Solver(budget).solve(state);
  if (!sol) sol = new Solver(budget * 4).solve(state);
  return sol ? sol.map((i) => MOVES[i].name) : null;
}
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const ids = readdirSync(I).sort();
const budget = Math.min(4000000, Math.max(400000, (30000000 / Math.max(1, ids.length)) | 0));
for (const id of ids) {
  const text = readFileSync(join(I, id, 'cube.txt'), 'utf8');
  const m = text.match(/[URFDLB]{54}/);
  const sol = m ? solveFacelets(m[0], budget) : null;
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), sol ? sol.join(' ') + '\n' : '\n');
}
