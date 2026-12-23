/**
 * Drop-in adapter matching LBA App's `processString(strInput): QuickInputPassengerInfo[]`.
 *
 * Round 2 consensus conversions:
 *  - Core emits civil date `'YYYY-MM-DD'`; adapter converts to local-noon ISO
 *    (`new Date(y, m - 1, d, 12).toISOString()`) so local dayjs formatting never shifts a day
 *    even across UTC-10..UTC+11 timezones.
 *  - `data` contains accepted fields only (zero silent autofill of unreviewed candidates).
 *  - Note: Gender.FEMALE === 0 (never truthy-check gender!).
 */

import { parseCivilDate } from '../detect/dob.ts';
import { parsePassengersCore } from '../core.ts';
import {
  LBA_Gender,
  LBA_Identify,
  LBA_PassengerType,
} from '../types.ts';
import type {
  ParseOptions,
  QuickInputPassengerInfo,
} from '../types.ts';

export function civilDateToLocalNoonIso(civil: string): string | undefined {
  const p = parseCivilDate(civil);
  if (!p) return undefined;
  return new Date(p.y, p.m - 1, p.d, 12, 0, 0, 0).toISOString();
}

export function processString(
  strInput: string,
  opts: ParseOptions = {},
): QuickInputPassengerInfo[] {
  const res = parsePassengersCore(strInput, { ...opts, useCrf: false }, null);
  return res.passengers.map(p => {
    const out: QuickInputPassengerInfo = {};
    const d = p.data;
    if (d.fullName) out.fullName = d.fullName;
    if (d.surname) out.surname = d.surname;
    if (d.givenName) out.givenName = d.givenName;
    if (d.gender !== undefined) {
      out.gender = d.gender === 'M' ? LBA_Gender.MALE : LBA_Gender.FEMALE;
    }
    if (d.type !== undefined) {
      out.type = LBA_PassengerType[d.type];
    }
    if (d.birthday) {
      out.birthday = civilDateToLocalNoonIso(d.birthday);
    }
    if (d.documentCode && d.documentType) {
      out.documentCode = d.documentCode;
      out.documentType = d.documentType === 'PASSPORT' ? LBA_Identify.P : LBA_Identify.I;
    }
    return out;
  });
}
