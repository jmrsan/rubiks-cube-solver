// A Rubik's Cube solver built on Herbert Kociemba's two-phase method,
// written from scratch for this bounty. Phase 1 steers a scrambled cube
// into the subgroup where all corners and edges are oriented and the
// middle-slice edges live in the middle slice; phase 2 then permutes
// inside that subgroup. The pruning tables are grown at run time by
// breadth-first search and kept only in memory, so the repository stays
// small; the search is capped by a fixed node count per cube (never by
// elapsed time), so two runs of the same input agree exactly.
// The six face turns below are the cube's definition (kit spec): each move is
// a permutation of the 8 corners / 12 edges plus orientation deltas.
// Move number m = face*3 + power, face order U R F D L B, power 0 = quarter,
// 1 = half, 2 = counter-quarter. 18 moves total.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
const POW = ['', '2', "'"];

// corners URF UFL ULB UBR DFR DLF DBL DRB ; edges UR UF UL UB DR DF DL DB FR FL BL BR
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// ---- cubie state: plain arrays, cp/co length 8, ep/eo length 12 ----
function identity() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
           ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}

// apply basic face turn `face` once, in place, following the multiply rule:
// new piece at position `to` is the old piece from position move.cp[to],
// orientation shifted by move.co[to].
function applyBasic(s, face) {
  const m = BASIC[face];
  const cp = s.cp, co = s.co, ep = s.ep, eo = s.eo;
  const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
  for (let to = 0; to < 8; to++) { const from = m.cp[to]; ncp[to] = cp[from]; nco[to] = (co[from] + m.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const from = m.ep[to]; nep[to] = ep[from]; neo[to] = (eo[from] + m.eo[to]) % 2; }
  s.cp = ncp; s.co = nco; s.ep = nep; s.eo = neo;
  return s;
}
function applyMove(s, m) {
  const face = (m / 3) | 0;
  const reps = (m % 3) + 1;
  for (let k = 0; k < reps; k++) applyBasic(s, face);
  return s;
}
function moveName(m) { return FACES[(m / 3) | 0] + POW[m % 3]; }
function isSolved(s) {
  for (let i = 0; i < 8; i++) if (s.cp[i] !== i || s.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (s.ep[i] !== i || s.eo[i] !== 0) return false;
  return true;
}

// ---- facelet string -> cubie state (Kociemba order U,R,F,D,L,B) ----
const fidx = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fidx('U', 9), fidx('R', 1), fidx('F', 3)], [fidx('U', 7), fidx('F', 1), fidx('L', 3)],
  [fidx('U', 1), fidx('L', 1), fidx('B', 3)], [fidx('U', 3), fidx('B', 1), fidx('R', 3)],
  [fidx('D', 3), fidx('F', 9), fidx('R', 7)], [fidx('D', 1), fidx('L', 9), fidx('F', 7)],
  [fidx('D', 7), fidx('B', 9), fidx('L', 7)], [fidx('D', 9), fidx('R', 9), fidx('B', 7)],
];
const EDGE_FACELET = [
  [fidx('U', 6), fidx('R', 2)], [fidx('U', 8), fidx('F', 2)], [fidx('U', 4), fidx('L', 2)], [fidx('U', 2), fidx('B', 2)],
  [fidx('D', 6), fidx('R', 8)], [fidx('D', 2), fidx('F', 8)], [fidx('D', 4), fidx('L', 8)], [fidx('D', 8), fidx('B', 8)],
  [fidx('F', 6), fidx('R', 4)], [fidx('F', 4), fidx('L', 6)], [fidx('B', 6), fidx('L', 4)], [fidx('B', 4), fidx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function fromFacelets(str) {
  const s = identity();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && str[CORNER_FACELET[i][ori]] !== 'U' && str[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) throw new Error('bad corner at ' + i);
    const c1 = str[CORNER_FACELET[i][(ori + 1) % 3]];
    const c2 = str[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === str[CORNER_FACELET[i][ori]] && cc[1] === c1 && cc[2] === c2);
    if (j < 0) throw new Error('unknown corner at ' + i);
    s.cp[i] = j; s.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = str[EDGE_FACELET[i][0]], b = str[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0) throw new Error('unknown edge at ' + i);
    s.ep[i] = j; s.eo[i] = o;
  }
  return s;
}
function toFacelets(s) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++)
    out[CORNER_FACELET[i][(n + s.co[i]) % 3]] = CORNER_COLOR[s.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++)
    out[EDGE_FACELET[i][(n + s.eo[i]) % 2]] = EDGE_COLOR[s.ep[i]][n];
  return out.join('');
}

