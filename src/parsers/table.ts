/**
 * Deterministic tabular parser for Excel TSV, CSV, and pipe-delimited (`|`) passenger lists.
 * Handles:
 *  - Optional header rows (`STT | Họ tên | Giới tính | Ngày sinh | CCCD`)
 *  - Split surname / given-name columns (`Họ` + `Tên`)
 *  - Standalone `M` / `F` / `Nam` / `Nữ` / `Anh` / `Chị` cells
 *  - Majority-vote column role inference when header is absent or typoed
 */

import { cleanNameAscii, foldAscii } from '../normalize.ts';
import { formatCivilDate, isValidCivilDate } from '../detect/dob.ts';
import { isValidVnProvinceCode, MONTH_MAP } from '../lexicon.ts';
import type {
  DocTypeCode,
  FieldResult,
  GenderCode,
  PassengerData,
  PassengerFields,
  PassengerResult,
  PaxTypeCode,
  ReasonCode,
  Span,
} from '../types.ts';
import { inferPaxTypeFromDob } from '../validate.ts';

type ColRole = 'stt' | 'fullName' | 'surname' | 'givenName' | 'gender' | 'paxType' | 'dob' | 'doc' | 'phone' | 'ignore';

function detectDelimiter(lines: readonly string[]): '\t' | '|' | ',' | ';' | null {
  const candidates: readonly ('\t' | '|' | ',' | ';')[] = ['\t', '|', ';', ','];
  for (const delim of candidates) {
    const counts = lines
      .map(l => l.split(delim).length)
      .filter(c => c >= 3);
    if (counts.length >= 2) {
      // Check consistency: most rows have similar column count
      const freq = new Map<number, number>();
      for (const c of counts) freq.set(c, (freq.get(c) ?? 0) + 1);
      const bestFreq = Math.max(...freq.values());
      if (bestFreq >= 2 && bestFreq / lines.length >= 0.6) {
        // Guard against prose with commas
        if (delim === ',') {
          const avgCells = lines.reduce((s, l) => s + l.split(delim).length, 0) / lines.length;
          if (avgCells < 3) continue;
          // Do NOT match "minh" or "em" (common Vietnamese names!). Only unambiguous prose verbs.
          const proseHits = lines.filter(l => /\b(sinh ngay|dat giup|book giup|chuyen bay|dat ve|bao gia|xuat ve)\b/i.test(foldAscii(l))).length;
          if (proseHits > 0) continue;
        }
        return delim;
      }
    }
  }
  return null;
}

function classifyHeaderCell(cell: string): ColRole | null {
  const f = foldAscii(cell).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!f) return null;
  if (['stt', 'no', 'so thu tu', 'index', 'id stt', '#'].includes(f)) return 'stt';
  if (['ho ten', 'ho va ten', 'ten hanh khach', 'hanh khach', 'full name', 'fullname', 'name', 'pax name', 'khach hang', 'ten khach'].includes(f)) return 'fullName';
  if (['ho', 'surname', 'last name', 'lastname', 'family name'].includes(f)) return 'surname';
  if (['ten', 'ten dem va ten', 'given name', 'givenname', 'first name', 'firstname', 'ten lot'].includes(f)) return 'givenName';
  if (['gioi tinh', 'gt', 'gender', 'sex', 'sx', 'danh xung', 'title'].includes(f)) return 'gender';
  if (['loai', 'loai khach', 'loai ve', 'type', 'pax type', 'paxtype', 'doi tuong'].includes(f)) return 'paxType';
  if (['ngay sinh', 'sinh ngay', 'dob', 'birthday', 'birth date', 'date of birth', 'ns', 'sn', 'nam sinh'].includes(f)) return 'dob';
  if (['cccd', 'cmnd', 'cmt', 'so cccd', 'so cmnd', 'ho chieu', 'so ho chieu', 'passport', 'giay to', 'so giay to', 'doc', 'hc', 'pp', 'id', 'id number', 'document'].includes(f)) return 'doc';
  if (['sdt', 'so dien thoai', 'dien thoai', 'phone', 'tel', 'mobile', 'lien he', 'email', 'ghi chu', 'note'].includes(f)) return 'phone';
  if (
    f.includes('ngay cap') || f.includes('cap ngay') || f.includes('noi cap') || f.includes('het han') ||
    f.includes('han dung') || f.includes('ngay hh') || f.includes('expiry') ||
    f.includes('issue') || f.includes('hieu luc') || f.includes('que quan') || f.includes('dia chi') ||
    f.includes('tinh') || f.includes('thanh pho') || f.includes('noi di') || f.includes('noi den') ||
    f.includes('chang') || f.includes('tuyen') || f.includes('chuyen bay') || f.includes('gia') ||
    f.includes('city') || f.includes('route') || f.includes('flight')
  ) {
    return 'ignore';
  }
  return null;
}

