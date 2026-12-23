/**
 * Pure-TypeScript sparse int8 linear-chain CRF decoder (zero native deps, Hermes-safe).
 *
 * Binary format (little-endian):
 *   Header (16 bytes):
 *     [0..3]   Magic 'PNER'
 *     [4]      Version (1)
 *     [5]      NumLabels (9)
 *     [6..7]   Reserved (0)
 *     [8..11]  Float32 stateScale
 *     [12..15] Uint32 numEntries
 *   Transitions (NumLabels * NumLabels * Float32 = 324 bytes for 9 labels)
 *   Entries (sorted by uint32 FNV-1a hash ascending, 6 bytes each):
 *     uint32 featureHash | uint8 labelIdx | int8 quantizedWeight
 */

import { fnv1a32 } from './hash.ts';
import type { BioLabel } from '../types.ts';
import { BIO_LABELS } from '../types.ts';

export interface LoadedCrfModel {
  readonly numLabels: number;
  readonly stateScale: number;
  readonly transitions: Float32Array;
  readonly entryCount: number;
  readonly hashes: Uint32Array;
  readonly labelIdxs: Uint8Array;
  readonly weights: Int8Array;
  readonly byteSize: number;
}

export interface CrfDecodeResult {
  readonly labels: BioLabel[];
  readonly marginals: number[];
}

function decodeBase64(b64: string): Uint8Array {
  // Portable pure-JS base64 decoder (works in Node, Hermes, Web without Buffer dependency)
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const lookup = new Int16Array(128).fill(-1);
  for (let i = 0; i < chars.length; i++) lookup[chars.charCodeAt(i)] = i;

  const clean = b64.replace(/\s+/g, '');
  let pad = 0;
  if (clean.endsWith('==')) pad = 2;
  else if (clean.endsWith('=')) pad = 1;
  const outLen = (clean.length * 3) / 4 - pad;
  const out = new Uint8Array(outLen);

  let o = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = lookup[clean.charCodeAt(i)];
    const b = lookup[clean.charCodeAt(i + 1)];
    const c = clean[i + 2] === '=' ? 0 : lookup[clean.charCodeAt(i + 2)];
    const d = clean[i + 3] === '=' ? 0 : lookup[clean.charCodeAt(i + 3)];
    const triple = (a << 18) | (b << 12) | (c << 6) | d;
    if (o < outLen) out[o++] = (triple >> 16) & 0xff;
    if (o < outLen) out[o++] = (triple >> 8) & 0xff;
    if (o < outLen) out[o++] = triple & 0xff;
  }
  return out;
}

export function loadCrfModel(base64: string): LoadedCrfModel | null {
  if (!base64 || base64.length < 24) return null;
  const bytes = decodeBase64(base64);
  if (bytes.byteLength < 16) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    bytes[0] !== 0x50 || // P
    bytes[1] !== 0x4e || // N
    bytes[2] !== 0x45 || // E
    bytes[3] !== 0x52    // R
  ) {
    return null;
  }
  const version = dv.getUint8(4);
  const numLabels = dv.getUint8(5);
  if (version !== 1 || numLabels !== BIO_LABELS.length) return null;
  const stateScale = dv.getFloat32(8, true);
  const entryCount = dv.getUint32(12, true);

  const transOffset = 16;
  const transCount = numLabels * numLabels;
  const transitions = new Float32Array(transCount);
  for (let i = 0; i < transCount; i++) {
    transitions[i] = dv.getFloat32(transOffset + i * 4, true);
  }

  const entriesOffset = transOffset + transCount * 4;
  if (bytes.byteLength < entriesOffset + entryCount * 6) return null;

  const hashes = new Uint32Array(entryCount);
  const labelIdxs = new Uint8Array(entryCount);
  const weights = new Int8Array(entryCount);

  for (let i = 0; i < entryCount; i++) {
    const off = entriesOffset + i * 6;
    hashes[i] = dv.getUint32(off, true);
    labelIdxs[i] = dv.getUint8(off + 4);
    weights[i] = dv.getInt8(off + 5);
  }

  return {
    numLabels,
    stateScale,
    transitions,
    entryCount,
    hashes,
    labelIdxs,
    weights,
    byteSize: bytes.byteLength,
  };
}