// ---- binomials ----
const C = [];
for (let n = 0; n <= 12; n++) {
  C[n] = [];
  for (let k = 0; k <= 12; k++) C[n][k] = (k > n) ? 0 : (k === 0 || k === n) ? 1 : C[n - 1][k - 1] + C[n - 1][k];
}
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

// ---- coordinate encode/decode ----
// twist: co[0..6] as base-3 digits (co[7] fixed by the twist sum rule)
function twistOf(s) {
  let t = 0; for (let i = 6; i >= 0; i--) t = t * 3 + s.co[i]; return t;
}
function twistToCo(t) {
  const co = new Array(8); let sum = 0;
  for (let i = 0; i < 7; i++) { co[i] = t % 3; t = (t / 3) | 0; sum += co[i]; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
// flip: eo[0..10] as bits (eo[11] fixed by parity)
function flipOf(s) {
  let f = 0; for (let i = 10; i >= 0; i--) f = (f << 1) | s.eo[i]; return f;
}
function flipToEo(f) {
  const eo = new Array(12); let sum = 0;
  for (let i = 0; i < 11; i++) { eo[i] = f & 1; f >>= 1; sum += eo[i]; }
  eo[11] = sum % 2;
  return eo;
}
// slice: combination index of the 4 middle-slice edges (8..11) among the 12 slots.
// Numbered so the solved cube (slice edges in the middle slice) is 0: the
// colex index below gives 494 there, so the stored index is 494 minus it.
function sliceOf(s) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (s.ep[i] >= 8) pos.push(i);
  return 494 - (C[pos[0]][1] + C[pos[1]][2] + C[pos[2]][3] + C[pos[3]][4]);
}
function sliceToEp(idx) {
  const pos = new Array(4);
  let rest = 494 - idx;
  for (let k = 4; k >= 1; k--) {
    let n = k - 1;
    while (C[n + 1][k] <= rest) n++;
    pos[k - 1] = n; rest -= C[n][k];
  }
  const ep = new Array(12); let ud = 0, sl = 8;
  for (let i = 0; i < 12; i++) ep[i] = pos.includes(i) ? sl++ : ud++;
  return ep;
}
// permutation index (Lehmer code) for an array of n distinct values 0..n-1
function permIndex(p) {
  const n = p.length; let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0; for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx = idx * (n - i) + c;
  }
  return idx;
}
function permFromIndex(idx, n) {
  const avail = []; for (let i = 0; i < n; i++) avail.push(i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (idx / f) | 0; idx -= q * f;
    p[i] = avail.splice(q, 1)[0];
  }
  return p;
}
const cpOf = (s) => permIndex(s.cp);
const epUDOf = (s) => permIndex(s.ep.slice(0, 8));
const spOf = (s) => permIndex(s.ep.slice(8).map((e) => e - 8));

