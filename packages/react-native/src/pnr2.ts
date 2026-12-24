import type { ModelCapability, ModelVariant, Pnr2HeaderMeta } from './types';

export const PACKAGE_VERSION = '1.0.1';

const VALID_CAPABILITIES = new Set<string>([
  'passengers',
  'contact',
  'invoice',
]);

function isModelVariant(value: unknown): value is ModelVariant {
  return value === 'passengers' || value === 'extended';
}

function isModelCapability(value: unknown): value is ModelCapability {
  return typeof value === 'string' && VALID_CAPABILITIES.has(value);
}

function decodeUtf8(bytes: Uint8Array): string {
  const TextDecoderCtor = (
    globalThis as {
      TextDecoder?: new (label?: string) => {
        decode(input: Uint8Array): string;
      };
    }
  ).TextDecoder;

  if (typeof TextDecoderCtor === 'function') {
    try {
      return new TextDecoderCtor('utf-8').decode(bytes);
    } catch {
      // Fall back to pure-JS UTF-8 decoding on Hermes builds without TextDecoder support.
    }
  }

  const parts: string[] = [];
  let i = 0;
  const len = bytes.length;
  while (i < len) {
    const b0 = bytes[i] ?? 0;
    i += 1;
    if (b0 < 0x80) {
      parts.push(String.fromCharCode(b0));
    } else if (b0 >= 0xc2 && b0 <= 0xdf && i < len) {
      const b1 = bytes[i] ?? 0;
      i += 1;
      if (b1 >= 0x80 && b1 <= 0xbf) {
        parts.push(String.fromCharCode((b0 - 0xc0) * 64 + (b1 - 0x80)));
      } else {
        parts.push('\uFFFD');
      }
    } else if (b0 >= 0xe0 && b0 <= 0xef && i + 1 < len) {
      const b1 = bytes[i] ?? 0;
      const b2 = bytes[i + 1] ?? 0;
      i += 2;
      if (b1 >= 0x80 && b1 <= 0xbf && b2 >= 0x80 && b2 <= 0xbf) {
        const cp = (b0 - 0xe0) * 4096 + (b1 - 0x80) * 64 + (b2 - 0x80);
        parts.push(String.fromCharCode(cp));
      } else {
        parts.push('\uFFFD');
      }
    } else if (b0 >= 0xf0 && b0 <= 0xf4 && i + 2 < len) {
      const b1 = bytes[i] ?? 0;
      const b2 = bytes[i + 1] ?? 0;
      const b3 = bytes[i + 2] ?? 0;
      i += 3;
      if (
        b1 >= 0x80 &&
        b1 <= 0xbf &&
        b2 >= 0x80 &&
        b2 <= 0xbf &&
        b3 >= 0x80 &&
        b3 <= 0xbf
      ) {
        const cp =
          (b0 - 0xf0) * 262144 +
          (b1 - 0x80) * 4096 +
          (b2 - 0x80) * 64 +
          (b3 - 0x80);
        if (cp >= 0x10000 && cp <= 0x10ffff) {
          parts.push(String.fromCodePoint(cp));
        } else {
          parts.push('\uFFFD');
        }
      } else {
        parts.push('\uFFFD');
      }
    } else {
      parts.push('\uFFFD');
    }
  }

  return parts.join('');
}

/**
 * Validates the 4-byte `PNR2` magic header (`"PNR2"`) and little-endian
 * `uint32` metadata length prefix.
 *
 * Mirrors `HybridTinyAeroNer::validatePnr2Header` in C++ and
 * `unpackPnr2Weights` in the pure-TS neural runtime.
 */
export function isValidPnr2Buffer(weightsBuffer: ArrayBuffer): boolean {
  if (!weightsBuffer || weightsBuffer.byteLength < 8) {
    return false;
  }

  const bytes = new Uint8Array(weightsBuffer);
  if (
    bytes[0] !== 0x50 || // 'P'
    bytes[1] !== 0x4e || // 'N'
    bytes[2] !== 0x52 || // 'R'
    bytes[3] !== 0x32 // '2'
  ) {
    return false;
  }

  const view = new DataView(weightsBuffer);
  const metaLen = view.getUint32(4, true);
  return metaLen > 0 && metaLen <= weightsBuffer.byteLength - 8;
}

/**
 * Safely parses the UTF-8 JSON metadata header from a `PNR2` binary buffer
 * without loading weights into native C++ memory.
 *
 * Returns `null` for invalid, truncated, or malformed buffers.
 */
export function readPnr2HeaderMeta(
  weightsBuffer: ArrayBuffer
): Pnr2HeaderMeta | null {
  if (!isValidPnr2Buffer(weightsBuffer)) {
    return null;
  }

  const view = new DataView(weightsBuffer);
  const metaLen = view.getUint32(4, true);
  if (metaLen === 0 || 8 + metaLen > weightsBuffer.byteLength) {
    return null;
  }

  let parsed: unknown;
  try {
    const headerBytes = new Uint8Array(weightsBuffer, 8, metaLen);
    parsed = JSON.parse(decodeUtf8(headerBytes));
  } catch {
    return null;
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null;
  }

  const record = parsed as Record<string, unknown>;
  if (typeof record.version !== 'number' || !Number.isFinite(record.version)) {
    return null;
  }

  let variant: ModelVariant | undefined;
  if (isModelVariant(record.variant)) {
    variant = record.variant;
  }

  let capabilities: readonly ModelCapability[] | undefined;
  if (Array.isArray(record.capabilities)) {
    const filtered = record.capabilities.filter(isModelCapability);
    if (filtered.length > 0) {
      capabilities = filtered;
    }
  }

  let config: Readonly<Record<string, unknown>> | undefined;
  if (
    typeof record.config === 'object' &&
    record.config !== null &&
    !Array.isArray(record.config)
  ) {
    config = record.config as Readonly<Record<string, unknown>>;
  }

  return {
    version: record.version,
    ...(variant !== undefined ? { variant } : {}),
    ...(capabilities !== undefined ? { capabilities } : {}),
    ...(config !== undefined ? { config } : {}),
  };
}
