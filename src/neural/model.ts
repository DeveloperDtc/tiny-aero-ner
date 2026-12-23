/**
 * Pure-TS inference runtime for `HierSepCNN_CRF` (~107K params, PNR2 INT8 unpacked to Float32Array).
 * Exact mathematical mirror of `neural/model.py`.
 */

import type { Token } from '../tokenize.ts';
import { computePairFeatures, encodeTokenCharsInto, encodeTokenMeta } from './char-factors.ts';
import {
  base64ToUint8Array,
  conv1dGelu,
  depthwiseConv1dDilated,
  gelu,
  layerNormRow,
  linearRow,
  logSumExp,
  softmaxInplace,
  unpackPnr2Weights,
} from './ops.ts';
import { MAX_CHARS_PER_TOKEN, NEURAL_BIO_LABELS, NUM_BIO_LABELS, TOKEN_META_DIM } from './types.ts';
import type { NeuralBioLabel } from './types.ts';

interface SepBlockWeights {
  normW: Float32Array; normB: Float32Array;
  dwW: Float32Array; dwB: Float32Array;
  pw1W: Float32Array; pw1B: Float32Array;
  pw2W: Float32Array; pw2B: Float32Array;
  dilation: number;
}

export interface LoadedNeuralModel {
  embBase: Float32Array;
  embCase: Float32Array;
  embMod: Float32Array;
  embTone: Float32Array;
  embScript: Float32Array;
  c3W: Float32Array; c3B: Float32Array;
  c5W: Float32Array; c5B: Float32Array;
  cProjW: Float32Array; cProjB: Float32Array;
  inProjW: Float32Array; inProjB: Float32Array;
  inNormW: Float32Array; inNormB: Float32Array;
  blocks: SepBlockWeights[];
  outNormW: Float32Array; outNormB: Float32Array;
  bioW: Float32Array; bioB: Float32Array;
  crfTrans: Float32Array;
  crfStart: Float32Array;
  crfEnd: Float32Array;
  tGenW: Float32Array; tGenB: Float32Array;
  tTypeW: Float32Array; tTypeB: Float32Array;
  attrMlpW: Float32Array; attrMlpB: Float32Array;
  nameMlpW: Float32Array; nameMlpB: Float32Array;
  biaffineU: Float32Array;
  noneVec: Float32Array;
  pairW: Float32Array;
  validMask: Uint8Array;
  startValid: Uint8Array;
  rawBytes: number;
}

function buildBioValidMask(): { validMask: Uint8Array; startValid: Uint8Array } {
  const validMask = new Uint8Array(NUM_BIO_LABELS * NUM_BIO_LABELS);
  validMask.fill(1);
  for (let j = 1; j < NUM_BIO_LABELS; j++) {
    if (j % 2 === 0) {
      validMask[0 * NUM_BIO_LABELS + j] = 0;
      const bOfJ = j - 1;
      for (let i = 1; i < NUM_BIO_LABELS; i++) {
        if (i !== bOfJ && i !== j) validMask[i * NUM_BIO_LABELS + j] = 0;
      }
    }
  }
  const startValid = new Uint8Array(NUM_BIO_LABELS);
  startValid.fill(1);
  for (let j = 2; j < NUM_BIO_LABELS; j += 2) startValid[j] = 0;
  return { validMask, startValid };
}