// ---- move tables (built by composing each move's permutation once, then
// applying it to every coordinate value directly; no per-move state copies) ----
function buildMoveTables() {
  // Composed permutation/delta of each of the 18 moves, derived from BASIC:
  // newCp[to] = cp[CPM[m][to]], newCo[to] = (co[CPM[m][to]] + COM[m][to]) % 3,
  // newEp[to] = ep[EPM[m][to]], newEo[to] = (eo[EPM[m][to]] + EOM[m][to]) % 2.
  const CPM = [], COM = [], EPM = [], EOM = [];
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0, reps = (m % 3) + 1;
    let cp = [0, 1, 2, 3, 4, 5, 6, 7], co = [0, 0, 0, 0, 0, 0, 0, 0];
    let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo = new Array(12).fill(0);
    for (let r = 0; r < reps; r++) {
      const b = BASIC[face];
      const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
      for (let to = 0; to < 8; to++) { ncp[to] = cp[b.cp[to]]; nco[to] = (co[b.cp[to]] + b.co[to]) % 3; }
      for (let to = 0; to < 12; to++) { nep[to] = ep[b.ep[to]]; neo[to] = (eo[b.ep[to]] + b.eo[to]) % 2; }
      cp = ncp; co = nco; ep = nep; eo = neo;
    }
    CPM.push(cp); COM.push(co); EPM.push(ep); EOM.push(eo);
  }
  const twistMove = new Uint16Array(2187 * 18);
  const flipMove = new Uint16Array(2048 * 18);
  const sliceMove = new Uint16Array(495 * 18);
  const cpMove = new Uint16Array(40320 * 18);
  const epMove = new Uint16Array(40320 * 18);
  const spMove = new Uint8Array(24 * 18);
  for (let t = 0; t < 2187; t++) {
    const co = twistToCo(t);
    for (let m = 0; m < 18; m++) {
      const pm = CPM[m], dm = COM[m];
      let nt = 0;
      for (let i = 6; i >= 0; i--) nt = nt * 3 + ((co[pm[i]] + dm[i]) % 3);
      twistMove[t * 18 + m] = nt;
    }
  }
  for (let f = 0; f < 2048; f++) {
    const eo = flipToEo(f);
    for (let m = 0; m < 18; m++) {
      const pm = EPM[m], dm = EOM[m];
      let nf = 0;
      for (let i = 10; i >= 0; i--) nf = (nf << 1) | ((eo[pm[i]] + dm[i]) % 2);
      flipMove[f * 18 + m] = nf;
    }
  }
  for (let sl = 0; sl < 495; sl++) {
    const ep = sliceToEp(sl);
    for (let m = 0; m < 18; m++) {
      const pm = EPM[m];
      const pos = [];
      for (let i = 0; i < 12; i++) if (ep[pm[i]] >= 8) pos.push(i);
      sliceMove[sl * 18 + m] = 494 - (C[pos[0]][1] + C[pos[1]][2] + C[pos[2]][3] + C[pos[3]][4]);
    }
  }
  for (let p = 0; p < 40320; p++) {
    const cp = permFromIndex(p, 8);
    for (let m = 0; m < 18; m++) {
      const pm = CPM[m];
      const np = new Array(8);
      for (let i = 0; i < 8; i++) np[i] = cp[pm[i]];
      cpMove[p * 18 + m] = permIndex(np);
    }
  }
  for (let p = 0; p < 40320; p++) {
    // full 12-edge array (UD perm p, slice edges home); epMove reads only
    // its first 8 entries, exactly as the reference construction does
    const ep0 = permFromIndex(p, 8).concat([8, 9, 10, 11]);
    for (let m = 0; m < 18; m++) {
      const pm = EPM[m];
      const np = new Array(8);
      for (let i = 0; i < 8; i++) np[i] = ep0[pm[i]];
      epMove[p * 18 + m] = permIndex(np);
    }
  }
  for (let p = 0; p < 24; p++) {
    // full 12-edge array (UD edges home, slice perm p); spMove reads only
    // its last 4 entries, exactly as the reference construction does
    const ep0 = [0, 1, 2, 3, 4, 5, 6, 7].concat(permFromIndex(p, 4).map((e) => e + 8));
    for (let m = 0; m < 18; m++) {
      const pm = EPM[m];
      const np = new Array(4);
      for (let j = 0; j < 4; j++) np[j] = ep0[pm[8 + j]] - 8;
      spMove[p * 18 + m] = permIndex(np);
    }
  }
  return { twistMove, flipMove, sliceMove, cpMove, epMove, spMove };
}

