/**
 * Anti-leakage synthetic PassengerNER dataset generator (v0.2).
 * Fixes all v0.1 issues found by Opus 5.6 & Gemini 4 Neon:
 *  - Gold accuracy: NEVER emits unstated gender for `Bé` / `INF` alone; toddlers never called `anh`/`chị`.
 *  - Hyphenated/apostrophe foreign names appear in BOTH train and unseen pools (with disjoint surnames!).
 *  - 16 diverse template families (12 train + 4 held-out unseen, covering ALL real formats):
 *      legacy_line, legacy_slash, comma_punct, doc_first, labeled_block, zalo_prose_single,
 *      zalo_inline_multi, zalo_kinship, zalo_list, excel_tsv_header, pipe_table_header,
 *      gds_nm1, gds_ssr_docs, column_paste, zero_pax_chat, typo_chat,
 *      + held-out unseen: reversed_labeled_unseen, csv_split_name_unseen, inline_family_unseen, mixed_bracket_unseen
 *  - Zero real PII: all names & document numbers are synthetically generated.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatasetRecord, EvalPassengerGold } from '../src/types.ts';
import { toAsciiUpper } from '../src/normalize.ts';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, arr: readonly T[]): T {
  return arr[Math.floor(rng() * arr.length)];
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function stripAccentSimple(s: string): string {
  return s
    .replace(/Đ/g, 'D')
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

const TRAIN_SURNAMES = ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Huỳnh', 'Phan', 'Vũ', 'Võ', 'Đặng', 'Bùi', 'Đỗ', 'Hồ', 'Ngô', 'Dương'];
const TRAIN_MID_M = ['Văn', 'Minh', 'Đức', 'Quốc', 'Hoàng', 'Hữu', 'Ngọc', 'Tuấn', 'Quang', 'Duy', 'Thanh'];
const TRAIN_MID_F = ['Thị', 'Ngọc', 'Thùy', 'Phương', 'Minh', 'Thu', 'Hồng', 'Kim', 'Bích', 'Thanh', 'Khánh'];
const TRAIN_GIVEN_M = ['An', 'Bình', 'Cường', 'Dũng', 'Huy', 'Khang', 'Long', 'Nam', 'Phúc', 'Phát', 'Phong', 'Sinh', 'Anh', 'Tùng', 'Sơn', 'Khoa', 'Tiến', 'Đạt'];
const TRAIN_GIVEN_F = ['Lan', 'Linh', 'Mai', 'Nga', 'Nữ', 'Phương', 'Trang', 'Vy', 'Yến', 'Anh', 'Bé', 'Thảo', 'Hương', 'Hoa', 'Hà'];

const UNSEEN_SURNAMES = ['Lý', 'Đinh', 'Đoàn', 'Đào', 'Trịnh', 'Trương', 'Lâm', 'Phùng', 'Lương', 'Thái', 'Châu', 'Kiều', 'Quách', 'Tạ'];
const UNSEEN_MID_M = ['Gia', 'Nhật', 'Trung', 'Công', 'Trọng', 'Bảo', 'Đình', 'Hải'];
const UNSEEN_MID_F = ['Diệu', 'Cát', 'Kiều', 'Mỹ', 'Nhã', 'Tuyết', 'Ánh', 'Quỳnh'];
const UNSEEN_GIVEN_M = ['Hiếu', 'Khải', 'Kiên', 'Lộc', 'Nghĩa', 'Phú', 'Quân', 'Tâm', 'Thịnh', 'Trí', 'Vinh'];
const UNSEEN_GIVEN_F = ['Châu', 'Điệp', 'Hân', 'Ly', 'My', 'Ngân', 'Nhi', 'Oanh', 'Thư', 'Trâm', 'Uyên'];

// Hyphenated and apostrophe foreign names in BOTH splits (disjoint surnames!)
const FOREIGN_SURNAMES_TRAIN = ['Smith', 'Johnson', 'Kim', 'Park', 'Lee', 'Tanaka', 'Sato', 'Wang', 'Chen', "D'Angelo", 'Jean-Luc', 'Brown', 'Miller', 'Seo-Jun'];
const FOREIGN_GIVENS_TRAIN = ['John', 'David', 'Emma', 'Sarah', 'Min Jun', 'Seo Yeon', 'Yuki', 'Kenji', 'Wei', 'Michael', 'Daniel', 'Laura', 'Marie-Claire'];
const FOREIGN_SURNAMES_UNSEEN = ["O'Connor", 'Garcia', 'Muller', 'Suzuki', 'Nguyen-Le', 'Choi', 'Takahashi', 'Zhang', 'Anderson', "O'Brien", 'Anne-Marie'];
const FOREIGN_GIVENS_UNSEEN = ['Liam', 'Chloe', 'Ji Hoon', 'Haruto', 'Mei Ling', 'Sophie', 'Lucas', 'Thomas', 'Jean-Marc'];

const PROVINCES = ['001', '004', '019', '024', '031', '036', '038', '040', '048', '056', '068', '075', '079', '083', '092', '096'];
const FLIGHTS = ['VN210', 'VN244', 'VJ152', 'VJ624', 'QH201', 'QH112', 'BL602', 'SQ185'];
const ROUTES = ['HAN-SGN', 'SGN-DAD', 'HAN-PQC', 'DAD-CXR', 'SGN-BKK', 'HAN-ICN', 'SGN-NRT', 'SG HN', 'HN HCM'];
const PNRS = ['ABC123', 'VN8K2P', 'X7M9Q2', 'K4L8N1'];
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

const FLIGHT_DATE = '2026-06-15';
const TODAY = '2026-01-10';

interface GenPax {
  displayName: string;
  surnameRaw: string;
  givenRaw: string;
  isForeign: boolean;
  gender: 'M' | 'F';
  type: 'ADT' | 'CHD' | 'INF';
  y: number;
  m: number;
  d: number;
  dobIso: string;
  docType?: 'CCCD' | 'PASSPORT';
  docCode?: string;
  docRaw?: string;
}

function genDob(rng: () => number, type: 'ADT' | 'CHD' | 'INF'): { y: number; m: number; d: number; iso: string } {
  let y: number;
  if (type === 'ADT') y = 1955 + Math.floor(rng() * 58); // 1955..2012
  else if (type === 'CHD') y = 2016 + Math.floor(rng() * 8); // 2016..2023
  else y = 2025;
  const m = 1 + Math.floor(rng() * 12);
  const maxD = m === 2 ? 28 : [4, 6, 9, 11].includes(m) ? 30 : 31;
  const d = 1 + Math.floor(rng() * maxD);
  return { y, m, d, iso: `${y}-${pad2(m)}-${pad2(d)}` };
}

function genCccd(rng: () => number, gender: 'M' | 'F', y: number): string {
  const prov = pick(rng, PROVINCES);
  const centuryDigit = y >= 2000 ? (gender === 'M' ? 2 : 3) : gender === 'M' ? 0 : 1;
  const yy = pad2(y % 100);
  let tail = '';
  for (let i = 0; i < 6; i++) tail += String(Math.floor(rng() * 10));
  return `${prov}${centuryDigit}${yy}${tail}`;
}

function genPassport(rng: () => number): { raw: string; code: string } {
  const prefix = pick(rng, ['C', 'E', 'B', 'K', 'N', 'AB', 'M']);
  const len = prefix.length === 2 ? 7 : 7 + (rng() < 0.5 ? 1 : 0);
  let digits = '';
  for (let i = 0; i < len; i++) digits += String(Math.floor(rng() * 10));
  const code = `${prefix}${digits}`;
  const raw = rng() < 0.45 ? `P${code}` : code;
  return { raw, code };
}

function genPhone(rng: () => number): string {
  const pfx = pick(rng, ['090', '091', '098', '097', '035', '038', '070', '086']);
  let tail = '';
  for (let i = 0; i < 7; i++) tail += String(Math.floor(rng() * 10));
  return pfx + tail;
}

function genPax(rng: () => number, split: 'train' | 'unseen', forceType?: 'ADT' | 'CHD' | 'INF'): GenPax {
  const gender: 'M' | 'F' = rng() < 0.5 ? 'M' : 'F';
  const rType = rng();
  const type: 'ADT' | 'CHD' | 'INF' = forceType ?? (rType < 0.72 ? 'ADT' : rType < 0.9 ? 'CHD' : 'INF');
  const dob = genDob(rng, type);
  const isForeign = rng() < 0.16;

  let surnameRaw: string;
  let givenRaw: string;
  if (isForeign) {
    surnameRaw = pick(rng, split === 'train' ? FOREIGN_SURNAMES_TRAIN : FOREIGN_SURNAMES_UNSEEN);
    givenRaw = pick(rng, split === 'train' ? FOREIGN_GIVENS_TRAIN : FOREIGN_GIVENS_UNSEEN);
  } else {
    const sur = pick(rng, split === 'train' ? TRAIN_SURNAMES : UNSEEN_SURNAMES);
    const mid = pick(
      rng,
      gender === 'M'
        ? split === 'train' ? TRAIN_MID_M : UNSEEN_MID_M
        : split === 'train' ? TRAIN_MID_F : UNSEEN_MID_F,
    );
    const giv = pick(
      rng,
      gender === 'M'
        ? split === 'train' ? TRAIN_GIVEN_M : UNSEEN_GIVEN_M
        : split === 'train' ? TRAIN_GIVEN_F : UNSEEN_GIVEN_F,
    );
    surnameRaw = sur;
    givenRaw = `${mid} ${giv}`;
  }

  let displayName = `${surnameRaw} ${givenRaw}`;
  const accentMode = rng();
  if (accentMode < 0.42 && !isForeign) displayName = stripAccentSimple(displayName);
  const caseMode = rng();
  if (caseMode < 0.35) displayName = displayName.toUpperCase();
  else if (caseMode < 0.55) displayName = displayName.toLowerCase();

  let docType: 'CCCD' | 'PASSPORT' | undefined;
  let docCode: string | undefined;
  let docRaw: string | undefined;
  if (type === 'ADT' || (type === 'CHD' && rng() < 0.25)) {
    const dMode = rng();
    if (isForeign || dMode < 0.35) {
      const pp = genPassport(rng);
      docType = 'PASSPORT';
      docCode = pp.code;
      docRaw = pp.raw;
    } else if (dMode < 0.85) {
      docType = 'CCCD';
      docCode = genCccd(rng, gender, dob.y);
      docRaw = docCode;
    }
  }

  return {
    displayName,
    surnameRaw,
    givenRaw,
    isForeign,
    gender,
    type,
    y: dob.y,
    m: dob.m,
    d: dob.d,
    dobIso: dob.iso,
    docType,
    docCode,
    docRaw,
  };
}

function formatDob(rng: () => number, p: GenPax): string {
  const mode = rng();
  if (mode < 0.32) return `${pad2(p.d)}/${pad2(p.m)}/${p.y}`;
  if (mode < 0.46) return `${p.d}/${p.m}/${p.y}`;
  if (mode < 0.6) return `${pad2(p.d)}-${pad2(p.m)}-${p.y}`;
  if (mode < 0.72) return `${pad2(p.d)}.${pad2(p.m)}.${p.y}`;
  if (mode < 0.84) return `${p.y}-${pad2(p.m)}-${pad2(p.d)}`;
  if (mode < 0.92) return `${p.d} tháng ${p.m} năm ${p.y}`;
  return `${pad2(p.d)}${MONTHS[p.m - 1]}${p.y}`;
}

/** Returns rendered title AND whether it actually states gender! (Fixes v0.1 gold bug!) */
function formatTitleWithMeta(rng: () => number, p: GenPax): { text: string; statesGender: boolean } {
  if (p.type === 'ADT') {
    const text = p.gender === 'M'
      ? pick(rng, ['MR', 'Mr', 'Mr.', 'mr', 'Anh', 'anh', 'Nam', 'Male'])
      : pick(rng, ['MS', 'Ms', 'Mrs', 'Ms.', 'ms', 'Chị', 'chị', 'Nữ', 'Female']);
    return { text, statesGender: true };
  }
  if (p.type === 'CHD') {
    if (rng() < 0.7) {
      return { text: p.gender === 'M' ? pick(rng, ['MSTR', 'Mstr']) : pick(rng, ['MISS', 'Miss']), statesGender: true };
    }
    return { text: pick(rng, ['Bé', 'Trẻ em', 'CHD']), statesGender: false };
  }
  return { text: pick(rng, ['INF', 'Em bé', 'Bé']), statesGender: false };
}