function parseTableDob(raw: string, refYear: number): { iso?: string; reasons: ReasonCode[] } {
  const s = raw.trim();
  if (!s) return { reasons: [] };
  const reasons: ReasonCode[] = [];

  const mSep = s.match(/^(\d{1,4})\s*[\/\-.]\s*(\d{1,2})\s*[\/\-.]\s*(\d{2,4}|2[kK]\d{0,2})$/);
  if (mSep) {
    let a = Number(mSep[1]);
    let b = Number(mSep[2]);
    let c = 0;
    if (/^2[kK]\d{0,2}$/.test(mSep[3])) {
      if (mSep[1].length > 2) return { reasons: ['INVALID_DOB'] };
      c = 2000 + (mSep[3].length > 2 ? Number(mSep[3].slice(2)) : 0);
      if (c > refYear) return { reasons: ['DOB_OUT_OF_RANGE'] };
    } else {
      c = Number(mSep[3]);
      if (mSep[1].length === 4) {
        return isValidCivilDate(a, b, c) ? { iso: formatCivilDate(a, b, c), reasons } : { reasons: ['INVALID_DOB'] };
      }
      if (mSep[1].length > 2) return { reasons: ['INVALID_DOB'] };
      if (mSep[3].length === 2) {
        const cent = Math.floor(refYear / 100) * 100;
        c = cent + c > refYear ? cent - 100 + c : cent + c;
        if (c >= 2000 || c + 100 <= refYear + 15) reasons.push('TWO_DIGIT_YEAR');
      }
    }
    if (a <= 12 && b > 12 && b <= 31) {
      const tmp = a; a = b; b = tmp;
      reasons.push('AMBIGUOUS_DATE_ORDER');
    }
    return isValidCivilDate(c, b, a) ? { iso: formatCivilDate(c, b, a), reasons } : { reasons: ['INVALID_DOB'] };
  }

  const mGds = s.toUpperCase().match(/^(\d{1,2})\s*([A-Z]{3})\s*(\d{2,4})$/);
  if (mGds && MONTH_MAP[mGds[2].toLowerCase()]) {
    const d = Number(mGds[1]);
    const mo = MONTH_MAP[mGds[2].toLowerCase()];
    let y = Number(mGds[3]);
    if (mGds[3].length === 2) {
      const cent = Math.floor(refYear / 100) * 100;
      y = cent + y > refYear ? cent - 100 + y : cent + y;
      if (y >= 2000 || y + 100 <= refYear + 15) reasons.push('TWO_DIGIT_YEAR');
    }
    return isValidCivilDate(y, mo, d) ? { iso: formatCivilDate(y, mo, d), reasons } : { reasons: ['INVALID_DOB'] };
  }

  const m8 = s.match(/^(\d{2})(\d{2})(\d{4})$/);
  if (m8) {
    const d = Number(m8[1]), mo = Number(m8[2]), y = Number(m8[3]);
    if (isValidCivilDate(y, mo, d)) return { iso: formatCivilDate(y, mo, d), reasons };
  }
  return { reasons: [] };
}