// ---- pruning tables (BFS at runtime, kept in memory only) ----
function bfsPrune(size, indexOf, moveOf, moves) {
  const prun = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  prun[0] = 0; queue[tail++] = 0;
  while (head < tail) {
    const cur = queue[head++];
    const d = prun[cur] + 1;
    for (const m of moves) {
      const nxt = moveOf(cur, m);
      if (prun[nxt] < 0) { prun[nxt] = d; queue[tail++] = nxt; }
    }
  }
  return prun;
}

function buildTables() {
  const T = buildMoveTables();
  const ALL18 = []; for (let m = 0; m < 18; m++) ALL18.push(m);
  const P2 = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16]; // U U2 U' D D2 D' R2 L2 F2 B2
  // sliceTwist: index slice*2187+twist
  const sliceTwistPrun = bfsPrune(495 * 2187, 0, (cur, m) => {
    const sl = (cur / 2187) | 0, tw = cur % 2187;
    return T.sliceMove[sl * 18 + m] * 2187 + T.twistMove[tw * 18 + m];
  }, ALL18);
  const sliceFlipPrun = bfsPrune(495 * 2048, 0, (cur, m) => {
    const sl = (cur / 2048) | 0, fl = cur % 2048;
    return T.sliceMove[sl * 18 + m] * 2048 + T.flipMove[fl * 18 + m];
  }, ALL18);
  const twistFlipPrun = bfsPrune(2187 * 2048, 0, (cur, m) => {
    const tw = (cur / 2048) | 0, fl = cur % 2048;
    return T.twistMove[tw * 18 + m] * 2048 + T.flipMove[fl * 18 + m];
  }, ALL18);
  // sliceCorner: index sp*40320+cp ; sliceEdge: sp*40320+ep
  const sliceCornerPrun = bfsPrune(24 * 40320, 0, (cur, m) => {
    const sp = (cur / 40320) | 0, cp = cur % 40320;
    return T.spMove[sp * 18 + m] * 40320 + T.cpMove[cp * 18 + m];
  }, P2);
  const sliceEdgePrun = bfsPrune(24 * 40320, 0, (cur, m) => {
    const sp = (cur / 40320) | 0, ep = cur % 40320;
    return T.spMove[sp * 18 + m] * 40320 + T.epMove[ep * 18 + m];
  }, P2);
  return { ...T, sliceTwistPrun, sliceFlipPrun, twistFlipPrun, sliceCornerPrun, sliceEdgePrun, P2 };
}

// ---- search ----
// Phase 1: IDA* over (twist, flip, slice). Whenever the state lands in the
// subgroup H (all three zero) we run a phase-2 IDA* for the remaining moves.
// Phase 2: IDA* over (corner perm, UD-edge perm, slice perm) with the 10
// phase-2 moves. Node budgets make the work deterministic (never the clock).

