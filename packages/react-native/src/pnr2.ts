export const PACKAGE_VERSION = '0.1.0';

/**
 * Validates the 4-byte `PNR2` magic header (`"PNR2"`) and little-endian
 * `uint32` metadata length prefix.
 *
 * Mirrors `HybridTinyAeroNer::validatePnr2Header` in C++ and
 * `unpackPnr2Weights` in the pure-TS neural runtime.
 */
export function isValidPnr2Buffer(weightsBuffer: ArrayBuffer): boolean {
  if (weightsBuffer.byteLength < 8) {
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
