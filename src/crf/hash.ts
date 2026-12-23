/**
 * 32-bit FNV-1a hash used identically by TS CRF decoder and Python exporter.
 */
export function fnv1a32(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i);
    // Encode UTF-8 bytes without allocating TextEncoder for speed in Hermes/Node
    if (code < 0x80) {
      h ^= code;
      h = Math.imul(h, 0x01000193);
    } else if (code < 0x800) {
      h ^= 0xc0 | (code >> 6);
      h = Math.imul(h, 0x01000193);
      h ^= 0x80 | (code & 0x3f);
      h = Math.imul(h, 0x01000193);
    } else {
      h ^= 0xe0 | (code >> 12);
      h = Math.imul(h, 0x01000193);
      h ^= 0x80 | ((code >> 6) & 0x3f);
      h = Math.imul(h, 0x01000193);
      h ^= 0x80 | (code & 0x3f);
      h = Math.imul(h, 0x01000193);
    }
  }
  return h >>> 0;
}