export function loadNeuralModel(base64: string): LoadedNeuralModel {
  const bytes = base64ToUint8Array(base64);
  const t = unpackPnr2Weights(bytes);
  const req = (k: string): Float32Array => {
    const x = t.get(k);
    if (!x) throw new Error(`Missing tensor in PNR2: ${k}`);
    return x.data;
  };
  const dils = [1, 2, 4, 1, 2, 4];
  const blocks: SepBlockWeights[] = dils.map((dilation, idx) => ({
    normW: req(`blocks.${idx}.norm.weight`),
    normB: req(`blocks.${idx}.norm.bias`),
    dwW: req(`blocks.${idx}.dw.weight`),
    dwB: req(`blocks.${idx}.dw.bias`),
    pw1W: req(`blocks.${idx}.pw1.weight`),
    pw1B: req(`blocks.${idx}.pw1.bias`),
    pw2W: req(`blocks.${idx}.pw2.weight`),
    pw2B: req(`blocks.${idx}.pw2.bias`),
    dilation,
  }));
  const { validMask, startValid } = buildBioValidMask();
  return {
    embBase: req('char_enc.emb_base.weight'),
    embCase: req('char_enc.emb_case.weight'),
    embMod: req('char_enc.emb_mod.weight'),
    embTone: req('char_enc.emb_tone.weight'),
    embScript: req('char_enc.emb_script.weight'),
    c3W: req('char_enc.conv3.weight'),
    c3B: req('char_enc.conv3.bias'),
    c5W: req('char_enc.conv5.weight'),
    c5B: req('char_enc.conv5.bias'),
    cProjW: req('char_enc.proj.weight'),
    cProjB: req('char_enc.proj.bias'),
    inProjW: req('in_proj.weight'),
    inProjB: req('in_proj.bias'),
    inNormW: req('in_norm.weight'),
    inNormB: req('in_norm.bias'),
    blocks,
    outNormW: req('out_norm.weight'),
    outNormB: req('out_norm.bias'),
    bioW: req('bio_head.weight'),
    bioB: req('bio_head.bias'),
    crfTrans: req('crf.transitions'),
    crfStart: req('crf.start_transitions'),
    crfEnd: req('crf.end_transitions'),
    tGenW: req('title_gender_head.weight'),
    tGenB: req('title_gender_head.bias'),
    tTypeW: req('title_type_head.weight'),
    tTypeB: req('title_type_head.bias'),
    attrMlpW: req('attr_mlp.weight'),
    attrMlpB: req('attr_mlp.bias'),
    nameMlpW: req('name_mlp.weight'),
    nameMlpB: req('name_mlp.bias'),
    biaffineU: req('biaffine_U'),
    noneVec: req('none_vec'),
    pairW: req('pair_w.weight'),
    validMask,
    startValid,
    rawBytes: bytes.length,
  };
}

export interface NeuralSpan {
  readonly label: 'NAME' | 'CONTACT_NAME' | 'TITLE' | 'DOB' | 'DOC' | 'DATE_OTHER';
  readonly tStart: number;
  readonly tEnd: number;
  readonly confidence: number;
}

export interface NeuralLinkPrediction {
  readonly attrSpan: NeuralSpan;
  readonly attrKind: 0 | 1 | 2;
  readonly targetNameIdx: number;
  readonly conf: number;
  /** Calibrated softmax probabilities `[0..N-1]` for candidate names + `[N]` for NONE. */
  readonly probs: Float32Array;
}

export interface NeuralPrediction {
  readonly bioIds: number[];
  readonly bioLabels: NeuralBioLabel[];
  readonly marginals: number[];
  readonly spans: NeuralSpan[];
  readonly titleAttrs: Array<{ gender: 0 | 1 | 2; genderConf: number; type: 0 | 1 | 2 | 3; typeConf: number }>;
  readonly links: NeuralLinkPrediction[];
}

const DIM = 64;
const CHAR_DIM = 26;
const CHAR_H = 24;
const TOK_CHAR_OUT = 48;
const BLOCK_H = 96;
const LINK_D = 32;

function spanRepr(h: Float32Array, s: number, e: number, out: Float32Array): void {
  const sOff = s * DIM;
  const eOff = (e - 1) * DIM;
  const inv = 1 / Math.max(1, e - s);
  for (let d = 0; d < DIM; d++) {
    out[d] = h[sOff + d];
    out[DIM + d] = h[eOff + d];
    let sum = 0;
    for (let t = s; t < e; t++) sum += h[t * DIM + d];
    out[DIM * 2 + d] = sum * inv;
  }
}

