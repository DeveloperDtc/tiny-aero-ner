/**
 * Pure Hybrid entry point (0 KB CRF weights bundled — recommended for LBA / RevoPush OTA!).
 */

import { parsePassengersCore } from './core.ts';
import type { ParseOptions, ParseResult } from './types.ts';

export * from './types.ts';
export { civilDateToLocalNoonIso, processString } from './adapters/lba.ts';
export { inferPaxTypeFromDob } from './validate.ts';

export function parsePassengers(
  rawInput: string,
  opts: Omit<ParseOptions, 'useCrf'> = {},
): ParseResult {
  return parsePassengersCore(rawInput, { ...opts, useCrf: false }, null);
}