function buildGold(
  p: GenPax,
  statesGender: boolean,
  includeType: boolean,
  includeDob: boolean,
  includeDoc: boolean,
): EvalPassengerGold {
  const full = toAsciiUpper(`${p.surnameRaw} ${p.givenRaw}`)
    .replace(/['’-]/g, ' ')
    .replace(/[^A-Z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const sp = full.indexOf(' ');
  const gold: EvalPassengerGold = {
    fullName: full,
    surname: sp > 0 ? full.slice(0, sp) : undefined,
    givenName: sp > 0 ? full.slice(sp + 1) : undefined,
  };
  if (statesGender) gold.gender = p.gender;
  if (includeType || includeDob) gold.type = p.type;
  if (includeDob) gold.birthday = p.dobIso;
  if (includeDoc && p.docType && p.docCode) {
    gold.documentType = p.docType;
    gold.documentCode = p.docCode;
  }
  return gold;
}

type TemplateId =
  | 'legacy_line'
  | 'legacy_slash'
  | 'comma_punct'
  | 'doc_first'
  | 'labeled_block'
  | 'zalo_prose_single'
  | 'zalo_inline_multi'
  | 'zalo_kinship'
  | 'zalo_list'
  | 'excel_tsv_header'
  | 'pipe_table_header'
  | 'gds_nm1'
  | 'gds_ssr_docs'
  | 'typo_chat'
  | 'zero_pax_chat'
  | 'column_paste'
  // Held-out unseen templates
  | 'reversed_labeled_unseen'
  | 'csv_split_name_unseen'
  | 'inline_family_unseen'
  | 'mixed_bracket_unseen';

const TRAIN_TEMPLATES: readonly TemplateId[] = [
  'legacy_line',
  'legacy_slash',
  'comma_punct',
  'doc_first',
  'labeled_block',
  'zalo_prose_single',
  'zalo_inline_multi',
  'zalo_kinship',
  'zalo_list',
  'excel_tsv_header',
  'pipe_table_header',
  'gds_nm1',
  'gds_ssr_docs',
  'typo_chat',
  'zero_pax_chat',
  'column_paste',
];

const UNSEEN_TEMPLATES: readonly TemplateId[] = [
  'reversed_labeled_unseen',
  'csv_split_name_unseen',
  'inline_family_unseen',
  'mixed_bracket_unseen',
];

function renderRecord(rng: () => number, id: string, split: 'train' | 'unseen'): DatasetRecord {
  const tpl = pick(rng, split === 'train' ? TRAIN_TEMPLATES : UNSEEN_TEMPLATES);
  const entities: NonNullable<DatasetRecord['entities']> = [];
  const passengers: EvalPassengerGold[] = [];
  let text = '';

  const append = (s: string): number => {
    const pos = text.length;
    text += s;
    return pos;
  };
  const addEnt = (txt: string, label: 'NAME' | 'DOB' | 'DOC' | 'TITLE', paxIdx: number, start: number): void => {
    if (!txt) return;
    entities.push({ start, end: start + txt.length, label, passenger: paxIdx });
  };

  if (tpl === 'zero_pax_chat') {
    const msg = pick(rng, [
      `Alo em ơi check giá giúp anh vé ${pick(rng, ROUTES)} ngày 25/06 nhé, SĐT ${genPhone(rng)}`,
      `Check giúp mình chuyến ${pick(rng, FLIGHTS)} đi ${pick(rng, ROUTES)} có vé rẻ không ạ?`,
      `Báo giá khứ hồi ${pick(rng, ROUTES)} 2 người lớn 1 trẻ em giúp em nha!`,
      `Em chuyển khoản rồi ạ, STK VCB 01234567890123, mã đặt chỗ ${pick(rng, PNRS)}`,
      `Cảm ơn bạn nhiều nhé, ok mình nhận được mặt vé rồi!`,
    ]);
    append(msg);
  } else if (tpl === 'legacy_line' || tpl === 'legacy_slash' || tpl === 'comma_punct' || tpl === 'doc_first') {
    const nPax = rng() < 0.45 ? 1 : 2 + Math.floor(rng() * 3);
    for (let i = 0; i < nPax; i++) {
      if (i > 0) append('\n');
      const p = genPax(rng, split);
      const hasDob = rng() < 0.85;
      const hasTitle = rng() < 0.85;
      const hasDoc = !!p.docRaw && rng() < 0.85;
      const nameStr = tpl === 'legacy_slash' ? `${p.surnameRaw}/${p.givenRaw}` : p.displayName;
      const tm = hasTitle ? formatTitleWithMeta(rng, p) : { text: '', statesGender: false };
      const dobStr = hasDob ? formatDob(rng, p) : '';
      const docStr = hasDoc ? p.docRaw! : '';

      if (tpl === 'doc_first' && docStr) {
        append(p.docType === 'PASSPORT' ? 'HC: ' : 'CCCD: ');
        addEnt(docStr, 'DOC', i, text.length);
        append(`${docStr}, `);
      }
      const sep = tpl === 'comma_punct' ? ', ' : ' ';
      addEnt(nameStr, 'NAME', i, append(nameStr));
      if (tm.text) {
        append(sep);
        addEnt(tm.text, 'TITLE', i, append(tm.text));
      }
      if (dobStr) {
        append(sep);
        addEnt(dobStr, 'DOB', i, append(dobStr));
      }
      if (docStr && tpl !== 'doc_first') {
        append(sep);
        addEnt(docStr, 'DOC', i, append(docStr));
      }
      if (rng() < 0.2) {
        append(` - ${pick(rng, [pick(rng, FLIGHTS), `SĐT ${genPhone(rng)}`, pick(rng, PNRS)])}`);
      }
      passengers.push(buildGold(p, tm.statesGender, hasTitle, hasDob, hasDoc));
    }
  } else if (tpl === 'labeled_block' || tpl === 'reversed_labeled_unseen') {
    const nPax = rng() < 0.6 ? 1 : 2;
    for (let i = 0; i < nPax; i++) {
      if (i > 0) append('\n\n');
      if (nPax > 1) append(`Khách ${i + 1}:\n`);
      const p = genPax(rng, split);
      const hasDob = rng() < 0.9;
      const hasDoc = !!p.docRaw && rng() < 0.85;
      const tStr = p.gender === 'M' ? pick(rng, ['Nam', 'Male']) : pick(rng, ['Nữ', 'Female']);
      const lines: Array<() => void> = [
        () => {
          append(pick(rng, ['Họ tên: ', 'Họ và tên: ', 'Tên: ', 'Name: ']));
          addEnt(p.displayName, 'NAME', i, append(p.displayName));
        },
        () => {
          append(pick(rng, ['Giới tính: ', 'GT: ', 'Gender: ']));
          addEnt(tStr, 'TITLE', i, append(tStr));
        },
      ];
      if (hasDob) {
        lines.push(() => {
          append(pick(rng, ['Ngày sinh: ', 'DOB: ', 'SN: ', 'ngay snh: ', 'ngay sih: ']));
          const dStr = formatDob(rng, p);
          addEnt(dStr, 'DOB', i, append(dStr));
        });
      }
      if (hasDoc) {
        lines.push(() => {
          append(p.docType === 'PASSPORT' ? pick(rng, ['Hộ chiếu: ', 'Passport: ', 'HC: ', 'ho chiu: ']) : pick(rng, ['CCCD: ', 'CCDC: ', 'CMND: ']));
          const code = p.docType === 'PASSPORT' ? p.docCode! : p.docRaw!;
          addEnt(code, 'DOC', i, append(code));
        });
      }
      if (tpl === 'reversed_labeled_unseen') lines.reverse();
      lines.forEach((fn, li) => {
        if (li > 0) append('\n');
        fn();
      });
      passengers.push(buildGold(p, true, true, hasDob, hasDoc));
    }
  } else if (tpl === 'zalo_prose_single' || tpl === 'typo_chat') {
    const p = genPax(rng, split, tpl === 'typo_chat' ? 'ADT' : undefined);
    const hasDob = rng() < 0.9;
    const hasDoc = !!p.docRaw && rng() < 0.85;
    append(pick(rng, ['Đặt giúp em vé cho ', 'Book giúp mình cho ', 'Xuất vé cho ', '[14:32] Cho ']));
    const tm = p.type === 'ADT' ? { text: p.gender === 'M' ? 'anh' : 'chị', statesGender: true } : { text: 'bé', statesGender: false };
    addEnt(tm.text, 'TITLE', 0, append(tm.text));
    append(' ');
    addEnt(p.displayName, 'NAME', 0, append(p.displayName));
    if (hasDob) {
      append(tpl === 'typo_chat' ? pick(rng, [', ngay sih ', ', ngy sinh ', ', sn ']) : pick(rng, [', sinh ngày ', ', sn ', ', sinh ']));
      const dStr = formatDob(rng, p);
      addEnt(dStr, 'DOB', 0, append(dStr));
    }
    if (hasDoc) {
      append(p.docType === 'PASSPORT' ? (tpl === 'typo_chat' ? ', ho chiu ' : ', hộ chiếu ') : (tpl === 'typo_chat' ? ', ccdc ' : ', CCCD số '));
      const code = p.docType === 'PASSPORT' ? p.docCode! : p.docRaw!;
      addEnt(code, 'DOC', 0, append(code));
    }
    if (rng() < 0.5) {
      append(`. Chuyến ${pick(rng, FLIGHTS)} ngày 15/06/2026, SĐT liên hệ ${genPhone(rng)}.`);
    }
    passengers.push(buildGold(p, tm.statesGender, true, hasDob, hasDoc));
  } else if (tpl === 'zalo_inline_multi' || tpl === 'inline_family_unseen') {
    const p1 = genPax(rng, split, 'ADT');
    const p2 = genPax(rng, split, tpl === 'inline_family_unseen' ? 'CHD' : 'ADT');
    append(pick(rng, ['Book giúp cho ', 'Đặt vé cho ']));
    const t1 = p1.gender === 'M' ? 'anh' : 'chị';
    addEnt(t1, 'TITLE', 0, append(t1));
    append(' ');
    addEnt(p1.displayName, 'NAME', 0, append(p1.displayName));
    append(' sinh ');
    const d1 = formatDob(rng, p1);
    addEnt(d1, 'DOB', 0, append(d1));
    append(tpl === 'inline_family_unseen' ? ' cùng bé ' : ' và ');
    if (tpl !== 'inline_family_unseen') {
      const t2 = p2.gender === 'M' ? 'anh' : 'chị';
      addEnt(t2, 'TITLE', 1, append(t2));
      append(' ');
    }
    addEnt(p2.displayName, 'NAME', 1, append(p2.displayName));
    append(' sinh ');
    const d2 = formatDob(rng, p2);
    addEnt(d2, 'DOB', 1, append(d2));
    append(`. Bay ${pick(rng, ROUTES)} 15/06/2026`);
    passengers.push(
      buildGold(p1, true, true, true, false),
      buildGold(p2, tpl !== 'inline_family_unseen', true, true, false),
    );
  } else if (tpl === 'zalo_kinship') {
    const p1 = genPax(rng, split, 'ADT');
    const p2 = genPax(rng, split, 'ADT');
    const p3 = genPax(rng, split, 'CHD');
    append('Em đặt cho gia đình:\n');
    append(p1.gender === 'M' ? 'Chồng: ' : 'Vợ: ');
    addEnt(p1.displayName, 'NAME', 0, append(p1.displayName));
    const d1 = formatDob(rng, p1);
    append(', ');
    addEnt(d1, 'DOB', 0, append(d1));
    append('\n');
    append(p2.gender === 'M' ? 'Bố: ' : 'Mẹ: ');
    addEnt(p2.displayName, 'NAME', 1, append(p2.displayName));
    const d2 = formatDob(rng, p2);
    append(', ');
    addEnt(d2, 'DOB', 1, append(d2));
    append('\nCon: ');
    addEnt(p3.displayName, 'NAME', 2, append(p3.displayName));
    const d3 = formatDob(rng, p3);
    append(', ');
    addEnt(d3, 'DOB', 2, append(d3));
    passengers.push(
      buildGold(p1, false, true, true, false),
      buildGold(p2, false, true, true, false),
      buildGold(p3, false, true, true, false),
    );
  } else if (tpl === 'zalo_list') {
    const nPax = 2 + Math.floor(rng() * 3);
    append(pick(rng, ['Em gửi DS khách nhé:\n', 'Book giúp e đoàn này:\n', '']));
    for (let i = 0; i < nPax; i++) {
      if (i > 0) append('\n');
      const p = genPax(rng, split);
      append(pick(rng, [`${i + 1}. `, `${i + 1}) `, '- ', '• ']));
      addEnt(p.displayName, 'NAME', i, append(p.displayName));
      const tm = formatTitleWithMeta(rng, p);
      append(', ');
      addEnt(tm.text, 'TITLE', i, append(tm.text));
      const dStr = formatDob(rng, p);
      append(', ');
      addEnt(dStr, 'DOB', i, append(dStr));
      const hasDoc = !!p.docRaw && rng() < 0.8;
      if (hasDoc) {
        append(', ');
        addEnt(p.docRaw!, 'DOC', i, append(p.docRaw!));
      }
      passengers.push(buildGold(p, tm.statesGender, true, true, hasDoc));
    }
    if (rng() < 0.45) append(`\nLiên hệ em: ${genPhone(rng)}`);
  } else if (tpl === 'excel_tsv_header' || tpl === 'pipe_table_header' || tpl === 'csv_split_name_unseen') {
    const delim = tpl === 'excel_tsv_header' ? '\t' : tpl === 'pipe_table_header' ? ' | ' : ',';
    const hasHeader = rng() < 0.85;
    if (hasHeader) {
      if (tpl === 'csv_split_name_unseen') append(`STT${delim}Họ${delim}Tên${delim}Giới tính${delim}Ngày sinh${delim}CCCD\n`);
      else append(`STT${delim}Họ tên${delim}Giới tính${delim}Ngày sinh${delim}CCCD\n`);
    }
    const nPax = 2 + Math.floor(rng() * 2);
    for (let i = 0; i < nPax; i++) {
      if (i > 0) append('\n');
      const p = genPax(rng, split, 'ADT');
      const gCell = p.gender === 'M' ? pick(rng, ['M', 'Nam', 'Mr']) : pick(rng, ['F', 'Nữ', 'Ms']);
      const dStr = formatDob(rng, p);
      const docCode = p.docType === 'PASSPORT' ? p.docCode! : (p.docRaw ?? '');
      append(`${i + 1}${delim}`);
      if (tpl === 'csv_split_name_unseen') {
        addEnt(`${p.surnameRaw}${delim}${p.givenRaw}`, 'NAME', i, text.length);
        append(`${p.surnameRaw}${delim}${p.givenRaw}`);
      } else {
        addEnt(p.displayName, 'NAME', i, append(p.displayName));
      }
      append(delim);
      addEnt(gCell, 'TITLE', i, append(gCell));
      append(delim);
      addEnt(dStr, 'DOB', i, append(dStr));
      append(delim);
      if (docCode) addEnt(docCode, 'DOC', i, append(docCode));
      passengers.push(buildGold(p, true, true, true, !!docCode));
    }
  } else if (tpl === 'gds_nm1' || tpl === 'gds_ssr_docs') {
    const nPax = 2;
    for (let i = 0; i < nPax; i++) {
      if (i > 0) append('\n');
      const p = genPax(rng, split, 'ADT');
      const sur = toAsciiUpper(p.surnameRaw).replace(/['’-]/g, ' ');
      const giv = toAsciiUpper(p.givenRaw).replace(/['’-]/g, ' ');
      const tStr = p.gender === 'M' ? 'MR' : 'MS';
      const glued = rng() < 0.3;
      const prefix = rng() < 0.5 ? `1.${i + 1}` : `NM1`;
      append(prefix);
      addEnt(`${sur}/${giv}`, 'NAME', i, text.length);
      append(`${sur}/${giv}`);
      if (glued) append(tStr);
      else append(` ${tStr}`);
      if (tpl === 'gds_ssr_docs' && p.docCode) {
        const dtCode = p.docType === 'PASSPORT' ? 'P' : 'I';
        const dobGds = `${pad2(p.d)}${MONTHS[p.m - 1]}${p.y}`;
        append(`\nSSR DOCS VN HK1 ${dtCode}/VNM/${p.docCode}/VNM/${dobGds}/${p.gender}/15MAR30/${sur}/${giv}`);
        passengers.push(buildGold(p, true, true, true, true));
      } else {
        passengers.push(buildGold(p, true, true, false, false));
      }
    }
  } else if (tpl === 'column_paste') {
    const nPax = 2 + Math.floor(rng() * 2);
    const paxList = Array.from({ length: nPax }, () => genPax(rng, split, 'ADT'));
    const order = pick(rng, ['name_dob_doc', 'dob_name_doc', 'name_doc']);
    const writeNames = () => paxList.forEach((p, i) => {
      if (i > 0) append('\n');
      addEnt(p.displayName, 'NAME', i, append(p.displayName));
    });
    const writeDobs = () => paxList.forEach((p, i) => {
      if (i > 0) append('\n');
      const ds = formatDob(rng, p);
      addEnt(ds, 'DOB', i, append(ds));
    });
    const writeDocs = () => paxList.forEach((p, i) => {
      if (i > 0) append('\n');
      const dc = p.docRaw ?? genCccd(rng, p.gender, p.y);
      p.docType = p.docRaw ? p.docType : 'CCCD';
      p.docCode = p.docRaw ? p.docCode : dc;
      addEnt(dc, 'DOC', i, append(dc));
    });
    if (order === 'name_dob_doc') { writeNames(); append('\n'); writeDobs(); append('\n'); writeDocs(); }
    else if (order === 'dob_name_doc') { writeDobs(); append('\n'); writeNames(); append('\n'); writeDocs(); }
    else { writeNames(); append('\n'); writeDocs(); }
    for (const p of paxList) {
      passengers.push(buildGold(p, false, order !== 'name_doc', order !== 'name_doc', true));
    }
  } else if (tpl === 'mixed_bracket_unseen') {
    const p = genPax(rng, split, 'ADT');
    const hasDoc = !!p.docRaw;
    append(`SĐT ${genPhone(rng)} - `);
    addEnt(p.displayName, 'NAME', 0, append(p.displayName));
    append(' (');
    const tm = formatTitleWithMeta(rng, p);
    addEnt(tm.text, 'TITLE', 0, append(tm.text));
    append(') - NS: ');
    const dStr = formatDob(rng, p);
    addEnt(dStr, 'DOB', 0, append(dStr));
    if (hasDoc) {
      append(p.docType === 'PASSPORT' ? ' - PP:' : ' - CC:');
      const code = p.docType === 'PASSPORT' ? p.docCode! : p.docRaw!;
      addEnt(code, 'DOC', 0, append(code));
    }
    passengers.push(buildGold(p, tm.statesGender, true, true, hasDoc));
  }

  for (const e of entities) {
    if (e.start < 0 || e.end > text.length || e.start >= e.end) {
      throw new Error(`Invalid span on ${id}: ${JSON.stringify(e)} textLen=${text.length}`);
    }
  }

  const slice: DatasetRecord['slice'] =
    tpl === 'legacy_line' || tpl === 'legacy_slash'
      ? 'legacy'
      : tpl === 'comma_punct' || tpl === 'doc_first'
        ? 'punctuation_reorder'
        : tpl === 'labeled_block' || tpl === 'reversed_labeled_unseen'
          ? 'multiline_single'
          : tpl === 'zalo_list'
            ? 'multiline_multi'
            : tpl === 'excel_tsv_header' || tpl === 'pipe_table_header' || tpl === 'csv_split_name_unseen' || tpl === 'gds_nm1' || tpl === 'gds_ssr_docs'
              ? 'gds_excel'
              : tpl === 'column_paste'
                ? 'column_paste'
                : tpl === 'zero_pax_chat'
                  ? 'adversarial'
                  : tpl === 'typo_chat'
                    ? 'typo_partial'
                    : 'zalo_prose';

  return {
    id,
    text,
    source: 'synthetic',
    slice,
    templateFamily: tpl,
    nameGroup: split,
    flightDate: FLIGHT_DATE,
    today: TODAY,
    passengers,
    entities,
  };
}

function main(): void {
  const args = process.argv.slice(2);
  let seed = 42;
  let total = 20000;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--seed' && args[i + 1]) seed = Number(args[++i]);
    if (args[i] === '--n' && args[i + 1]) total = Number(args[++i]);
  }
  const rng = mulberry32(seed);
  const outDir = join(process.cwd(), 'data', 'generated');
  mkdirSync(outDir, { recursive: true });

  const nTrain = Math.floor(total * 0.8);
  const nDev = Math.floor(total * 0.1);
  const nUnseen = total - nTrain - nDev;

  const writeSplit = (name: string, count: number, split: 'train' | 'unseen'): void => {
    const lines: string[] = [];
    for (let i = 0; i < count; i++) {
      lines.push(JSON.stringify(renderRecord(rng, `${name}_${i}`, split)));
    }
    writeFileSync(join(outDir, `${name}.jsonl`), lines.join('\n') + '\n', 'utf8');
    console.log(`Wrote ${count} records -> data/generated/${name}.jsonl`);
  };

  writeSplit('train', nTrain, 'train');
  writeSplit('dev_syn', nDev, 'train');
  writeSplit('test_unseen', nUnseen, 'unseen');
}

main();
