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

export function parseNeuralDateSpan(rawSpan: string, todayIso: string): {
  iso?: string;
  reasons: ReasonCode[];
} {
  const s = rawSpan.trim();
  const refYear = Number(todayIso.slice(0, 4)) || 2026;
  const reasons: ReasonCode[] = [];

  // Vietnamese prose: "15 tháng 3 năm 1995"
  const mVn = s.toLowerCase().match(/(\d{1,2})\s*th[aá]ng\s*(\d{1,2})\s*n[aă]m\s*(\d{4})/i);
  if (mVn) {
    const d = Number(mVn[1]), m = Number(mVn[2]), y = Number(mVn[3]);
    return isValidCivilDate(y, m, d) ? { iso: formatCivilDate(y, m, d), reasons } : { reasons: ['INVALID_DOB'] };
  }

  // GDS alphanumeric: "15MAR1995" / "15MAR95"
  const mGds = s.toUpperCase().match(/(\d{1,2})\s*([A-Z]{3,9})\s*(\d{2,4})/);
  if (mGds && MONTH_MAP[mGds[2].toLowerCase()]) {
    const d = Number(mGds[1]), m = MONTH_MAP[mGds[2].toLowerCase()];
    let y = Number(mGds[3]);
    if (mGds[3].length === 2) {
      const cent = Math.floor(refYear / 100) * 100;
      y = cent + y > refYear ? cent - 100 + y : cent + y;
      reasons.push('TWO_DIGIT_YEAR');
    }
    return isValidCivilDate(y, m, d) ? { iso: formatCivilDate(y, m, d), reasons } : { reasons: ['INVALID_DOB'] };
  }

  // Numeric separated: YYYY-MM-DD / DD/MM/YYYY / DD-MM-YY / DD.MM.YYYY
  const mSep = s.match(/(\d{1,4})\s*[\/\-.]\s*(\d{1,2})\s*[\/\-.]\s*(\d{2,4})/);
  if (mSep) {
    let a = Number(mSep[1]), b = Number(mSep[2]), c = Number(mSep[3]);
    if (mSep[1].length === 4) {
      return isValidCivilDate(a, b, c) ? { iso: formatCivilDate(a, b, c), reasons } : { reasons: ['INVALID_DOB'] };
    }
    if (mSep[3].length === 2) {
      const cent = Math.floor(refYear / 100) * 100;
      c = cent + c > refYear ? cent - 100 + c : cent + c;
      reasons.push('TWO_DIGIT_YEAR');
    }
    if (a <= 12 && b > 12 && b <= 31) {
      const tmp = a; a = b; b = tmp;
      reasons.push('AMBIGUOUS_DATE_ORDER');
    }
    return isValidCivilDate(c, b, a) ? { iso: formatCivilDate(c, b, a), reasons } : { reasons: ['INVALID_DOB'] };
  }

  // Compact 8 digits DDMMYYYY
  const m8 = s.replace(/\D/g, '').match(/^(\d{2})(\d{2})(\d{4})$/);
  if (m8) {
    const d = Number(m8[1]), m = Number(m8[2]), y = Number(m8[3]);
    if (isValidCivilDate(y, m, d)) return { iso: formatCivilDate(y, m, d), reasons };
  }

  return { reasons: ['INVALID_DOB'] };
}

export function parseNeuralDocSpan(rawSpan: string): {
  docType?: DocTypeCode;
  docCode?: string;
  alternatives?: string[];
  cccdGender?: GenderCode;
  cccdBirthYear?: number;
  reasons: ReasonCode[];
} {
  const cleaned = rawSpan.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!cleaned) return { reasons: [] };

  // Hard safety guard: never treat VN mobile / landline as document
  if (/^(?:0[35789]\d{8}|84[35789]\d{8}|02\d{9})$/.test(cleaned)) {
    return { reasons: ['PHONE_REJECTED_AS_DOC'] };
  }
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
  if (/^\d{9}$/.test(cleaned)) {
    return { docType: 'CCCD', docCode: cleaned, reasons: ['CMND_UNCUED_REVIEW'] };
  }
  if (/^\d{10,11}$/.test(cleaned)) {
    return {
      docType: 'CCCD',
      docCode: cleaned,
      alternatives: [cleaned.padStart(12, '0')],
      reasons: ['CCCD_LEADING_ZERO_LOST'],
    };
  }
  if (/^P\d{7,9}$/.test(cleaned) || /^P[A-Z]\d{7}$/.test(cleaned)) {
    return {
      docType: 'PASSPORT',
      docCode: cleaned.slice(1),
      alternatives: [cleaned],
      reasons: ['BARE_P_PASSPORT_AMBIGUOUS'],
    };
  }
  if (/^[A-Z]{1,2}\d{6,9}$/.test(cleaned)) {
    return { docType: 'PASSPORT', docCode: cleaned, reasons: [] };
  }
  return { reasons: [] };
}