export function runNeuralModel(model: LoadedNeuralModel, tokens: readonly Token[]): NeuralPrediction {
  const T = tokens.length;
  if (T === 0) {
    return { bioIds: [], bioLabels: [], marginals: [], spans: [], titleAttrs: [], links: [] };
  }

  // 1. Factored CharCNN + Token Meta -> x[T, 64] (zero per-token allocations + skip dead padding!)
  const baseBuf = new Uint8Array(MAX_CHARS_PER_TOKEN);
  const caseBuf = new Uint8Array(MAX_CHARS_PER_TOKEN);
  const modBuf = new Uint8Array(MAX_CHARS_PER_TOKEN);
  const toneBuf = new Uint8Array(MAX_CHARS_PER_TOKEN);
  const scriptBuf = new Uint8Array(MAX_CHARS_PER_TOKEN);
  const charBuf = new Float32Array(MAX_CHARS_PER_TOKEN * CHAR_DIM);
  const c3Out = new Float32Array(MAX_CHARS_PER_TOKEN * CHAR_H);
  const c5Out = new Float32Array(MAX_CHARS_PER_TOKEN * CHAR_H);
  const pooled = new Float32Array(CHAR_H * 4);
  const inCat = new Float32Array(TOK_CHAR_OUT + TOKEN_META_DIM);
  const xPre = new Float32Array(DIM);
  const x = new Float32Array(T * DIM);

  for (let t = 0; t < T; t++) {
    const rawLen = encodeTokenCharsInto(tokens[t].clean, baseBuf, caseBuf, modBuf, toneBuf, scriptBuf);
    const L = Math.max(1, rawLen);
    // Only fill positions actually seen by conv5 for t in [0..L-1] (0..min(16, L+2))
    const fillEnd = Math.min(MAX_CHARS_PER_TOKEN, L + 2);
    for (let i = 0; i < fillEnd; i++) {
      const o = i * CHAR_DIM;
      const bOff = baseBuf[i] * 12;
      for (let d = 0; d < 12; d++) charBuf[o + d] = model.embBase[bOff + d];
      const caOff = caseBuf[i] * 4;
      for (let d = 0; d < 4; d++) charBuf[o + 12 + d] = model.embCase[caOff + d];
      const mOff = modBuf[i] * 4;
      for (let d = 0; d < 4; d++) charBuf[o + 16 + d] = model.embMod[mOff + d];
      const tnOff = toneBuf[i] * 4;
      for (let d = 0; d < 4; d++) charBuf[o + 20 + d] = model.embTone[tnOff + d];
      const scOff = scriptBuf[i] * 2;
      charBuf[o + 24] = model.embScript[scOff];
      charBuf[o + 25] = model.embScript[scOff + 1];
    }
    conv1dGelu(charBuf, MAX_CHARS_PER_TOKEN, CHAR_DIM, model.c3W, model.c3B, CHAR_H, 3, c3Out, L);
    conv1dGelu(charBuf, MAX_CHARS_PER_TOKEN, CHAR_DIM, model.c5W, model.c5B, CHAR_H, 5, c5Out, L);

    const invL = 1 / L;
    for (let c = 0; c < CHAR_H; c++) {
      let mx3 = -Infinity, s3 = 0, mx5 = -Infinity, s5 = 0;
      for (let i = 0; i < L; i++) {
        const v3 = c3Out[i * CHAR_H + c];
        const v5 = c5Out[i * CHAR_H + c];
        if (v3 > mx3) mx3 = v3;
        if (v5 > mx5) mx5 = v5;
        s3 += v3;
        s5 += v5;
      }
      pooled[c] = mx3;
      pooled[CHAR_H + c] = s3 * invL;
      pooled[CHAR_H * 2 + c] = mx5;
      pooled[CHAR_H * 3 + c] = s5 * invL;
    }
    linearRow(pooled, 0, model.cProjW, model.cProjB, CHAR_H * 4, TOK_CHAR_OUT, inCat, 0);
    encodeTokenMeta(tokens[t], inCat, TOK_CHAR_OUT);
    linearRow(inCat, 0, model.inProjW, model.inProjB, TOK_CHAR_OUT + TOKEN_META_DIM, DIM, xPre, 0);
    layerNormRow(xPre, 0, model.inNormW, model.inNormB, DIM, x, t * DIM);
  }

  // 2. 6 Pre-Norm Depthwise-Separable Dilated-CNN blocks
  const normed = new Float32Array(T * DIM);
  const dwOut = new Float32Array(T * DIM);
  const pw1Out = new Float32Array(BLOCK_H);
  const pw2Out = new Float32Array(DIM);
  for (const blk of model.blocks) {
    for (let t = 0; t < T; t++) {
      layerNormRow(x, t * DIM, blk.normW, blk.normB, DIM, normed, t * DIM);
    }
    depthwiseConv1dDilated(normed, T, DIM, blk.dwW, blk.dwB, 5, blk.dilation, dwOut);
    for (let t = 0; t < T; t++) {
      linearRow(dwOut, t * DIM, blk.pw1W, blk.pw1B, DIM, BLOCK_H, pw1Out, 0);
      for (let k = 0; k < BLOCK_H; k++) pw1Out[k] = gelu(pw1Out[k]);
      linearRow(pw1Out, 0, blk.pw2W, blk.pw2B, BLOCK_H, DIM, pw2Out, 0);
      const off = t * DIM;
      for (let d = 0; d < DIM; d++) x[off + d] += pw2Out[d];
    }
  }
  const h = new Float32Array(T * DIM);
  for (let t = 0; t < T; t++) {
    layerNormRow(x, t * DIM, model.outNormW, model.outNormB, DIM, h, t * DIM);
  }

  // 3. Head 1: BIO emissions + BIO-masked Viterbi + Forward-Backward marginals
  const C = NUM_BIO_LABELS;
  const emit = new Float32Array(T * C);
  for (let t = 0; t < T; t++) {
    linearRow(h, t * DIM, model.bioW, model.bioB, DIM, C, emit, t * C);
  }
  const NEG = -1e4;
  const dp = new Float32Array(T * C);
  const back = new Int8Array(T * C);
  for (let c = 0; c < C; c++) {
    dp[c] = (model.startValid[c] ? model.crfStart[c] : NEG) + emit[c];
  }
  for (let t = 1; t < T; t++) {
    const prevOff = (t - 1) * C;
    const curOff = t * C;
    for (let j = 0; j < C; j++) {
      let best = -Infinity;
      let bestI = 0;
      for (let i = 0; i < C; i++) {
        const tr = model.validMask[i * C + j] ? model.crfTrans[i * C + j] : NEG;
        const sc = dp[prevOff + i] + tr;
        if (sc > best) {
          best = sc;
          bestI = i;
        }
      }
      dp[curOff + j] = best + emit[curOff + j];
      back[curOff + j] = bestI;
    }
  }
  let bestLast = 0;
  let bestScore = -Infinity;
  for (let c = 0; c < C; c++) {
    const sc = dp[(T - 1) * C + c] + model.crfEnd[c];
    if (sc > bestScore) {
      bestScore = sc;
      bestLast = c;
    }
  }
  const bioIds = new Array<number>(T);
  bioIds[T - 1] = bestLast;
  for (let t = T - 2; t >= 0; t--) {
    bioIds[t] = back[(t + 1) * C + bioIds[t + 1]];
  }

  // Forward-backward (BIO-masked!) for calibrated per-token marginals
  const alpha = new Float32Array(T * C);
  const beta = new Float32Array(T * C);
  const tmp = new Float32Array(C);
  for (let c = 0; c < C; c++) alpha[c] = (model.startValid[c] ? model.crfStart[c] : NEG) + emit[c];
  for (let t = 1; t < T; t++) {
    const pOff = (t - 1) * C;
    const cOff = t * C;
    for (let j = 0; j < C; j++) {
      for (let i = 0; i < C; i++) {
        const tr = model.validMask[i * C + j] ? model.crfTrans[i * C + j] : NEG;
        tmp[i] = alpha[pOff + i] + tr;
      }
      alpha[cOff + j] = logSumExp(tmp, C) + emit[cOff + j];
    }
  }
  for (let c = 0; c < C; c++) {
    beta[(T - 1) * C + c] = model.crfEnd[c];
    tmp[c] = alpha[(T - 1) * C + c] + model.crfEnd[c];
  }
  const logZ = logSumExp(tmp, C);
  for (let t = T - 2; t >= 0; t--) {
    const cOff = t * C;
    const nOff = (t + 1) * C;
    for (let i = 0; i < C; i++) {
      for (let j = 0; j < C; j++) {
        const tr = model.validMask[i * C + j] ? model.crfTrans[i * C + j] : NEG;
        tmp[j] = tr + emit[nOff + j] + beta[nOff + j];
      }
      beta[cOff + i] = logSumExp(tmp, C);
    }
  }
  const marginals = new Array<number>(T);
  const bioLabels: NeuralBioLabel[] = new Array(T);
  for (let t = 0; t < T; t++) {
    const tag = bioIds[t];
    bioLabels[t] = NEURAL_BIO_LABELS[tag];
    marginals[t] = Math.min(1, Math.max(0, Math.exp(alpha[t * C + tag] + beta[t * C + tag] - logZ)));
  }

  // Extract spans
  const spans: NeuralSpan[] = [];
  for (let i = 0; i < T; ) {
    const lbl = bioLabels[i];
    if (lbl.startsWith('B-')) {
      const kind = lbl.slice(2) as NeuralSpan['label'];
      let j = i + 1;
      let minP = marginals[i];
      while (j < T && bioLabels[j] === `I-${kind}`) {
        if (marginals[j] < minP) minP = marginals[j];
        j++;
      }
      spans.push({ label: kind, tStart: i, tEnd: j, confidence: minP });
      i = j;
    } else {
      i++;
    }
  }

  // 4. Head 2: TITLE attributes
  const titleSpans = spans.filter(s => s.label === 'TITLE');
  const pooledTit = new Float32Array(DIM);
  const gLogits = new Float32Array(3);
  const tLogits = new Float32Array(4);
  const titleAttrs = titleSpans.map(ts => {
    const inv = 1 / Math.max(1, ts.tEnd - ts.tStart);
    for (let d = 0; d < DIM; d++) {
      let sum = 0;
      for (let t = ts.tStart; t < ts.tEnd; t++) sum += h[t * DIM + d];
      pooledTit[d] = sum * inv;
    }
    linearRow(pooledTit, 0, model.tGenW, model.tGenB, DIM, 3, gLogits, 0);
    softmaxInplace(gLogits, 3);
    linearRow(pooledTit, 0, model.tTypeW, model.tTypeB, DIM, 4, tLogits, 0);
    softmaxInplace(tLogits, 4);
    let gBest = 0, tBest = 0;
    for (let k = 1; k < 3; k++) if (gLogits[k] > gLogits[gBest]) gBest = k;
    for (let k = 1; k < 4; k++) if (tLogits[k] > tLogits[tBest]) tBest = k;
    return {
      gender: gBest as 0 | 1 | 2,
      genderConf: gLogits[gBest],
      type: tBest as 0 | 1 | 2 | 3,
      typeConf: tLogits[tBest],
    };
  });

  // 5. Head 3: Biaffine 32d + 10d pair geometry
  const nameSpans = spans.filter(s => s.label === 'NAME');
  const attrSpans = spans.filter(s => s.label === 'TITLE' || s.label === 'DOB' || s.label === 'DOC');
  const repBuf = new Float32Array(DIM * 3);
  const nameProj = new Float32Array((nameSpans.length + 1) * LINK_D);
  for (let ni = 0; ni < nameSpans.length; ni++) {
    spanRepr(h, nameSpans[ni].tStart, nameSpans[ni].tEnd, repBuf);
    linearRow(repBuf, 0, model.nameMlpW, model.nameMlpB, DIM * 3, LINK_D, nameProj, ni * LINK_D);
    for (let d = 0; d < LINK_D; d++) nameProj[ni * LINK_D + d] = gelu(nameProj[ni * LINK_D + d]);
  }
  for (let d = 0; d < LINK_D; d++) nameProj[nameSpans.length * LINK_D + d] = model.noneVec[d];

  // O(1) blank-line prefix sum (replaces O(A * N * T) scan that froze on huge pastes!)
  const blankPrefix = new Int32Array(T + 1);
  for (let k = 0; k < T; k++) {
    blankPrefix[k + 1] = blankPrefix[k] + (tokens[k].kind === 'blank_nl' ? 1 : 0);
  }
  const hasBlankBetween = (a: number, b: number): boolean => {
    const lo = a < b ? a : b;
    const hi = a < b ? b : a;
    return blankPrefix[hi] > blankPrefix[lo];
  };

  const aProj = new Float32Array(LINK_D);
  const aU = new Float32Array(LINK_D);
  const pf = new Float32Array(10);
  const ordCount = [0, 0, 0];
  const links = attrSpans.map(as => {
    const ak: 0 | 1 | 2 = as.label === 'TITLE' ? 0 : as.label === 'DOB' ? 1 : 2;
    const aOrd = ordCount[ak]++;
    spanRepr(h, as.tStart, as.tEnd, repBuf);
    linearRow(repBuf, 0, model.attrMlpW, model.attrMlpB, DIM * 3, LINK_D, aProj, 0);
    for (let d = 0; d < LINK_D; d++) aProj[d] = gelu(aProj[d]);
    for (let j = 0; j < LINK_D; j++) {
      let sum = 0;
      for (let i = 0; i < LINK_D; i++) sum += aProj[i] * model.biaffineU[i * LINK_D + j];
      aU[j] = sum;
    }
    const N = nameSpans.length;
    const scores = new Float32Array(N + 1);
    for (let ni = 0; ni <= N; ni++) {
      let sc = 0;
      const nOff = ni * LINK_D;
      for (let j = 0; j < LINK_D; j++) sc += aU[j] * nameProj[nOff + j];
      if (ni < N) {
        const at = tokens[as.tStart];
        const nt = tokens[nameSpans[ni].tStart];
        computePairFeatures(
          at.lineIdx, as.tStart, at.tabColIdx, aOrd, ak,
          nt.lineIdx, nameSpans[ni].tStart, nt.tabColIdx, ni,
          hasBlankBetween(as.tStart, nameSpans[ni].tStart), pf, 0,
        );
        for (let p = 0; p < 10; p++) sc += pf[p] * model.pairW[p];
      }
      scores[ni] = sc;
    }
    softmaxInplace(scores, N + 1);
    let best = 0;
    for (let k = 1; k <= N; k++) if (scores[k] > scores[best]) best = k;
    return {
      attrSpan: as,
      attrKind: ak,
      targetNameIdx: best < N ? best : -1,
      conf: scores[best],
      probs: scores,
    };
  });

  return { bioIds, bioLabels, marginals, spans, titleAttrs, links };
}
