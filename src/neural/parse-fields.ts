/**
 * Minimal pure deterministic span parsers for Track B neural PassengerNER.
 * Zero language heuristics, zero surname/stopword dictionaries — only calendar math,
 * CCCD circular-07/2016 validation, and ASCII name normalization (`rxFullName`).
 */

import { formatCivilDate, isValidCivilDate } from '../detect/dob.ts';
import { isValidVnProvinceCode, MONTH_MAP } from '../lexicon.ts';
import { cleanNameAscii } from '../normalize.ts';
import type { DocTypeCode, GenderCode, ReasonCode } from '../types.ts';

export function parseNeuralNameSpan(rawSpan: string): {
  fullName: string;
  surname?: string;
  givenName?: string;
  reasons: ReasonCode[];
} {
  let fullName = '';
  let surname: string | undefined;
  let givenName: string | undefined;
  if (rawSpan.includes('/')) {
    const pts = rawSpan.split('/').map(p => cleanNameAscii(p)).filter(Boolean);
    if (pts.length >= 2) {
      surname = pts[0];
      givenName = pts.slice(1).join(' ');
      fullName = `${surname} ${givenName}`;
    } else {
      fullName = cleanNameAscii(rawSpan);
    }
  } else {
    fullName = cleanNameAscii(rawSpan);
    const sp = fullName.indexOf(' ');
    if (sp > 0) {
      surname = fullName.slice(0, sp);
      givenName = fullName.slice(sp + 1);
    }
  }
  const reasons: ReasonCode[] = [];
  if (fullName && !fullName.includes(' ')) reasons.push('SINGLE_WORD_NAME');
  return { fullName, surname, givenName, reasons };
}

export interface ParsedNeuralDate {
  iso?: string;
  /** True when the span looked like a clock time, DOI/EXP, or garbage (should not evict a real DOB). */
  notDob?: boolean;
  reasons: ReasonCode[];
}