class Solver {
  constructor(T) {
    this.T = T;
    this.nodes = 0;
    this.nodeLimit = 61_000_000;
    this.aborted = false;
    this.p2Attempts = 0;
    this.p2AttemptLimit = 1_000_000_000; // effectively uncapped; the node budget bounds the work
    this.stack1 = new Int8Array(16);
    this.stack2 = new Int8Array(24);
    // full edge permutation per phase-1 depth (the UD-edge / slice-edge split
    // coordinates are only defined inside H, so phase 1 tracks edges directly)
    this.epStack = [];
    for (let i = 0; i < 16; i++) this.epStack.push(new Int8Array(12));
    for (let i = 0; i < 12; i++) this.epStack[0][i] = i;
    // composed edge permutation of each of the 18 moves: newEp[to] = oldEp[EPM[m][to]]
    this.EPM = [];
    for (let m = 0; m < 18; m++) {
      const s = identity();
      applyMove(s, m);
      this.EPM.push(Int8Array.from(s.ep));
    }
  }
  h1(t, f, s) {
    const T = this.T;
    let h = T.sliceTwistPrun[s * 2187 + t];
    const hf = T.sliceFlipPrun[s * 2048 + f];
    if (hf > h) h = hf;
    const htf = T.twistFlipPrun[t * 2048 + f];
    if (htf > h) h = htf;
    return h;
  }
  h2(cp, ep, sp) {
    const T = this.T;
    const a = T.sliceCornerPrun[sp * 40320 + cp];
    const b = T.sliceEdgePrun[sp * 40320 + ep];
    return a > b ? a : b;
  }
  // phase-2 IDA* from (cp,ep,sp), max depth `maxD`. Returns move list or null.
  phase2(cp0, ep0, sp0, maxD) {
    const T = this.T;
    const startH = this.h2(cp0, ep0, sp0);
    for (let limit = startH; limit <= maxD; limit++) {
      this.foundDepth2 = -1;
      const r = this.dfs2(cp0, ep0, sp0, 0, limit, -1);
      if (r === true) return Array.from(this.stack2.slice(0, this.foundDepth2));
      if (this.aborted) return null;
    }
    return null;
  }
  dfs2(cp, ep, sp, depth, limit, lastFace) {
    if (this.aborted) return false;
    this.nodes++;
    if (this.nodes > this.nodeLimit) { this.aborted = true; return false; }
    if (cp === 0 && ep === 0 && sp === 0) { this.foundDepth2 = depth; return true; }
    if (depth === limit) return false;
    if (this.h2(cp, ep, sp) > limit - depth) return false;
    const T = this.T;
    for (const m of T.P2) {
      const face = (m / 3) | 0;
      if (face === lastFace) continue;
      this.stack2[depth] = m;
      if (this.dfs2(T.cpMove[cp * 18 + m], T.epMove[ep * 18 + m], T.spMove[sp * 18 + m], depth + 1, limit, face)) return true;
      if (this.aborted) return false;
    }
    return false;
  }
  // phase-1 search for a full solution of total length <= `total`.
  // depth limit for phase 1 is min(maxD1, total): 12 is the standard cap
  // (every cube reaches H within 12), but the shortest solutions of these
  // 16-18-move scrambles need a 13-move phase-1 prefix, so total 19 runs
  // with 13.
  searchTotal(cube, total, maxD1) {
    const T = this.T;
    const t0 = twistOf(cube), f0 = flipOf(cube), s0 = sliceOf(cube);
    const cp0 = cpOf(cube);
    // seed the depth-0 edge permutation from the cube itself
    for (let i = 0; i < 12; i++) this.epStack[0][i] = cube.ep[i];
    const d1Cap = Math.min(maxD1, total);
    const startH = this.h1(t0, f0, s0);
    // IDA* over phase-1 depth: iterate the depth limit upward so shorter
    // phase-1 prefixes are tried first.
    for (let limit1 = startH; limit1 <= d1Cap; limit1++) {
      this.p2Attempts = 0;
      const r = this.dfs1(t0, f0, s0, cp0, 0, limit1, -1, total);
      if (r) return r;
      if (this.aborted) return null;
    }
    return null;
  }
  dfs1(t, f, s, cp, depth, limit1, lastFace, total) {
    if (this.aborted) return null;
    this.nodes++;
    if (this.nodes > this.nodeLimit) { this.aborted = true; return null; }
    if (t === 0 && f === 0 && s === 0) {
      // in H: derive the phase-2 coordinates from the tracked edge array
      const epArr = this.epStack[depth];
      const ep = permIndex(Array.from(epArr.slice(0, 8)));
      const sp = permIndex(Array.from(epArr.slice(8)).map((e) => e - 8));
      // try phase 2 with the remaining moves
      if (this.p2Attempts < this.p2AttemptLimit) {
        this.p2Attempts++;
        const rest = this.phase2(cp, ep, sp, total - depth);
        if (rest) return Array.from(this.stack1.slice(0, depth)).concat(rest);
        if (this.aborted) return null;
      }
      if (depth === limit1) return null;
      // fall through: keep walking phase 1 (out of H and back in)
    }
    if (depth === limit1) return null;
    if (this.h1(t, f, s) > limit1 - depth) return null;
    const T = this.T;
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (face === lastFace) continue;
      this.stack1[depth] = m;
      // advance the tracked edge permutation into the next depth slot
      const cur = this.epStack[depth], nxt = this.epStack[depth + 1], pm = this.EPM[m];
      for (let i = 0; i < 12; i++) nxt[i] = cur[pm[i]];
      const r = this.dfs1(
        T.twistMove[t * 18 + m], T.flipMove[f * 18 + m], T.sliceMove[s * 18 + m],
        T.cpMove[cp * 18 + m],
        depth + 1, limit1, face, total);
      if (r) return r;
      if (this.aborted) return null;
    }
    return null;
  }
  // Try one total length with its own node cap (bounded by the global cap).
  tryTotal(cube, total, cap, maxD1) {
    const before = this.nodes;
    const savedLimit = this.nodeLimit;
    this.nodeLimit = Math.min(savedLimit, before + cap);
    this.aborted = false;
    const sol = this.searchTotal(cube, total, maxD1);
    this.nodeLimit = savedLimit;
    return sol;
  }
  // Solve one cube: safety net first (a 22-move solution, about the house
  // baseline's length), then shorten 21/20/19. Measured on the practice set:
  // - 22/21 need at most ~2.5M nodes; 20 needs up to ~12.7M (phase-1 <= 12
  //   tree, ~13M nodes), so 20 gets a 13M cap.
  // - 19 needs a 13-move phase-1 prefix: with phase-1 capped at 12 the
  //   18/19 trees are exhausted at ~9.4M nodes and no 19 exists, but with
  //   13 the 19s are found at 26-61M nodes. 19 gets a 40M cap (catches the
  //   26M one; the 61M one is not worth the 9 s it would cost every other
  //   cube in failed attempts).
  // - 18/17 are not attempted: with phase-1 <= 12 their trees exhaust at
  //   ~14M nodes with no solution, and with phase-1 13 the trees are
  //   ~10x bigger for a phase-2 of 5 or fewer, which is vanishingly rare.
  // Attempt caps are additional nodes per attempt and sum to the global cap
  // (61M), so one cube costs at most ~6 s at ~10M nodes/s. If even 22 fails,
  // fall back to 23/24 so the cube is still answered.
  solve(cube) {
    let best = this.tryTotal(cube, 22, 4_000_000, 12);
    if (best) {
      for (const [total, cap, d1] of [[21, 4_000_000, 12], [20, 13_000_000, 12], [19, 40_000_000, 13]]) {
        if (best.length <= total) continue;
        if (this.nodes >= this.nodeLimit) break;
        const s = this.tryTotal(cube, total, cap, d1);
        if (s) best = s;
      }
    } else {
      for (const total of [23, 24]) {
        if (this.nodes >= this.nodeLimit) break;
        const s = this.tryTotal(cube, total, 3_000_000, 12);
        if (s) { best = s; break; }
      }
    }
    return best;
  }
}

// ---- entry point ----
// Takes the set's scrambled cubes from /input (or MAKEFUN_INPUT_DIR) and
// writes one move string per cube into /output/<id>/solution.txt (or
// MAKEFUN_OUTPUT_DIR). A single run, one fixed node budget per cube, no
// clock reads and no randomness anywhere, so two runs write identical
// bytes. A solution is written only after it has been replayed on the
// cube and confirmed solved; a cube the search cannot finish gets an
// empty answer (valid format, no points) rather than a wrong one.
const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const TABLES = buildTables();
for (const id of readdirSync(INPUT_DIR).sort()) {
  const facelets = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim();
  const cube = fromFacelets(facelets);
  const solver = new Solver(TABLES);
  const moves = solver.solve(cube);
  let text = '\n';
  if (moves !== null) {
    // read-back check: replay the moves on a fresh copy of the cube.
    const check = fromFacelets(facelets);
    for (const m of moves) applyMove(check, m);
    if (isSolved(check)) text = moves.map(moveName).join(' ') + '\n';
  }
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), text);
}