function parseTableGenderAndType(cell: string): {
  gender?: GenderCode;
  paxType?: PaxTypeCode;
  legacyChild?: boolean;
} {
  const f = foldAscii(cell).replace(/[^a-z\s]/g, '').trim();
  if (!f) return {};
  if (['m', 'male', 'nam', 'mr', 'anh', 'ong', 'trai'].includes(f)) {
    return { gender: 'M', paxType: ['mr', 'anh', 'ong'].includes(f) ? 'ADT' : undefined };
  }
  if (['f', 'female', 'nu', 'ms', 'mrs', 'chi', 'ba', 'co', 'gai'].includes(f)) {
    return { gender: 'F', paxType: ['ms', 'mrs', 'chi', 'ba', 'co'].includes(f) ? 'ADT' : undefined };
  }
  if (['mstr'].includes(f)) return { gender: 'M', paxType: 'CHD', legacyChild: true };
  if (['miss'].includes(f)) return { gender: 'F', paxType: 'CHD', legacyChild: true };
  if (['adt', 'adult', 'nguoi lon'].includes(f)) return { paxType: 'ADT' };
  if (['chd', 'child', 'tre em', 'be'].includes(f)) return { paxType: 'CHD', legacyChild: f === 'be' };
  if (['inf', 'infant', 'em be', 'so sinh'].includes(f)) return { paxType: 'INF' };
  return {};
}

