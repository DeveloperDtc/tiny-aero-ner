/**
 * Pure-TypeScript Float32Array math kernels & `PNR2` INT8 unpacker for `HierSepCNN_CRF`.
 * Zero external dependencies, zero TS enums, 100% Hermes & Expo Go safe.
 */

export interface TensorMeta {
  readonly name: string;
  readonly dtype: 'i8' | 'f32';
  readonly shape: readonly number[];
  readonly offset: number;
  readonly byteLength: number;
  readonly scalesOffset: number;
  readonly scalesLength: number;
}

export interface UnpackedTensor {
  readonly data: Float32Array;
  readonly shape: readonly number[];
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_LUT = new Int16Array(128).fill(-1);
for (let i = 0; i < B64_CHARS.length; i++) B64_LUT[B64_CHARS.charCodeAt(i)] = i;

export function base64ToUint8Array(b64: string): Uint8Array {
  let len = b64.length;
  while (len > 0 && b64.charCodeAt(len - 1) === 61) len--; // strip '='
  const outLen = Math.floor((len * 3) / 4);
  const out = new Uint8Array(outLen);
  let p = 0;
  for (let i = 0; i < len; i += 4) {
    const a = B64_LUT[b64.charCodeAt(i)];
    const b = i + 1 < len ? B64_LUT[b64.charCodeAt(i + 1)] : 0;
    const c = i + 2 < len ? B64_LUT[b64.charCodeAt(i + 2)] : 0;
    const d = i + 3 < len ? B64_LUT[b64.charCodeAt(i + 3)] : 0;
    out[p++] = (a << 2) | (b >> 4);
    if (p < outLen) out[p++] = ((b & 15) << 4) | (c >> 2);
    if (p < outLen) out[p++] = ((c & 3) << 6) | d;
  }
  return out;
}

/**
 * Unpack `PNR2` per-channel symmetric INT8 binary into Float32Array tensors ONCE at load time.
 * (Hermes/V8 Float32Array matmuls run faster than JS INT8 dequant inside inner loops.)
 */
export function unpackPnr2Weights(bytes: Uint8Array): Map<string, UnpackedTensor> {
  if (
    bytes.length < 8 ||
    bytes[0] !== 80 || // 'P'
    bytes[1] !== 78 || // 'N'
    bytes[2] !== 82 || // 'R'
    bytes[3] !== 50    // '2'
  ) {
    throw new Error('Invalid PNR2 weight magic header');
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const metaLen = dv.getUint32(4, true);
  let metaJson = '';
  for (let i = 0; i < metaLen; i++) {
    metaJson += String.fromCharCode(bytes[8 + i]);
  }
  const meta = JSON.parse(metaJson) as { version: number; tensors: TensorMeta[] };
  const padMeta = (4 - ((8 + metaLen) % 4)) % 4;
  const dataBase = 8 + metaLen + padMeta;

  const map = new Map<string, UnpackedTensor>();
  for (const t of meta.tensors) {
    if (t.dtype === 'f32') {
      const count = t.byteLength >> 2;
      const out = new Float32Array(count);
      const start = dataBase + t.offset;
      for (let i = 0; i < count; i++) {
        out[i] = dv.getFloat32(start + i * 4, true);
      }
      map.set(t.name, { data: out, shape: t.shape });
    } else {
      const rows = t.shape[0];
      const cols = Math.floor(t.byteLength / rows);
      const out = new Float32Array(t.byteLength);
      const qStart = dataBase + t.offset;
      const sStart = dataBase + t.scalesOffset;
      for (let r = 0; r < rows; r++) {
        const scale = dv.getFloat32(sStart + r * 4, true);
        const rOff = r * cols;
        for (let c = 0; c < cols; c++) {
          const q = (bytes[qStart + rOff + c] << 24) >> 24; // signed int8
          out[rOff + c] = q * scale;
        }
      }
      map.set(t.name, { data: out, shape: t.shape });
    }
  }
  return map;
}

/** Exact PyTorch `F.gelu` (erf-based) using Abramowitz & Stegun approximation (< 1.5e-7 error). */
export function gelu(x: number): number {
  const z = x * 0.7071067811865475; // 1/sqrt(2)
  const sign = z < 0 ? -1 : 1;
  const az = Math.abs(z);
  const t = 1 / (1 + 0.3275911 * az);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) * Math.exp(-az * az);
  return 0.5 * x * (1 + sign * y);
}

export function softmaxInplace(arr: Float32Array, len: number): void {
  let max = -Infinity;
  for (let i = 0; i < len; i++) if (arr[i] > max) max = arr[i];
  let sum = 0;
  for (let i = 0; i < len; i++) {
    const e = Math.exp(arr[i] - max);
    arr[i] = e;
    sum += e;
  }
  const inv = sum > 0 ? 1 / sum : 0;
  for (let i = 0; i < len; i++) arr[i] *= inv;
}

export function logSumExp(arr: Float32Array, len: number): number {
  let max = -Infinity;
  for (let i = 0; i < len; i++) if (arr[i] > max) max = arr[i];
  if (!Number.isFinite(max)) return max;
  let sum = 0;
  for (let i = 0; i < len; i++) sum += Math.exp(arr[i] - max);
  return max + Math.log(sum);
}

export function layerNormRow(
  x: Float32Array,
  xOff: number,
  w: Float32Array,
  b: Float32Array,
  dim: number,
  out: Float32Array,
  outOff: number,
): void {
  let mean = 0;
  for (let i = 0; i < dim; i++) mean += x[xOff + i];
  mean /= dim;
  let varSum = 0;
  for (let i = 0; i < dim; i++) {
    const d = x[xOff + i] - mean;
    varSum += d * d;
  }
  const invStd = 1 / Math.sqrt(varSum / dim + 1e-5);
  for (let i = 0; i < dim; i++) {
    out[outOff + i] = (x[xOff + i] - mean) * invStd * w[i] + b[i];
  }
}

export function linearRow(
  x: Float32Array,
  xOff: number,
  w: Float32Array,
  b: Float32Array | null,
  inDim: number,
  outDim: number,
  out: Float32Array,
  outOff: number,
): void {
  for (let o = 0; o < outDim; o++) {
    let acc = b ? b[o] : 0;
    const wOff = o * inDim;
    for (let i = 0; i < inDim; i++) {
      acc += x[xOff + i] * w[wOff + i];
    }
    out[outOff + o] = acc;
  }
}

/**
 * Conv1d over `[len, inC]` layout -> `[outLen, outC]` with symmetric padding `(k-1)/2` and GELU.
 * Computing only `0..outLen-1` (while reading full padded `x[0..len-1]`) is mathematically
 * identical to PyTorch padded pooling and skips ~83% of dead CharCNN FLOPs on short tokens!
 */
export function conv1dGelu(
  x: Float32Array,
  len: number,
  inC: number,
  w: Float32Array, // [outC, inC, k]
  b: Float32Array,
  outC: number,
  k: number,
  out: Float32Array,
  outLen: number = len,
): void {
  const pad = (k - 1) >> 1;
  const limit = Math.min(len, outLen);
  for (let t = 0; t < limit; t++) {
    const tOutOff = t * outC;
    for (let o = 0; o < outC; o++) {
      let acc = b[o];
      const woBase = o * inC * k;
      for (let c = 0; c < inC; c++) {
        const woc = woBase + c * k;
        for (let j = 0; j < k; j++) {
          const srcT = t + j - pad;
          if (srcT >= 0 && srcT < len) {
            acc += x[srcT * inC + c] * w[woc + j];
          }
        }
      }
      out[tOutOff + o] = gelu(acc);
    }
  }
}

/** Depthwise Conv1d with dilation over `[T, D]` layout -> `[T, D]`. */
export function depthwiseConv1dDilated(
  x: Float32Array,
  seqT: number,
  dim: number,
  w: Float32Array, // [dim, 1, k]
  b: Float32Array,
  k: number,
  dilation: number,
  out: Float32Array,
): void {
  const pad = ((k - 1) >> 1) * dilation;
  for (let t = 0; t < seqT; t++) {
    const tOff = t * dim;
    for (let d = 0; d < dim; d++) {
      let acc = b[d];
      const wd = d * k;
      for (let j = 0; j < k; j++) {
        const srcT = t + j * dilation - pad;
        if (srcT >= 0 && srcT < seqT) {
          acc += x[srcT * dim + d] * w[wd + j];
        }
      }
      out[tOff + d] = acc;
    }
  }
}