export function parseNeuralDateSpan(
  rawSpan: string,
  todayIso: string,
  opts?: { hasNonDobCue?: boolean },
): ParsedNeuralDate {
  const s = rawSpan.trim();
  if (!s) return { notDob: true, reasons: [] };

  // Hard guard: never accept clock times (`14:05`, `[14:05]`, `21h15`) as DOB!
  if (/^\[?\d{1,2}[:hH]\d{2}\]?$/.test(s)) {
    return { notDob: true, reasons: [] };
  }
  // If explicitly cued as issue/expiry date (`Ngày cấp`, `DOI`, `EXP`, `HSD`, `Hết hạn`)
  if (opts?.hasNonDobCue) {
    return { notDob: true, reasons: ['DOC_EXPIRED_OR_EXPIRY_CUE'] };
  }

  const refYear = Number(todayIso.slice(0, 4)) || 2026;
  const reasons: ReasonCode[] = [];

  // Detect OCR corruption (`O` / `o` for `0`, doubled slashes `//` or `--`) — flag `LOW_CONFIDENCE`!
  let work = s;
  let ocrRepaired = false;
  if (/\/\s*\/|-\s*-|\.\s*\./.test(work)) {
    work = work.replace(/\/\s*\//g, '/').replace(/-\s*-/g, '-').replace(/\.\s*\./g, '.');
    ocrRepaired = true;
  }
  if (/[Oo](?=\d)|(?<=\d)[Oo]/.test(work)) {
    work = work.replace(/[Oo]/g, '0');
    ocrRepaired = true;
  }
  if (ocrRepaired) reasons.push('LOW_CONFIDENCE');

  const finalize = (y: number, m: number, d: number, twoDigit: boolean): ParsedNeuralDate => {
    if (!isValidCivilDate(y, m, d)) {
      return { reasons: ['INVALID_DOB'] };
    }
    const iso = formatCivilDate(y, m, d);
    // Reject future dates (`iso > todayIso`) — NEVER fold expiry dates like `15MAR30` to `1930-03-15`!
    if (iso > todayIso) {
      return { notDob: true, reasons: ['DOB_OUT_OF_RANGE'] };
    }
    if (twoDigit && y >= 2000) reasons.push('TWO_DIGIT_YEAR');
    return { iso, reasons };
  };

  // Resolves `YYYY`, `YY` (expiry guard +1..+15y), or Vietnamese `2k*` shorthand (`2k`->2000, `2k10`->2010).
  const resolveYear = (yStr: string): { year?: number; twoDigit: boolean; err?: ParsedNeuralDate } => {
    if (/^2[kK]\d{0,2}$/.test(yStr)) {
      const y = 2000 + (yStr.length > 2 ? Number(yStr.slice(2)) : 0);
      if (y > refYear) return { twoDigit: false, err: { notDob: true, reasons: ['DOB_OUT_OF_RANGE'] } };
      return { year: y, twoDigit: false };
    }
    if (!/^\d{2}$|^\d{4}$/.test(yStr)) return { twoDigit: false, err: { reasons: ['INVALID_DOB'] } };
    let y = Number(yStr);
    const twoDigit = yStr.length === 2;
    if (twoDigit) {
      const cent = Math.floor(refYear / 100) * 100;
      const cand2000 = cent + y;
      // Years 1..15 in the future (`2027..2041`) are almost always passport expiry (`15MAR30`), NOT 1930 DOB!
      if (cand2000 > refYear && cand2000 <= refYear + 15) {
        return { twoDigit: true, err: { notDob: true, reasons: ['DOC_EXPIRED_OR_EXPIRY_CUE'] } };
      }
      y = cand2000 > refYear ? cent - 100 + y : cand2000;
    }
    return { year: y, twoDigit };
  };

  // Vietnamese prose: "15 tháng 3 năm 1995" / "12 tháng 9 năm 89" / "12 tháng 9 năm 2k"
  const mVn = work.match(/^(\d{1,2})\s*th[aá]ng\s*(\d{1,2})\s*n[aă]m\s*(\d{2,4}|2[kK]\d{0,2})$/i);
  if (mVn) {
    const ry = resolveYear(mVn[3]);
    if (ry.err || ry.year === undefined) return ry.err ?? { reasons: ['INVALID_DOB'] };
    return finalize(ry.year, Number(mVn[2]), Number(mVn[1]), ry.twoDigit);
  }

  // GDS alphanumeric: "15MAR1995" / "15MAR95" / "15MAR30"
  const mGds = work.toUpperCase().match(/^(\d{1,2})\s*([A-Z]{3,9})\s*(\d{2,4})$/);
  if (mGds && MONTH_MAP[mGds[2].toLowerCase()]) {
    const ry = resolveYear(mGds[3]);
    if (ry.err || ry.year === undefined) return ry.err ?? { reasons: ['INVALID_DOB'] };
    return finalize(ry.year, MONTH_MAP[mGds[2].toLowerCase()], Number(mGds[1]), ry.twoDigit);
  }

  // Numeric separated (anchored): YYYY-MM-DD / DD/MM/YYYY / DD-MM-YY / DD.MM.YYYY / DD/MM/2k5
  const mSep = work.match(/^(\d{1,4})\s*[\/\-.]\s*(\d{1,2})\s*[\/\-.]\s*(\d{2,4}|2[kK]\d{0,2})$/);
  if (mSep) {
    let a = Number(mSep[1]);
    let b = Number(mSep[2]);
    if (mSep[1].length === 4 && /^\d{2}$/.test(mSep[3])) {
      return finalize(a, b, Number(mSep[3]), false);
    }
    if (mSep[1].length > 2) return { reasons: ['INVALID_DOB'] };
    const ry = resolveYear(mSep[3]);
    if (ry.err || ry.year === undefined) return ry.err ?? { reasons: ['INVALID_DOB'] };
    if (a <= 12 && b > 12 && b <= 31) {
      const tmp = a; a = b; b = tmp;
      reasons.push('AMBIGUOUS_DATE_ORDER');
    }
    return finalize(ry.year, b, a, ry.twoDigit);
  }

  // Compact 8 digits DDMMYYYY (strictly anchored — no digit stripping from arbitrary junk!)
  if (/^\d{8}$/.test(work)) {
    const d = Number(work.slice(0, 2));
    const m = Number(work.slice(2, 4));
    const y = Number(work.slice(4, 8));
    return finalize(y, m, d, false);
  }

  return { reasons: ['INVALID_DOB'] };
}

export interface ParsedNeuralDoc {
  docType?: DocTypeCode;
  docCode?: string;
  alternatives?: string[];
  cccdGender?: GenderCode;
  cccdBirthYear?: number;
  reasons: ReasonCode[];
}

export function parseNeuralDocSpan(
  rawSpan: string,
  hasPassportCue = false,
  hasCmndCue = false,
): ParsedNeuralDoc {
  let cleaned = rawSpan.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!cleaned) return { reasons: [] };

  // Strip glued document labels (`CCCD001095123456`, `CMND012345678`, `HC1234567`, `PP1234567`)
  let gluedPassportCue = false;
  let gluedCmndCue = false;
  if (/^CCCD\d{9,12}$/.test(cleaned)) {
    cleaned = cleaned.slice(4);
  } else if (/^CMND\d{9,12}$/.test(cleaned)) {
    cleaned = cleaned.slice(4);
    gluedCmndCue = true;
  } else if (/^(?:HC|PP)[A-Z0-9]{6,12}$/.test(cleaned)) {
    cleaned = cleaned.slice(2);
    gluedPassportCue = true;
  }

  const passportCued = hasPassportCue || gluedPassportCue;
  const cmndCued = hasCmndCue || gluedCmndCue;

  // Hard safety guard: never treat VN mobile / landline as document
  if (/^(?:0[35789]\d{8}|84[35789]\d{8}|02\d{9})$/.test(cleaned)) {
    return { reasons: ['PHONE_REJECTED_AS_DOC'] };
  }
  // Reject 4-digit flight numbers (`VN210`, `VJ123`)
  if (/^(?:VN|VJ|QH|VU|BL)\d{3,4}$/.test(cleaned)) {
    return { reasons: ['FLIGHT_NO_REJECTED'] };
  }

  // Standard 12-digit Vietnamese CCCD
  if (/^\d{12}$/.test(cleaned)) {
    const provOk = isValidVnProvinceCode(cleaned.slice(0, 3));
    const cd = Number(cleaned[3]);
    const yy = Number(cleaned.slice(4, 6));
    const reasons: ReasonCode[] = provOk ? [] : ['CCCD_UNKNOWN_PROVINCE'];
    if (cd >= 0 && cd <= 3) {
      return {
        docType: 'CCCD',
        docCode: cleaned,
        cccdGender: cd % 2 === 0 ? 'M' : 'F',
        cccdBirthYear: (cd <= 1 ? 1900 : 2000) + yy,
        reasons,
      };
    }
    return { docType: 'CCCD', docCode: cleaned, reasons };
  }

  // 9-digit CMND
  if (/^\d{9}$/.test(cleaned)) {
    return { docType: 'CCCD', docCode: cleaned, reasons: cmndCued ? [] : ['CMND_UNCUED_REVIEW'] };
  }

  // 10-11 digit CCCD missing leading zero(s)
  if (/^\d{10,11}$/.test(cleaned)) {
    return {
      docType: 'CCCD',
      docCode: cleaned,
      alternatives: [cleaned.padStart(12, '0')],
      reasons: ['CCCD_LEADING_ZERO_LOST'],
    };
  }

  // `P`-prefixed passport (`P8821049`, `P1234567`, `PA1234567`, `PE00112233`): keep `P` intact when cued!
  if (/^P\d{7,9}$/.test(cleaned) || /^P[A-Z]\d{7,8}$/.test(cleaned)) {
    if (passportCued) {
      return { docType: 'PASSPORT', docCode: cleaned, reasons: [] };
    }
    return {
      docType: 'PASSPORT',
      docCode: cleaned.slice(1),
      alternatives: [cleaned],
      reasons: ['BARE_P_PASSPORT_AMBIGUOUS'],
    };
  }

  // Extended P-prefixed ID/passport (`P321123321111` — LBA legacy example)
  if (/^P\d{10,12}$/.test(cleaned)) {
    return {
      docType: 'PASSPORT',
      docCode: cleaned,
      reasons: passportCued ? [] : ['LOW_CONFIDENCE'],
    };
  }

  // Standard 1-2 letter + 6-9 digit passport (`C1234567`, `E01234567`, `AB1234567`)
  if (/^[A-Z]{1,2}\d{6,9}$/.test(cleaned)) {
    return { docType: 'PASSPORT', docCode: cleaned, reasons: [] };
  }

  // Foreign mixed alphanumeric passports — MUST start with a letter so VND amounts like `2500000D` are NEVER accepted!
  if (/^[A-Z][A-Z0-9]{6,9}$/.test(cleaned)) {
    const digits = (cleaned.match(/\d/g) ?? []).length;
    if (digits >= 4) {
      return { docType: 'PASSPORT', docCode: cleaned, reasons: [] };
    }
  }

  return { reasons: [] };
}