/** Binary search for first index where hashes[idx] >= target. */
function lowerBound(hashes: Uint32Array, count: number, target: number): number {
  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (hashes[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function logSumExp(a: number, b: number): number {
  if (a === -Infinity) return b;
  if (b === -Infinity) return a;
  return a > b ? a + Math.log1p(Math.exp(b - a)) : b + Math.log1p(Math.exp(a - b));
}

export function decodeCrf(
  model: LoadedCrfModel,
  featureSeq: readonly (readonly string[])[],
): CrfDecodeResult {
  const T = featureSeq.length;
  const L = model.numLabels;
  if (T === 0) return { labels: [], marginals: [] };

  // 1. Emission matrix [T * L]
  const emit = new Float32Array(T * L);
  const scale = model.stateScale;
  for (let t = 0; t < T; t++) {
    const feats = featureSeq[t];
    const base = t * L;
    for (let f = 0; f < feats.length; f++) {
      const h = fnv1a32(feats[f]);
      let pos = lowerBound(model.hashes, model.entryCount, h);
      while (pos < model.entryCount && model.hashes[pos] === h) {
        emit[base + model.labelIdxs[pos]] += model.weights[pos] * scale;
        pos++;
      }
    }
  }

  // 2. BIO validity mask for transitions (prev -> cur) and start labels
  // Disallow `I-X` at t=0, `O -> I-X`, and `B-X/I-X -> I-Y` for X != Y
  const trans = model.transitions;
  const isValidStart = (y: number): boolean => !BIO_LABELS[y].startsWith('I-');
  const isValidTrans = (py: number, y: number): boolean => {
    const cur = BIO_LABELS[y];
    if (!cur.startsWith('I-')) return true;
    const prev = BIO_LABELS[py];
    if (prev === 'O') return false;
    return prev.slice(2) === cur.slice(2);
  };

  // 3. Viterbi forward pass
  const dp = new Float32Array(T * L);
  const back = new Int8Array(T * L);
  for (let y = 0; y < L; y++) {
    dp[y] = isValidStart(y) ? emit[y] : -Infinity;
  }

  for (let t = 1; t < T; t++) {
    const curBase = t * L;
    const prevBase = (t - 1) * L;
    for (let y = 0; y < L; y++) {
      let best = -Infinity;
      let bestPrev = 0;
      for (let py = 0; py < L; py++) {
        if (!isValidTrans(py, y)) continue;
        const s = dp[prevBase + py] + trans[py * L + y];
        if (s > best) {
          best = s;
          bestPrev = py;
        }
      }
      dp[curBase + y] = best + emit[curBase + y];
      back[curBase + y] = bestPrev;
    }
  }

  // Backtrack
  const bestIds = new Int8Array(T);
  let lastBest = -Infinity;
  let lastY = 0;
  const lastBase = (T - 1) * L;
  for (let y = 0; y < L; y++) {
    if (dp[lastBase + y] > lastBest) {
      lastBest = dp[lastBase + y];
      lastY = y;
    }
  }
  bestIds[T - 1] = lastY;
  for (let t = T - 2; t >= 0; t--) {
    bestIds[t] = back[(t + 1) * L + bestIds[t + 1]];
  }

  // 4. Forward-Backward marginals WITH exact same BIO transition mask as Viterbi!
  const alpha = new Float32Array(T * L);
  const beta = new Float32Array(T * L);
  for (let y = 0; y < L; y++) {
    alpha[y] = isValidStart(y) ? emit[y] : -Infinity;
  }
  for (let t = 1; t < T; t++) {
    const curBase = t * L;
    const prevBase = (t - 1) * L;
    for (let y = 0; y < L; y++) {
      let acc = -Infinity;
      for (let py = 0; py < L; py++) {
        if (!isValidTrans(py, y)) continue;
        acc = logSumExp(acc, alpha[prevBase + py] + trans[py * L + y]);
      }
      alpha[curBase + y] = acc + emit[curBase + y];
    }
  }
  let logZ = -Infinity;
  for (let y = 0; y < L; y++) logZ = logSumExp(logZ, alpha[lastBase + y]);

  for (let t = T - 2; t >= 0; t--) {
    const curBase = t * L;
    const nxtBase = (t + 1) * L;
    for (let y = 0; y < L; y++) {
      let acc = -Infinity;
      for (let ny = 0; ny < L; ny++) {
        if (!isValidTrans(y, ny)) continue;
        acc = logSumExp(acc, trans[y * L + ny] + emit[nxtBase + ny] + beta[nxtBase + ny]);
      }
      beta[curBase + y] = acc;
    }
  }

  const labels: BioLabel[] = new Array(T);
  const marginals: number[] = new Array(T);
  for (let t = 0; t < T; t++) {
    const y = bestIds[t];
    labels[t] = BIO_LABELS[y];
    const p = Math.exp(alpha[t * L + y] + beta[t * L + y] - logZ);
    marginals[t] = Number.isFinite(p) ? Math.max(0, Math.min(1, p)) : 0;
  }

  return { labels, marginals };
}