function parseTableDoc(cell: string, hasPassportHeader: boolean): {
  docType?: DocTypeCode;
  docCode?: string;
  reasons: ReasonCode[];
  alternatives?: string[];
  cccdGender?: GenderCode;
  cccdBirthYear?: number;
} {
  const cleaned = cell.replace(/^(?:cccd|cmnd|cmt|hc|pp|passport|ho chieu)\s*[:#]?\s*/i, '').trim().toUpperCase().replace(/\s+/g, '');
  if (!cleaned) return { reasons: [] };
  const hadPpCue = hasPassportHeader || /^(?:hc|pp|passport|ho chieu)/i.test(cell.trim());

  if (/^0[35789]\d{8}$/.test(cleaned) && !hadPpCue) {
    return { reasons: ['PHONE_REJECTED_AS_DOC'] };
  }
  if (/^02\d{9}$/.test(cleaned) && !hadPpCue) {
    return { reasons: ['PHONE_REJECTED_AS_DOC'] };
  }
  if (/^\d{12}$/.test(cleaned)) {
    if (hadPpCue) return { docType: 'PASSPORT', docCode: cleaned, reasons: [] };
    const provOk = isValidVnProvinceCode(cleaned.slice(0, 3));
    const cd = Number(cleaned[3]);
    const yy = Number(cleaned.slice(4, 6));
    const reasons: ReasonCode[] = provOk ? [] : ['CCCD_UNKNOWN_PROVINCE'];
    if (cd >= 0 && cd <= 3) {
      return {
        docType: 'CCCD',
        docCode: cleaned,
        reasons,
        cccdGender: cd % 2 === 0 ? 'M' : 'F',
        cccdBirthYear: (cd <= 1 ? 1900 : 2000) + yy,
      };
    }
    return { docType: 'CCCD', docCode: cleaned, reasons };
  }
  if (/^\d{9}$/.test(cleaned)) {
    return { docType: hadPpCue ? 'PASSPORT' : 'CCCD', docCode: cleaned, reasons: [] };
  }
  // Excel frequently strips leading zeros from 12-digit CCCDs (producing 10–11 digits)
  if (/^\d{10,11}$/.test(cleaned) && !hadPpCue) {
    return {
      docType: 'CCCD',
      docCode: cleaned,
      alternatives: [cleaned.padStart(12, '0')],
      reasons: ['CCCD_LEADING_ZERO_LOST'],
    };
  }
  if (/^P\d{7,9}$/.test(cleaned) || /^P[A-Z]\d{7}$/.test(cleaned)) {
    if (hadPpCue) return { docType: 'PASSPORT', docCode: cleaned, reasons: [] };
    return {
      docType: 'PASSPORT',
      docCode: cleaned.slice(1),
      alternatives: [cleaned],
      reasons: ['BARE_P_PASSPORT_AMBIGUOUS'],
    };
  }
  if (/^P[A-Z]{0,2}\d{6,12}$/.test(cleaned)) {
    return { docType: 'PASSPORT', docCode: hadPpCue ? cleaned : cleaned.slice(1), reasons: [] };
  }
  if (/^[A-Z]{1,2}\d{6,9}$/.test(cleaned)) {
    return { docType: 'PASSPORT', docCode: cleaned, reasons: [] };
  }
  return { reasons: [] };
}

function inferColumnRole(cells: readonly string[]): ColRole {
  const nonEmpty = cells.map(c => c.trim()).filter(Boolean);
  if (nonEmpty.length === 0) return 'ignore';

  let stt = 0, dob = 0, doc = 0, gen = 0, ptype = 0, phone = 0, name = 0;
  for (const c of nonEmpty) {
    if (/^\d{1,2}\.?$/.test(c)) { stt++; continue; }
    if (parseTableDob(c, 2026).iso) { dob++; continue; }
    if (/^0[35789]\d{8}$/.test(c.replace(/\s+/g, ''))) { phone++; continue; }
    const d = parseTableDoc(c, false);
    if (d.docCode) { doc++; continue; }
    const g = parseTableGenderAndType(c);
    if (g.gender) { gen++; continue; }
    if (g.paxType) { ptype++; continue; }
    if (/^[A-Za-zÀ-ỹ'’\/.\- ]{2,}$/u.test(c) && !/\d/.test(c)) { name++; }
  }
  const scores: Array<[ColRole, number]> = [
    ['stt', stt], ['dob', dob], ['doc', doc], ['gender', gen], ['paxType', ptype], ['phone', phone], ['fullName', name],
  ];
  scores.sort((a, b) => b[1] - a[1]);
  return scores[0][1] > 0 ? scores[0][0] : 'ignore';
}

function missingField<T>(): FieldResult<T> {
  return { status: 'missing', reasons: [] };
}

import { VN_SURNAMES } from '../lexicon.ts';
import type { LeftoverLine } from './gds.ts';

export interface TableParseOutput {
  passengers: PassengerResult[];
  leftoverLines: LeftoverLine[];
}

export function tryParseTable(
  raw: string,
  flightDateIso: string,
  todayIso: string,
): TableParseOutput | null {
  const lines = raw.split(/\r?\n/).filter(l => l.trim().length > 0);
  if (lines.length < 2) return null;

  const delim = detectDelimiter(lines);
  if (!delim) return null;

  // Keep only rows that contain >= 3 delimited cells; collect short lines with EXACT raw offsets!
  const candidateRows: Array<{ text: string; cells: string[]; start: number; end: number }> = [];
  const leftoverLines: LeftoverLine[] = [];
  let cursor = 0;
  for (const line of raw.split(/\r?\n/)) {
    const start = raw.indexOf(line, cursor);
    const end = start + line.length;
    cursor = end;
    if (!line.trim()) continue;
    const cells = line.split(delim).map(c => c.trim());
    if (cells.length >= 3) {
      candidateRows.push({ text: line, cells, start, end });
    } else {
      leftoverLines.push({ text: line, startOffset: start });
    }
  }
  if (candidateRows.length < 2) return null;

  // Determine modal column count so ragged rows (e.g. missing gender column in comma lists!)
  // are forwarded to `leftoverLines` instead of silently dropping DOB/CCCD!
  const colFreq = new Map<number, number>();
  for (const r of candidateRows) colFreq.set(r.cells.length, (colFreq.get(r.cells.length) ?? 0) + 1);
  let modeCols = candidateRows[0].cells.length;
  let bestCount = 0;
  for (const [len, cnt] of colFreq.entries()) {
    if (cnt > bestCount || (cnt === bestCount && len > modeCols)) {
      modeCols = len;
      bestCount = cnt;
    }
  }
  const firstRolesRaw = candidateRows[0].cells.map(classifyHeaderCell);
  const hasHeader = firstRolesRaw.filter(Boolean).length >= 2;
  const expectedCols = hasHeader ? candidateRows[0].cells.length : modeCols;

  const dataLines: typeof candidateRows = [];
  for (const r of candidateRows) {
    if (!hasHeader && r.cells.length !== expectedCols) {
      leftoverLines.push({ text: r.text, startOffset: r.start });
    } else {
      dataLines.push(r);
    }
  }
  if (dataLines.length < 2) return null;

  const firstRoles = dataLines[0].cells.map(classifyHeaderCell);
  const numCols = Math.max(...dataLines.map(r => r.cells.length));
  const bodyRows = hasHeader ? dataLines.slice(1) : dataLines;
  if (bodyRows.length === 0) return null;

  const roles: ColRole[] = new Array(numCols).fill('ignore');
  const passportHeaders = new Set<number>();
  for (let c = 0; c < numCols; c++) {
    if (hasHeader && firstRoles[c]) {
      // NEVER let column inference override an explicitly labeled header (including 'ignore' like Ngày cấp / Hết hạn!)
      roles[c] = firstRoles[c]!;
      const hf = foldAscii(dataLines[0].cells[c] ?? '');
      if (/ho chieu|passport|^hc$|^pp$/.test(hf)) passportHeaders.add(c);
    } else {
      const colCells = bodyRows.map(r => r.cells[c] ?? '');
      roles[c] = inferColumnRole(colCells);
    }
  }
  const hasExplicitGenderCol = roles.includes('gender');

  // Must identify at least a name (or surname+given) column
  if (!roles.includes('fullName') && !(roles.includes('surname') && roles.includes('givenName'))) {
    return null;
  }

  const refYear = Number(todayIso.slice(0, 4)) || 2026;
  const results: PassengerResult[] = [];

  for (const row of bodyRows) {
    // Skip summary/footer rows (`Tổng cộng`, `Liên hệ`, `Ghi chú`)
    const rowFold = foldAscii(row.text).trim();
    if (/^(?:tong cong|tong|total|lien he|lh\b|ghi chu|note|sdt\b)/.test(rowFold)) {
      continue;
    }

    let fullName: string | undefined;
    let surname: string | undefined;
    let givenName: string | undefined;
    let gender: GenderCode | undefined;
    let paxType: PaxTypeCode | undefined;
    let legacyChild = false;
    let dobIso: string | undefined;
    let dobReasons: ReasonCode[] = [];
    let docType: DocTypeCode | undefined;
    let docCode: string | undefined;
    let docReasons: ReasonCode[] = [];
    let docAlts: string[] | undefined;
    let cccdGender: GenderCode | undefined;
    let cccdBirthYear: number | undefined;

    for (let c = 0; c < row.cells.length; c++) {
      const cell = row.cells[c];
      if (!cell) continue;
      const role = roles[c];
      if (role === 'fullName') {
        // Strip leading title prefix carefully:
        //  - Always strip unambiguous English titles (`Mr`, `Mrs`, `Ms`, `Mstr`, `Miss`).
        //  - Strip Vietnamese `Anh`/`Chị`/`Ông`/`Bà` ONLY when there is NO explicit gender column
        //    AND the following word is a Vietnamese surname (fixes `Anh Thư | Nữ` -> M and `Ông Văn Minh` -> `VAN MINH`!).
        let cleanCell = cell.trim();
        const engLead = cleanCell.match(/^(mr|mrs|ms|mstr|miss)\.?\s+(.+)$/i);
        if (engLead) {
          const gt = parseTableGenderAndType(engLead[1]);
          if (gt.gender && !gender) gender = gt.gender;
          if (gt.paxType && !paxType) {
            paxType = gt.paxType;
            legacyChild = !!gt.legacyChild;
          }
          cleanCell = engLead[2].trim();
        } else if (!hasExplicitGenderCol) {
          const vnLead = cleanCell.match(/^(anh|chi|chị|ông|ong|bà|ba)\s+([A-Za-zÀ-ỹ]+.*)$/iu);
          if (vnLead) {
            const firstAfter = foldAscii(vnLead[2].split(/\s+/)[0] ?? '');
            if (VN_SURNAMES.has(firstAfter)) {
              const gt = parseTableGenderAndType(vnLead[1]);
              if (gt.gender && !gender) gender = gt.gender;
              if (gt.paxType && !paxType) {
                paxType = gt.paxType;
                legacyChild = !!gt.legacyChild;
              }
              cleanCell = vnLead[2].trim();
            }
          }
        }
        // Strip trailing unambiguous English titles (`NGUYEN VAN AN MR`) inside name cell
        const engTrail = cleanCell.match(/^(.+?)\s+(mr|mrs|ms|mstr|miss)\.?$/i);
        if (engTrail) {
          const gt = parseTableGenderAndType(engTrail[2]);
          if (gt.gender && !gender) gender = gt.gender;
          if (gt.paxType && !paxType) {
            paxType = gt.paxType;
            legacyChild = !!gt.legacyChild;
          }
          cleanCell = engTrail[1].trim();
        }
        if (cleanCell.includes('/')) {
          const pts = cleanCell.split('/').map(p => cleanNameAscii(p)).filter(Boolean);
          if (pts.length >= 2) {
            surname = pts[0];
            givenName = pts.slice(1).join(' ');
            fullName = `${surname} ${givenName}`;
          } else {
            fullName = cleanNameAscii(cleanCell);
          }
        } else {
          fullName = cleanNameAscii(cleanCell);
          const sp = fullName.indexOf(' ');
          if (sp > 0) {
            surname = fullName.slice(0, sp);
            givenName = fullName.slice(sp + 1);
          }
        }
      } else if (role === 'surname') {
        surname = cleanNameAscii(cell);
      } else if (role === 'givenName') {
        givenName = cleanNameAscii(cell);
      } else if (role === 'gender' || role === 'paxType') {
        const gt = parseTableGenderAndType(cell);
        if (gt.gender && !gender) gender = gt.gender;
        if (gt.paxType && !paxType) {
          paxType = gt.paxType;
          legacyChild = !!gt.legacyChild;
        }
      } else if (role === 'dob') {
        // Keep first valid DOB (never let a second date column overwrite DOB!)
        // Preserve INVALID_DOB warnings so `31/02/1995` never disappears silently!
        if (!dobIso) {
          const pd = parseTableDob(cell, refYear);
          if (pd.iso) {
            dobIso = pd.iso;
            dobReasons = pd.reasons;
          } else {
            for (const rr of pd.reasons) {
              if ((rr === 'INVALID_DOB' || rr === 'DOB_OUT_OF_RANGE') && !dobReasons.includes(rr)) {
                dobReasons.push(rr);
              }
            }
          }
        }
      } else if (role === 'doc') {
        const pdoc = parseTableDoc(cell, passportHeaders.has(c));
        if (pdoc.docType && pdoc.docCode) {
          docType = pdoc.docType;
          docCode = pdoc.docCode;
          docReasons = pdoc.reasons;
          docAlts = pdoc.alternatives;
          cccdGender = pdoc.cccdGender;
          cccdBirthYear = pdoc.cccdBirthYear;
        }
      }
    }

    if (!fullName && (surname || givenName)) {
      fullName = [surname, givenName].filter(Boolean).join(' ').trim();
    }
    if (!fullName || fullName.length < 2) continue;

    // Cross-checks — flag BOTH document AND birthday on CCCD_DOB_MISMATCH (matches validate.ts!)
    if (docType === 'CCCD' && cccdBirthYear && dobIso && Number(dobIso.slice(0, 4)) !== cccdBirthYear) {
      docReasons.push('CCCD_DOB_MISMATCH');
      if (!dobReasons.includes('CCCD_DOB_MISMATCH')) dobReasons.push('CCCD_DOB_MISMATCH');
    }
    if (docType === 'CCCD' && cccdGender && gender && gender !== cccdGender) {
      docReasons.push('CCCD_GENDER_MISMATCH');
    }

    const sp: Span = [row.start, row.end];
    let genderField = missingField<GenderCode>();
    if (gender) {
      const mismatch = !!cccdGender && cccdGender !== gender;
      genderField = { status: mismatch ? 'review' : 'accepted', value: gender, source: 'rule', confidence: 0.97, span: sp, reasons: mismatch ? ['CCCD_GENDER_MISMATCH'] : [] };
    } else if (cccdGender) {
      // The gender digit is as reliable as the CCCD number it comes from (ADR-010)
      genderField = docReasons.length === 0
        ? { status: 'accepted', value: cccdGender, source: 'cccd', confidence: 0.97, span: sp, reasons: [] }
        : { status: 'review', value: cccdGender, source: 'cccd', confidence: 0.7, span: sp, reasons: ['CCCD_INFERRED_GENDER'] };
    }
    const fields: PassengerFields = {
      fullName: { status: fullName.includes(' ') ? 'accepted' : 'review', value: fullName, source: 'rule', confidence: 0.96, span: sp, reasons: fullName.includes(' ') ? [] : ['SINGLE_WORD_NAME'] },
      surname: surname ? { status: 'accepted', value: surname, source: 'rule', confidence: 0.96, span: sp, reasons: [] } : missingField<string>(),
      givenName: givenName ? { status: 'accepted', value: givenName, source: 'rule', confidence: 0.96, span: sp, reasons: [] } : missingField<string>(),
      gender: genderField,
      type: missingField<PaxTypeCode>(),
      birthday: dobIso
        ? { status: dobReasons.length ? 'review' : 'accepted', value: dobIso, source: 'rule', confidence: dobReasons.length ? 0.65 : 0.98, span: sp, reasons: dobReasons }
        : dobReasons.includes('INVALID_DOB') || dobReasons.includes('DOB_OUT_OF_RANGE')
          ? { status: 'missing', reasons: dobReasons.filter(r => r === 'INVALID_DOB' || r === 'DOB_OUT_OF_RANGE') }
          : missingField<string>(),
      documentType: docType && docCode
        ? { status: docReasons.length ? 'review' : 'accepted', value: docType, source: 'rule', confidence: docReasons.length ? 0.65 : 0.98, span: sp, reasons: docReasons }
        : missingField<DocTypeCode>(),
      documentCode: docType && docCode
        ? { status: docReasons.length ? 'review' : 'accepted', value: docCode, ...(docAlts ? { alternatives: docAlts } : {}), source: 'rule', confidence: docReasons.length ? 0.65 : 0.98, span: sp, reasons: docReasons }
        : missingField<string>(),
    };

    const ageType = dobIso ? inferPaxTypeFromDob(dobIso, flightDateIso, todayIso) : null;
    if (ageType === 'OUT_OF_RANGE') {
      if (dobIso) fields.birthday = { ...fields.birthday, status: 'review', reasons: [...fields.birthday.reasons, 'DOB_OUT_OF_RANGE'] };
      if (paxType) fields.type = { status: 'review', value: paxType, source: 'rule', confidence: 0.55, span: sp, reasons: ['DOB_OUT_OF_RANGE'] };
    } else if (ageType) {
      const mismatch = paxType && paxType !== ageType && !(legacyChild && (ageType === 'CHD' || ageType === 'INF'));
      const cccdSameAgeType =
        !!cccdBirthYear &&
        inferPaxTypeFromDob(`${cccdBirthYear}-01-01`, flightDateIso, todayIso) === ageType &&
        inferPaxTypeFromDob(`${cccdBirthYear}-12-31`, flightDateIso, todayIso) === ageType;
      const filteredDobReasons = dobReasons.filter(r => !(r === 'CCCD_DOB_MISMATCH' && cccdSameAgeType));
      const tReasons = mismatch ? ['PAX_TYPE_AGE_MISMATCH' as ReasonCode] : filteredDobReasons;
      fields.type = {
        status: tReasons.length ? 'review' : 'accepted',
        value: ageType,
        source: 'derived',
        confidence: tReasons.length ? 0.65 : 0.98,
        span: sp,
        reasons: tReasons,
      };
    } else if (paxType) {
      fields.type = {
        status: legacyChild ? 'review' : 'accepted',
        value: paxType,
        ...(legacyChild ? { alternatives: ['INF'] } : {}),
        source: 'rule',
        confidence: legacyChild ? 0.72 : 0.96,
        span: sp,
        reasons: legacyChild ? ['CHD_OR_INF_AMBIGUOUS'] : [],
      };
    }

    const data: PassengerData = {};
    const warnings = new Set<ReasonCode>();
    let needsReview = dobReasons.includes('INVALID_DOB') || dobReasons.includes('DOB_OUT_OF_RANGE');
    for (const k of Object.keys(fields) as (keyof PassengerFields)[]) {
      const f = fields[k];
      for (const r of f.reasons) warnings.add(r);
      if (f.status === 'review') needsReview = true;
      else if (f.status === 'accepted' && f.value !== undefined) {
        (data as Record<string, unknown>)[k] = f.value;
      }
    }

    results.push({ fields, data, needsReview, sourceSpan: sp, warnings: [...warnings] });
  }

  return results.length > 0 ? { passengers: results, leftoverLines } : null;
}
