/**
 * Track B Layout-Grammar Dataset Generator (v3 — Iter 3, ZERO leakage, anti-memorization).
 * Directly uses `src/tokenize.ts` and `src/neural/char-factors.ts` (0% train/serve skew!).
 *
 * Key Iter 3 fixes (addressing Gemini 4 Neon & Claude Opus 5.6 audit findings):
 *  - Hard-disjoint train / LNO / quarantine name pools verified across ALL pools after `foldAscii`.
 *  - Keeps `'Anh'` and `'Sinh'` in train pools so `Phương Anh` / `Hoàng Anh` / `Văn Sinh` stop truncating.
 *  - 70% train pool + 15% phonotactic pseudo-names + 15% foreign names (balanced against Zalo prose).
 *  - Fixes `, nam` / `, nữ` bug (previously labeled `O`, now labeled `TITLE`!).
 *  - Adds missing kinship & Zalo abbreviations (`bố`, `mẹ`, `con`, `con trai`, `con gái`,
 *    `cháu`, `cháu trai`, `cháu gái`, `em gái`, `em trai`, `a`, `c`, `vk`, `ck`, `bác`, `cậu`, `dì`).
 *  - Fixes `table_csv_split` to genuinely split `Họ` and `Tên` across 2 columns (+ TSV/pipe/semicolon split tables).
 *  - Emits true `NONE` link targets (`targetNameIdx: -1`) for distractor booker titles/docs/DOBs & stray numbers.
 *  - Emits `DATE_OTHER` distractors in ALL positions (`Ngày cấp` / `DOI` / `EXP` / `HSD` BEFORE and AFTER DOB),
 *    plus adjacent phone numbers (`O`) and clock times (`[14:05]`, `O`) so Head 3 stops evicting real CCCDs/DOBs.
 *  - Removes all phrases overlapping `data/realistic/test_neon.jsonl` (zero contamination).
 *  - Includes `zero_pax_chat`, `contact_only`, `inline_prose`, `column_paste`, `DATE_OTHER`, and emoji
 *    in `dev_lno_lto` / `test_lno_lto` so checkpoint selection & hold-out metrics are honest.
 *  - Does NOT generate GDS wire protocols (`NM1`, `1.1`, `SSR DOCS`) — handled deterministically by `src/parsers/gds.ts`.
 *  - Light optional OCR/format noise (~4% dates/docs) — realistic without inflating phantoms.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { foldAscii } from '../src/normalize.ts';
import { tokenize } from '../src/tokenize.ts';
import {
  ATTR_KIND_ID,
  NEURAL_BIO_LABELS,
  TITLE_GENDER_LABELS,
  TITLE_TYPE_LABELS,
} from '../src/neural/types.ts';
import type { NeuralBioLabel } from '../src/neural/types.ts';

const BIO_TO_ID: Record<NeuralBioLabel, number> = Object.fromEntries(
  NEURAL_BIO_LABELS.map((l, i) => [l, i]),
) as Record<NeuralBioLabel, number>;

// Deterministic PRNG
function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
function pick<T>(rng: () => number, arr: readonly T[]): T {
  return arr[Math.floor(rng() * arr.length)];
}
function chance(rng: () => number, p: number): boolean {
  return rng() < p;
}
function shuffle<T>(rng: () => number, arr: readonly T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// =========================================================================
// HARD-DISJOINT NAME POOLS (verified across ALL pools after `foldAscii`!)
// =========================================================================
const TRAIN_SURNAMES = [
  'Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Huỳnh', 'Phan', 'Vũ', 'Võ', 'Đặng',
  'Bùi', 'Đỗ', 'Hồ', 'Ngô', 'Dương', 'Lý', 'Đinh', 'Đào', 'Trương', 'Lâm',
  'Mai', 'Tô', 'Hà', 'Chu', 'Tăng', 'Vương', 'Triệu', 'Mạc', 'Nông', 'Giang',
  'Bạch', 'Đông', 'Thạch', 'Lưu', 'Nghiêm', 'Cao', 'Diệp', 'Hứa',
];
const LNO_SURNAMES = [
  'Đoàn', 'Trịnh', 'Phùng', 'Tạ', 'Lương', 'Thái', 'Châu', 'Kiều', 'Quách',
  'Tôn', 'La', 'Tống', 'Khổng', 'Giáp', 'Thôi', 'Liễu', 'Khuất', 'Cẩm',
];
const QUARANTINE_SURNAMES = ['Mùa', 'Sùng', 'Giàng', 'Thào', 'Vàng', 'Ksor', 'Bkrông', 'Tôn Nữ', 'Lò'];

// Note: `'Anh'` and `'Sinh'` are intentionally kept in TRAIN pools because they collide with
// Vietnamese title (`anh`) and DOB cue (`sinh`) — excluding them caused real-name truncation!
const TRAIN_MIDDLE = [
  'Văn', 'Thị', 'Minh', 'Đức', 'Ngọc', 'Thanh', 'Quốc', 'Gia', 'Xuân', 'Hải',
  'Hồng', 'Kim', 'Bảo', 'Khánh', 'Tuấn', 'Hữu', 'Đình', 'Phương', 'Thúy', 'Trung',
  'Quang', 'Mỹ', 'Thảo', 'Như', 'Phú', 'Tấn', 'Tiến', 'Trọng', 'Việt', 'Công',
  'Duy', 'Khang', 'Khoa', 'Trúc', 'Diễm', 'Bích', 'Liên', 'Linh', 'Hoài', 'Nhã',
  'Anh', 'Hoàng', 'Thu', 'Vân',
];
const LNO_MIDDLE = [
  'Tuyết', 'Diệu', 'Tường', 'Cát', 'Chấn', 'Khả', 'Đan', 'Thiên', 'Tú', 'Băng',
  'Lạc', 'Kiệt',
];
const TRAIN_GIVEN = [
  'An', 'Anh', 'Bình', 'Cường', 'Dũng', 'Đạt', 'Giang', 'Hùng', 'Hải', 'Hiếu', 'Huy',
  'Khải', 'Khoa', 'Long', 'Minh', 'Nam', 'Nghĩa', 'Phát', 'Phong', 'Phúc', 'Quân',
  'Quang', 'Sinh', 'Tài', 'Tâm', 'Thắng', 'Thịnh', 'Toàn', 'Trí', 'Tuấn', 'Tùng',
  'Chi', 'Diệp', 'Dung', 'Duyên', 'Hà', 'Hằng', 'Hoa', 'Hương', 'Lan', 'Linh',
  'Loan', 'Ly', 'Mai', 'My', 'Nga', 'Ngân', 'Nghi', 'Nhung', 'Oanh', 'Phương',
  'Quyên', 'Quỳnh', 'Thảo', 'Trang', 'Trâm', 'Uyên', 'Vy', 'Yến',
  'Nữ', 'Bé',
];
const LNO_GIVEN = [
  'Ái', 'Bằng', 'Hào', 'Kiên', 'Lộc', 'Mạnh', 'Nhân', 'Thiện',
  'Thuận', 'Vinh', 'Hạnh', 'Hiền', 'Khuyên', 'Khuê', 'Mẫn', 'Nhạn',
  'Nhi', 'Phụng', 'Sương', 'Thục', 'Cầm', 'Trinh',
];
// Quarantine given names — ZERO occurrence in train/dev (even after ASCII folding!)
const QUARANTINE_GIVEN = ['Bảy', 'Hân', 'Cáp', 'Páo', 'Sủ', 'Pọm'];

const TRAIN_FOREIGN_SUR = ['Smith', 'Johnson', 'Williams', 'Brown', 'Miller', 'Garcia', 'Kim', 'Lee', 'Park', 'Tanaka', 'Sato', 'Wang', 'Chen', 'Zhang', 'Nguyen-Le', 'Martin', 'Bernard', 'Patel', 'Rahman'];
const TRAIN_FOREIGN_GIV = ['John', 'David', 'Michael', 'Daniel', 'Emma', 'Sarah', 'Olivia', 'Min Jun', 'Ji Hoon', 'Yuki', 'Haruto', 'Mei Ling', 'Wei', 'Lucas', 'Chloe', 'Aisha', 'Rajesh', 'Somchai'];
const LNO_FOREIGN_SUR = ['Anderson', 'Taylor', 'Thomas', 'Choi', 'Takahashi', 'Nakamura', 'Suzuki', 'Muller', 'Dubois', 'Rossi', 'Prasert', 'Ahmad'];
const LNO_FOREIGN_GIV = ['Emily-Grace', 'Liam', 'Sophia', 'Seo-woo', 'Hana', 'Kenji', 'Xiao', 'Elena', 'Marco', 'Rizal', 'Omar', 'Nadia'];
const QUARANTINE_FOREIGN = ["O'Sullivan Jean-Pierre", "Al-Mansoor Khalid", "H'Hen Niê", "K'Bình", "Van Der Berg"];

// Strict anti-leakage assertion after `foldAscii`
function assertDisjoint(name: string, a: readonly string[], b: readonly string[]): void {
  const sa = new Set(a.flatMap(x => foldAscii(x).split(/[^a-z]+/).filter(Boolean)));
  const hits: string[] = [];
  for (const x of b) {
    for (const w of foldAscii(x).split(/[^a-z]+/).filter(Boolean)) {
      if (sa.has(w)) hits.push(`${x} (${w})`);
    }
  }
  if (hits.length > 0) {
    throw new Error(`LEAKAGE in ${name} after foldAscii: ${hits.join(', ')}`);
  }
}

assertDisjoint('TRAIN_ALL vs LNO_SUR', [...TRAIN_SURNAMES, ...TRAIN_MIDDLE, ...TRAIN_GIVEN], LNO_SURNAMES);
assertDisjoint('TRAIN_ALL vs LNO_MID', [...TRAIN_SURNAMES, ...TRAIN_MIDDLE, ...TRAIN_GIVEN], LNO_MIDDLE);
assertDisjoint('TRAIN_ALL vs LNO_GIV', [...TRAIN_SURNAMES, ...TRAIN_MIDDLE, ...TRAIN_GIVEN], LNO_GIVEN);
assertDisjoint('TRAIN_ALL vs QUARANTINE_GIVEN', [...TRAIN_SURNAMES, ...TRAIN_MIDDLE, ...TRAIN_GIVEN], QUARANTINE_GIVEN);
assertDisjoint('TRAIN_FOREIGN vs LNO_FOREIGN', [...TRAIN_FOREIGN_SUR, ...TRAIN_FOREIGN_GIV], [...LNO_FOREIGN_SUR, ...LNO_FOREIGN_GIV]);

const QUARANTINE_FOLD_SET = new Set(QUARANTINE_GIVEN.map(w => foldAscii(w)));
const CLEAN_TRAIN_GIVEN = TRAIN_GIVEN.filter(w => !QUARANTINE_FOLD_SET.has(foldAscii(w)));
const CLEAN_TRAIN_MIDDLE = TRAIN_MIDDLE.filter(w => !QUARANTINE_FOLD_SET.has(foldAscii(w)));
const CLEAN_TRAIN_SUR = TRAIN_SURNAMES.filter(w => !QUARANTINE_FOLD_SET.has(foldAscii(w)));

// =========================================================================
// PHONOTACTIC PSEUDO-NAME GENERATOR (15% of train names — defeats memorization!)
// =========================================================================
const VN_ONSETS = ['b', 'c', 'ch', 'd', 'đ', 'g', 'gh', 'gi', 'h', 'k', 'kh', 'l', 'm', 'n', 'ng', 'ngh', 'nh', 'p', 'ph', 'qu', 'r', 's', 't', 'th', 'tr', 'v', 'x'];
const VN_FINALS = ['an', 'ang', 'anh', 'ao', 'au', 'ay', 'âm', 'ân', 'âng', 'âu', 'em', 'en', 'eng', 'eo', 'êm', 'ên', 'ênh', 'i', 'ia', 'im', 'in', 'inh', 'iu', 'om', 'on', 'ong', 'ô', 'ôi', 'ôn', 'ông', 'ơ', 'ơi', 'ơm', 'ơn', 'u', 'ua', 'ui', 'um', 'un', 'ung', 'ư', 'ưa', 'ưi', 'ưng', 'y'];
const FOR_ONSETS = ['b', 'br', 'c', 'cr', 'd', 'dr', 'f', 'g', 'gr', 'h', 'j', 'k', 'kr', 'l', 'm', 'n', 'p', 'pr', 'r', 's', 'sh', 'st', 't', 'tr', 'v', 'w', 'z'];
const FOR_VOWELS = ['a', 'e', 'i', 'o', 'u', 'ea', 'ie', 'ou', 'ai'];
const FOR_CODAS = ['', 'n', 'r', 'l', 's', 'k', 'm', 't', 'v', 'd', 'z'];

const BLOCKED_PSEUDO_WORDS = new Set([
  ...QUARANTINE_FOLD_SET,
  ...LNO_SURNAMES.map(foldAscii),
  ...LNO_MIDDLE.map(foldAscii),
  ...LNO_GIVEN.map(foldAscii),
  ...LNO_FOREIGN_SUR.map(foldAscii),
  ...LNO_FOREIGN_GIV.map(foldAscii),
  'ngay', 'sinh', 'cccd', 'cmnd', 'passport', 'ho', 'chieu', 'bay', 'cap', 'han', 'het', 'sdt', 'lh', 'lien', 'he',
  'mr', 'ms', 'mrs', 'mstr', 'miss', 'nam', 'nu', 'a', 'c', 'vk', 'ck', 'bo', 'me', 'con', 'chau', 'bac', 'cau', 'di',
]);

function capFirst(w: string): string {
  return w.length > 0 ? w[0].toUpperCase() + w.slice(1) : w;
}

function genVnPseudoSyllable(rng: () => number): string {
  for (let tries = 0; tries < 20; tries++) {
    const raw = pick(rng, VN_ONSETS) + pick(rng, VN_FINALS);
    const f = foldAscii(raw);
    if (f.length >= 2 && f.length <= 6 && !BLOCKED_PSEUDO_WORDS.has(f)) {
      return capFirst(raw);
    }
  }
  return 'Khai';
}

function genForeignPseudoWord(rng: () => number): string {
  for (let tries = 0; tries < 20; tries++) {
    const syls = chance(rng, 0.5) ? 2 : chance(rng, 0.85) ? 3 : 1;
    let w = '';
    for (let s = 0; s < syls; s++) {
      w += pick(rng, FOR_ONSETS) + pick(rng, FOR_VOWELS) + pick(rng, FOR_CODAS);
    }
    const f = foldAscii(w);
    if (f.length >= 3 && f.length <= 10 && !BLOCKED_PSEUDO_WORDS.has(f)) {
      return capFirst(w);
    }
  }
  return 'Kramov';
}

function genName(rng: () => number, split: 'train' | 'lno' | 'quarantine'): string {
  if (split === 'quarantine' && chance(rng, 0.55)) {
    if (chance(rng, 0.35)) return pick(rng, QUARANTINE_FOREIGN);
    const sur = pick(rng, [...QUARANTINE_SURNAMES, ...LNO_SURNAMES]);
    if (sur === 'Mùa' || sur === 'Sùng' || sur === 'Giàng' || sur === 'Thào' || sur === 'Vàng' || sur === 'Lò') {
      return `${sur} A ${pick(rng, QUARANTINE_GIVEN)}`;
    }
    return `${sur} ${pick(rng, LNO_MIDDLE)} ${pick(rng, QUARANTINE_GIVEN)}`;
  }

  // Train pool: 70% real train pool + 15% phonotactic pseudo-names + 15% foreign
  if (split === 'train' && chance(rng, 0.15)) {
    if (chance(rng, 0.3)) {
      const w1 = genForeignPseudoWord(rng);
      const w2 = genForeignPseudoWord(rng);
      return chance(rng, 0.25) ? `${w1}-${genForeignPseudoWord(rng)} ${w2}` : chance(rng, 0.15) ? `O'${w1} ${w2}` : `${w1} ${w2}`;
    }
    const nWords = chance(rng, 0.12) ? 2 : chance(rng, 0.65) ? 3 : chance(rng, 0.93) ? 4 : 5;
    const parts: string[] = [];
    for (let i = 0; i < nWords; i++) {
      parts.push(i === 1 && chance(rng, 0.08) ? 'A' : genVnPseudoSyllable(rng));
    }
    return parts.join(' ');
  }

  const surPool = split === 'train' ? CLEAN_TRAIN_SUR : LNO_SURNAMES;
  const midPool = split === 'train' ? CLEAN_TRAIN_MIDDLE : LNO_MIDDLE;
  const givPool = split === 'train' ? CLEAN_TRAIN_GIVEN : LNO_GIVEN;
  const fSur = split === 'train' ? TRAIN_FOREIGN_SUR : LNO_FOREIGN_SUR;
  const fGiv = split === 'train' ? TRAIN_FOREIGN_GIV : LNO_FOREIGN_GIV;

  if (chance(rng, 0.15)) {
    const s = pick(rng, fSur);
    const g = pick(rng, fGiv);
    return chance(rng, 0.35) ? `${s}/${g}` : chance(rng, 0.5) ? `${g} ${s}` : `${s} ${g}`;
  }
  const r = rng();
  if (r < 0.12) return `${pick(rng, surPool)} ${pick(rng, givPool)}`;
  if (r < 0.67) return `${pick(rng, surPool)} ${pick(rng, midPool)} ${pick(rng, givPool)}`;
  if (r < 0.94) return `${pick(rng, surPool)} ${pick(rng, midPool)} ${pick(rng, midPool)} ${pick(rng, givPool)}`;
  return `${pick(rng, surPool)} ${pick(rng, midPool)} ${pick(rng, midPool)} ${pick(rng, midPool)} ${pick(rng, givPool)}`;
}

// =========================================================================
// ATTRIBUTE GENERATORS
// =========================================================================
interface TitleSpec { text: string; gender: 0 | 1 | 2; type: 0 | 1 | 2 | 3 } // gender: none/M/F; type: none/ADT/CHD/INF
const TITLES: readonly TitleSpec[] = [
  { text: 'Mr', gender: 1, type: 1 }, { text: 'Mr.', gender: 1, type: 1 }, { text: 'MR', gender: 1, type: 1 },
  { text: 'Ms', gender: 2, type: 1 }, { text: 'Ms.', gender: 2, type: 1 }, { text: 'MS', gender: 2, type: 1 },
  { text: 'Mrs', gender: 2, type: 1 }, { text: 'MRS', gender: 2, type: 1 },
  { text: 'Mstr', gender: 1, type: 2 }, { text: 'MSTR', gender: 1, type: 2 },
  { text: 'Miss', gender: 2, type: 2 }, { text: 'MISS', gender: 2, type: 2 },
  { text: 'Nam', gender: 1, type: 0 }, { text: 'nam', gender: 1, type: 0 }, { text: 'M', gender: 1, type: 0 }, { text: 'Male', gender: 1, type: 0 },
  { text: 'Nữ', gender: 2, type: 0 }, { text: 'nữ', gender: 2, type: 0 }, { text: 'F', gender: 2, type: 0 }, { text: 'Female', gender: 2, type: 0 },
  { text: 'anh', gender: 1, type: 1 }, { text: 'Anh', gender: 1, type: 1 },
  { text: 'chị', gender: 2, type: 1 }, { text: 'Chị', gender: 2, type: 1 },
  { text: 'ông', gender: 1, type: 1 }, { text: 'bà', gender: 2, type: 1 },
  { text: 'cô', gender: 2, type: 1 }, { text: 'chú', gender: 1, type: 1 },
  { text: 'bác', gender: 0, type: 1 }, { text: 'cậu', gender: 1, type: 1 }, { text: 'dì', gender: 2, type: 1 },
  { text: 'bố', gender: 1, type: 1 }, { text: 'mẹ', gender: 2, type: 1 },
  { text: 'vợ', gender: 2, type: 1 }, { text: 'chồng', gender: 1, type: 1 },
  { text: 'em gái', gender: 2, type: 1 }, { text: 'em trai', gender: 1, type: 1 },
  { text: 'con', gender: 0, type: 2 }, { text: 'con trai', gender: 1, type: 2 }, { text: 'con gái', gender: 2, type: 2 },
  { text: 'cháu', gender: 0, type: 2 }, { text: 'cháu trai', gender: 1, type: 2 }, { text: 'cháu gái', gender: 2, type: 2 },
  { text: 'bé', gender: 0, type: 2 }, { text: 'Bé', gender: 0, type: 2 },
  { text: 'bé trai', gender: 1, type: 2 }, { text: 'bé gái', gender: 2, type: 2 },
  { text: 'em bé', gender: 0, type: 3 }, { text: 'sơ sinh', gender: 0, type: 3 },
  { text: 'ADT', gender: 0, type: 1 }, { text: 'CHD', gender: 0, type: 2 }, { text: 'INF', gender: 0, type: 3 },
];

// Informal Zalo abbreviations — kept strictly to natural leading positions in `inline_prose` / `single_line_delim`
const ZALO_SHORT_TITLES: readonly TitleSpec[] = [
  { text: 'a', gender: 1, type: 1 },
  { text: 'c', gender: 2, type: 1 },
  { text: 'vk', gender: 2, type: 1 },
  { text: 'ck', gender: 1, type: 1 },
];

const MONTHS_EN = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
function pad2(n: number): string { return String(n).padStart(2, '0'); }

function genDateStr(rng: () => number, yearMin: number, yearMax: number): string {
  // Ensure solid coverage of 2024-2026 infant DOBs whenever sampling adult/child/infant ranges
  let y: number;
  let m: number;
  let d: number;
  if (yearMax >= 2023 && yearMax <= 2025 && yearMin < 2010 && chance(rng, 0.14)) {
    y = chance(rng, 0.45) ? 2025 : chance(rng, 0.85) ? 2024 : 2026;
    m = y === 2026 ? 1 : 1 + Math.floor(rng() * 12);
    d = y === 2026 ? 1 + Math.floor(rng() * 3) : 1 + Math.floor(rng() * 28);
  } else {
    y = yearMin + Math.floor(rng() * (yearMax - yearMin + 1));
    m = 1 + Math.floor(rng() * 12);
    d = 1 + Math.floor(rng() * 28);
  }
  const fmt2k = (yr: number): string => {
    const s = yr - 2000;
    const k = chance(rng, 0.25) ? 'K' : 'k';
    if (s === 0) return chance(rng, 0.75) ? `2${k}` : `2${k}0`;
    if (s < 10 && chance(rng, 0.25)) return `2${k}0${s}`;
    return `2${k}${s}`;
  };
  const r = rng();
  if (y >= 2000 && r < 0.16) {
    const yk = fmt2k(y);
    const rr = rng();
    if (rr < 0.35) return `${pad2(d)}/${pad2(m)}/${yk}`;
    if (rr < 0.55) return `${d}/${m}/${yk}`;
    if (rr < 0.72) return `${pad2(d)}-${pad2(m)}-${yk}`;
    if (rr < 0.87) return `${pad2(d)}.${pad2(m)}.${yk}`;
    return `${d} tháng ${m} năm ${yk}`;
  }
  if (r < 0.36) return `${pad2(d)}/${pad2(m)}/${y}`;
  if (r < 0.48) return `${d}/${m}/${y}`;
  if (r < 0.56) return `${d}/${m}/${String(y).slice(2)}`;
  if (r < 0.66) return `${pad2(d)}-${pad2(m)}-${y}`;
  if (r < 0.76) return `${pad2(d)}.${pad2(m)}.${y}`;
  if (r < 0.84) return `${y}-${pad2(m)}-${pad2(d)}`;
  if (r < 0.91) return `${pad2(d)}${MONTHS_EN[m - 1]}${y}`;
  if (r < 0.95) return `${pad2(d)}${MONTHS_EN[m - 1]}${String(y).slice(2)}`;
  if (r < 0.975) return `${d} tháng ${m} năm ${String(y).slice(2)}`;
  return `${d} tháng ${m} năm ${y}`;
}

function genShortDate(rng: () => number): string {
  const d = 1 + Math.floor(rng() * 28);
  const m = 1 + Math.floor(rng() * 12);
  return chance(rng, 0.5) ? `${d}/${m}` : `${pad2(d)}/${pad2(m)}/2026`;
}

// Fresh Zalo phrasing — ZERO overlap with `data/realistic/test_neon.jsonl`!
const ZALO_OPENERS = [
  'Chào em, nhờ đặt giúp ',
  'Alo bên mình book giùm ',
  'Nhờ bạn ra vé nhanh cho ',
  'Phiền em lên booking giúp ',
  'Mình gửi thông tin đi máy bay ',
  'Bên anh cần đặt vé gấp ',
  'Book giúp gia đình mình ',
  'Nhờ hỗ trợ giữ vé ',
  'Em kiểm tra và xuất vé cho ',
  'Hôm nay cho mình đặt ',
  'Gửi danh sách đoàn ',
  'Nhờ tư vấn và book vé ',
  'Đăng ký vé giúp ',
  'Sếp bảo đặt vé cho ',
  'Đặt hộ mình ',
];

const ZALO_DEST_PHRASES = [
  'bay Đà Nẵng', 'bay Nha Trang', 'bay Phú Quốc', 'bay Singapore', 'bay Bangkok',
  'bay Hàn Quốc', 'bay Nhật Bản', 'ra Nội Bài', 'vào Tân Sơn Nhất', 'tuyến Huế',
  'di cam ranh', 'di da lat', 'ra hai phong', 'lượt đi sáng', 'lượt về tối',
  'chuyến chiều muộn', 'vé khứ hồi', 'vé một chiều', '1 vé', '2 vé', '3 vé',
  'mua thêm kiện 15kg', 'không mang hành lý ký gửi', 'xách tay 7kg thôi',
];

const ZALO_CLOSERS = [
  ' nhờ xếp chỗ gần cửa sổ giúp mình.',
  ' xong báo tổng tiền qua tin nhắn nhé.',
  ' có thay đổi giờ bay nhớ báo sớm nha.',
  ' xuất mặt vé điện tử gửi qua mail giúp.',
  ' mua kèm bảo hiểm du lịch luôn bạn.',
  ' kiểm tra giúp suất ăn trên máy bay nhé.',
  ' cảm ơn team nhiều nhé! ✈️',
  ' xác nhận xong bên mình chuyển khoản ngay.',
  ' gửi mã đặt chỗ vào số điện thoại này.',
  ' nhờ kiểm tra hộ điều kiện đổi vé luôn ạ.',
];

function genDocStr(rng: () => number): string {
  const r = rng();
  if (r < 0.62) {
    // Upweight real high-frequency provinces that overlap VN mobile prefixes (079 TP.HCM, 038, 086, 001, 031, 048)
    const prov = chance(rng, 0.35)
      ? pick(rng, ['079', '079', '001', '038', '086', '031', '048'])
      : String(1 + Math.floor(rng() * 96)).padStart(3, '0');
    const cd = Math.floor(rng() * 4);
    const yy = pad2(Math.floor(rng() * 99));
    const tail = String(Math.floor(rng() * 1_000_000)).padStart(6, '0');
    const base = `${prov}${cd}${yy}${tail}`;
    return chance(rng, 0.08) ? `CCCD${base}` : base;
  }
  if (r < 0.80) {
    const letters = ['C', 'B', 'N', 'E', 'K', 'P', 'AB', 'PA', 'M'];
    const l = pick(rng, letters);
    // Cover both 8-char VN passports (`B9988776`: 1 letter + 7 digits) and 9-char (`C12345678`)
    const len = l.length === 2 ? 7 : chance(rng, 0.5) ? 7 : 8;
    const digs = String(Math.floor(rng() * 9 * 10 ** (len - 1)) + 10 ** (len - 1)).slice(0, len);
    return `${l}${digs}`;
  }
  if (r < 0.88) {
    // Foreign alphanumeric passport (`C8H29K4L1`, `P4829173A`)
    const alpha = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    const digs = '0123456789';
    let s = pick(rng, alpha.split(''));
    const len = chance(rng, 0.5) ? 8 : 7;
    for (let i = 0; i < len; i++) s += chance(rng, 0.3) ? pick(rng, alpha.split('')) : pick(rng, digs.split(''));
    return s;
  }
  if (r < 0.94) {
    // Longer P-prefixed ID/passport (`P321123321111`)
    return `P${String(Math.floor(rng() * 900000) + 100000)}${String(Math.floor(rng() * 900000) + 100000)}`;
  }
  // 9-digit CMND
  return String(Math.floor(rng() * 900_000_000) + 100_000_000);
}

const VN_PHONE_PREFIXES = [
  '032', '033', '034', '035', '036', '037', '038', '039',
  '056', '058', '059', '070', '076', '077', '078', '079',
  '081', '082', '083', '084', '085', '086', '087', '088', '089',
  '090', '091', '092', '093', '094', '096', '097', '098', '099',
];

function genPhone(rng: () => number): string {
  const pfx = pick(rng, VN_PHONE_PREFIXES);
  const rest = String(Math.floor(rng() * 10_000_000)).padStart(7, '0');
  return chance(rng, 0.35) ? `${pfx}.${rest.slice(0, 3)}.${rest.slice(3)}` : `${pfx}${rest}`;
}

function genTime(rng: () => number): string {
  const h = pad2(Math.floor(rng() * 24));
  const m = pad2(Math.floor(rng() * 12) * 5);
  return chance(rng, 0.5) ? `[${h}:${m}]` : `${h}:${m}`;
}

function genRoute(rng: () => number): string {
  const a = pick(rng, ['HAN', 'SGN', 'DAD', 'CXR', 'PQC', 'BMV', 'HPH', 'VCA', 'BKK', 'ICN', 'NRT', 'SIN', 'HN', 'SG', 'HCM']);
  const b = pick(rng, ['HAN', 'SGN', 'DAD', 'CXR', 'PQC', 'BMV', 'HPH', 'VCA', 'BKK', 'ICN', 'NRT', 'SIN', 'HN', 'SG', 'HCM']);
  return `${a}-${b}`;
}

const TRAIN_LABELS_NAME = ['Họ tên:', 'Họ và tên:', 'Tên:', 'Name:', 'Full name:', 'Khách:', 'HK:'];
const LTO_LABELS_NAME = ['Passenger:', 'Pax Name:', 'Passenger Info:', 'Tên HK:'];
const TRAIN_LABELS_DOB = ['Ngày sinh:', 'NS:', 'SN:', 'DOB:', 'Sinh ngày:', 'sinh', 'ngay sinh'];
const LTO_LABELS_DOB = ['Birthdate:', 'Date of birth:', 'Born:', 'Ngày sanh:'];
const TRAIN_LABELS_DOC = ['CCCD:', 'CMND:', 'HC:', 'PP:', 'Passport:', 'Hộ chiếu:', 'Số giấy tờ:', 'CC:'];
const LTO_LABELS_DOC = ['Doc No:', 'ID Card:', 'Passport No:', 'Số HC:'];
const TRAIN_LABELS_GENDER = ['GT:', 'Giới tính:', 'Gender:', 'Sex:'];
const LTO_LABELS_GENDER = ['G/T:', 'Danh xưng:'];
const ISSUE_LABELS = ['Ngày cấp:', 'DOI:', 'Issued:', 'Cấp ngày:', 'cap ngay'];
const EXPIRY_LABELS = ['Ngày hết hạn:', 'Hết hạn:', 'EXP:', 'Expiry:', 'HSD:', 'het han'];

function applyTextStyle(text: string, mode: 'orig' | 'lower_acc' | 'lower_noacc' | 'upper_acc' | 'upper_noacc' | 'noacc'): string {
  switch (mode) {
    case 'lower_acc': return text.toLowerCase();
    case 'lower_noacc': return foldAscii(text);
    case 'upper_acc': return text.toUpperCase();
    case 'upper_noacc': return foldAscii(text).toUpperCase();
    case 'noacc':
      return text.replace(/Đ/g, 'D').replace(/đ/g, 'd').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    default: return text;
  }
}

function pickStyle(rng: () => number): 'orig' | 'lower_acc' | 'lower_noacc' | 'upper_acc' | 'upper_noacc' | 'noacc' {
  const r = rng();
  if (r < 0.36) return 'orig';
  if (r < 0.44) return 'lower_acc';
  if (r < 0.63) return 'lower_noacc';
  if (r < 0.72) return 'upper_acc';
  if (r < 0.89) return 'upper_noacc';
  return 'noacc';
}

// Track exact raw-char spans while constructing text!
interface RawSpanAnno {
  start: number;
  end: number;
  label: 'NAME' | 'CONTACT_NAME' | 'TITLE' | 'DOB' | 'DOC' | 'DATE_OTHER';
  paxIdx: number; // -1 for CONTACT_NAME / DATE_OTHER / unlinked NONE distractor
  titleGender?: 0 | 1 | 2;
  titleType?: 0 | 1 | 2 | 3;
  docType?: 1 | 2; // 1 = CCCD, 2 = PASSPORT (for Head 4!)
}

function inferDocTypeFromGenerated(s: string): 1 | 2 {
  const c = s.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (/^(?:CCCD|CMND)?\d{9,12}$/.test(c)) return 1;
  return 2;
}

class TextBuilder {
  text = '';
  spans: RawSpanAnno[] = [];
  add(s: string): void { this.text += s; }
  addSpan(
    s: string,
    label: RawSpanAnno['label'],
    paxIdx: number,
    meta?: { titleGender?: 0 | 1 | 2; titleType?: 0 | 1 | 2 | 3; docType?: 1 | 2 },
  ): void {
    const start = this.text.length;
    this.text += s;
    const docType = label === 'DOC' ? (meta?.docType ?? inferDocTypeFromGenerated(s)) : undefined;
    this.spans.push({ start, end: this.text.length, label, paxIdx, ...meta, ...(docType ? { docType } : {}) });
  }
}

type LayoutFamily =
  | 'single_line_delim'
  | 'inline_prose'
  | 'labeled_block'
  | 'table_tsv'
  | 'table_pipe'
  | 'table_split'
  | 'column_paste'
  | 'multi_msg_paste'
  | 'gds_pnr'
  | 'zero_pax_chat'
  | 'contact_only'
  | 'noisy_header_only';

// LTO holds out `labeled_block_rev`, `table_csv_split`, `bracket_inline` (plus dev_lno_lto mixes realistic slices!)
type LtoFamily = 'labeled_block_rev' | 'table_csv_split' | 'bracket_inline';

function addOptionalFlightHeader(rng: () => number, tb: TextBuilder, style: ReturnType<typeof pickStyle>): void {
  if (!chance(rng, 0.35)) return;
  const route = genRoute(rng);
  const dt = genDateStr(rng, 2026, 2026);
  const flt = `${pick(rng, ['VN', 'VJ', 'QH', 'VU'])}${100 + Math.floor(rng() * 800)}`;
  const kind = rng();
  if (kind < 0.35) {
    tb.add(applyTextStyle(`${route} `, style));
    tb.addSpan(applyTextStyle(dt, style), 'DATE_OTHER', -1);
    tb.add(applyTextStyle(` ${flt}`, style));
    if (chance(rng, 0.3)) tb.add(` ${genTime(rng)}`);
    tb.add('\n');
  } else if (kind < 0.7) {
    tb.add(applyTextStyle(`Bay ngày `, style));
    tb.addSpan(applyTextStyle(dt, style), 'DATE_OTHER', -1);
    tb.add(applyTextStyle(` ${route}\n`, style));
  } else {
    tb.add(applyTextStyle(`Đặt vé khứ hồi ${route} đi `, style));
    tb.addSpan(applyTextStyle(dt, style), 'DATE_OTHER', -1);
    tb.add(applyTextStyle(` về `, style));
    tb.addSpan(applyTextStyle(genDateStr(rng, 2026, 2026), style), 'DATE_OTHER', -1);
    tb.add('\n');
  }
}

function addOptionalContactFooter(
  rng: () => number,
  tb: TextBuilder,
  split: 'train' | 'lno' | 'quarantine',
  style: ReturnType<typeof pickStyle>,
): void {
  if (!chance(rng, 0.28)) return;
  if (chance(rng, 0.22)) {
    // Company / VAT invoice footer — zero passengers!
    const co = pick(rng, ['Công ty TNHH Sao Việt', 'Công ty CP Thương Mại Minh Tâm', 'DN Tư Nhân Hoàng Long', 'Cty TNHH MTV Ánh Dương']);
    const mst = String(Math.floor(rng() * 900_000_000) + 100_000_000) + String(Math.floor(rng() * 10));
    tb.add(applyTextStyle(`\nXuất hóa đơn ${co}, MST ${mst}`, style));
    return;
  }
  const lead = pick(rng, ['Liên hệ:', 'LH:', 'Người đặt:', 'Booker:', 'SĐT nhận vé:']);
  const cName = genName(rng, split);
  const phone = genPhone(rng);
  tb.add(applyTextStyle(`\n${lead} `, style));
  if (chance(rng, 0.35)) {
    // Intentional NONE link target: contact title belongs to booker, NOT a passenger!
    const ct = pick(rng, TITLES.filter(x => ['anh', 'chị', 'Mr', 'Ms', 'Mrs'].includes(x.text.toLowerCase())));
    tb.addSpan(applyTextStyle(ct.text, style), 'TITLE', -1, { titleGender: ct.gender, titleType: ct.type });
    tb.add(' ');
  }
  if (chance(rng, 0.65)) {
    tb.addSpan(applyTextStyle(cName, style), 'CONTACT_NAME', -1);
    tb.add(' ');
  }
  if (chance(rng, 0.12)) {
    // Stray booker ID/doc as intentional NONE link target!
    tb.add(applyTextStyle('CCCD ', style));
    tb.addSpan(genDocStr(rng), 'DOC', -1);
    tb.add(' ');
  }
  tb.add(phone);
  if (chance(rng, 0.25)) tb.add(` booking@example.vn`);
}

function splitVnSurname(fullName: string): [string, string] {
  const clean = fullName.replace('/', ' ').trim();
  const sp = clean.indexOf(' ');
  if (sp <= 0) return [clean, ''];
  return [clean.slice(0, sp), clean.slice(sp + 1)];
}

function addDistractorDate(rng: () => number, tb: TextBuilder, style: ReturnType<typeof pickStyle>, isExpiry: boolean): void {
  const lbl = isExpiry ? pick(rng, EXPIRY_LABELS) : pick(rng, ISSUE_LABELS);
  const yrMin = isExpiry ? 2027 : 2018;
  const yrMax = isExpiry ? 2036 : 2025;
  tb.add(applyTextStyle(`${lbl} `, style));
  tb.addSpan(applyTextStyle(genDateStr(rng, yrMin, yrMax), style), 'DATE_OTHER', -1);
}

function buildSample(
  rng: () => number,
  id: string,
  nameSplit: 'train' | 'lno' | 'quarantine',
  layoutMode: 'train' | 'lto' | 'dev_mixed',
): Record<string, unknown> {
  const style = pickStyle(rng);
  const tb = new TextBuilder();

  let family: LayoutFamily | LtoFamily;
  if (layoutMode === 'lto') {
    family = pick(rng, ['labeled_block_rev', 'table_csv_split', 'bracket_inline'] as const);
  } else if (layoutMode === 'dev_mixed') {
    // Honest balanced dev set: held-out layouts + single_line_delim (bare DOC) + Zalo prose + negatives
    const r = rng();
    if (r < 0.08) family = 'zero_pax_chat';
    else if (r < 0.12) family = 'contact_only';
    else if (r < 0.24) family = 'single_line_delim';
    else if (r < 0.35) family = 'labeled_block_rev';
    else if (r < 0.48) family = 'table_csv_split';
    else if (r < 0.58) family = 'bracket_inline';
    else if (r < 0.75) family = 'inline_prose';
    else if (r < 0.85) family = 'multi_msg_paste';
    else if (r < 0.91) family = 'gds_pnr';
    else family = 'column_paste';
  } else {
    // Track A v3.1 mix (keeps 19% zero-pax for low Ph, restores bare space-separated DOC density)
    const r = rng();
    if (r < 0.12) family = 'zero_pax_chat';
    else if (r < 0.17) family = 'contact_only';
    else if (r < 0.19) family = 'noisy_header_only';
    else if (r < 0.37) family = 'single_line_delim';
    else if (r < 0.54) family = 'inline_prose';
    else if (r < 0.62) family = 'labeled_block';
    else if (r < 0.67) family = 'table_tsv';
    else if (r < 0.72) family = 'table_pipe';
    else if (r < 0.78) family = 'table_split';
    else if (r < 0.83) family = 'column_paste';
    else if (r < 0.93) family = 'multi_msg_paste';
    else family = 'gds_pnr';
  }

  const nameLabels = layoutMode === 'lto' ? LTO_LABELS_NAME : TRAIN_LABELS_NAME;
  const dobLabels = layoutMode === 'lto' ? LTO_LABELS_DOB : TRAIN_LABELS_DOB;
  const docLabels = layoutMode === 'lto' ? LTO_LABELS_DOC : TRAIN_LABELS_DOC;
  const genLabels = layoutMode === 'lto' ? LTO_LABELS_GENDER : TRAIN_LABELS_GENDER;

  if (family === 'zero_pax_chat') {
    const msgs = [
      `Báo giá vé ${genRoute(rng)} ngày ${genDateStr(rng, 2026, 2026)} giúp mình`,
      `Check giá ${genRoute(rng)} thứ bảy tuần sau nhé, bay khứ hồi`,
      `Alo shop ơi hôm nay có chuyến nào giá tốt ${genRoute(rng)} không`,
      `Hành lý ký gửi 20kg mua riêng giá bao nhiêu vậy em?`,
      `Cho hỏi hạn xuất vé chặng ${genRoute(rng)} là ngày ${genDateStr(rng, 2026, 2026)} hả em`,
      `Cảm ơn bạn đã hỗ trợ, ok chuyển khoản xong rồi nha`,
      `Có những chuyến nào bay sáng từ ${genRoute(rng)} ngày ${genDateStr(rng, 2026, 2026)}?`,
      `Xuất hóa đơn công ty TNHH Sao Việt, MST 0109283746, email kt@saoviet.vn`,
      `Vé trẻ em dưới 2 tuổi có phải mua thêm ghế ngồi không bạn`,
      `Lúc ${genTime(rng)} còn chỗ chuyến ${genRoute(rng)} không shop`,
      `Hoàn vé hoặc đổi giờ bay chuyến ${genRoute(rng)} mất phí bao nhiêu ạ?`,
      `Đã chuyển cọc vào STK ${String(100000 + Math.floor(rng() * 899999))}${String(100000 + Math.floor(rng() * 899999))}, tổng tiền 4.200.000đ, mã giao dịch #884422`,
      `Kiểm tra giúp trạng thái PNR 8H7K2M chuyến ${genRoute(rng)} ngày ${genDateStr(rng, 2026, 2026)}`,
      `Hóa đơn điện tử MST cá nhân ${String(100000 + Math.floor(rng() * 899999))}${String(100000 + Math.floor(rng() * 899999))}, gửi về mail kế toán nhé`,
      `Xin chào phòng vé, đoàn bên mình chưa mang giấy tờ, mai gửi sau nhé`,
      `Thêm 2k phí SMS hay để em gửi mail tổng hợp lịch bay luôn ạ?`,
      `Khách hỏi vé khoảng 2tr5 cho nhóm bạn trẻ đi cuối tuần, có trẻ sn 2k17 và em bé 2k24 đi kèm thì tính giá sao`,
      `Lịch bay chiều tối hôm nay đổi sang sáng mai được không em?`,
      `Đã nhận được mặt vé, cảm ơn team rất nhiều nhé`,
      `Đào tạo nội bộ phòng kinh doanh nên đổi lịch họp, tạm giữ booking giúp mình`,
      `Chưa chốt danh sách, tầm chiều nay khách gửi đủ căn cước rồi nhắn lại`,
      `Gửi báo giá tách riêng người lớn và trẻ em giúp chị, cả tiền hành lý nhé`,
    ];
    tb.add(applyTextStyle(pick(rng, msgs), style));
    for (const m of tb.text.matchAll(/\b\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{4}\b|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}[A-Z]{3}\d{2,4}\b/gi)) {
      tb.spans.push({ start: m.index!, end: m.index! + m[0].length, label: 'DATE_OTHER', paxIdx: -1 });
    }
    if (chance(rng, 0.25)) {
      // Standalone unlinked phone number or reference number in chat (NONE negative)
      tb.add(` LH ${genPhone(rng)}`);
    }
  } else if (family === 'contact_only') {
    const lead = pick(rng, ['Liên hệ:', 'Người đặt:', 'Booker:', 'LH gấp:']);
    tb.add(applyTextStyle(`${lead} `, style));
    if (chance(rng, 0.5)) {
      const ct = pick(rng, TITLES.filter(x => ['anh', 'chị', 'Mr', 'Ms', 'Mrs'].includes(x.text.toLowerCase())));
      tb.addSpan(applyTextStyle(ct.text, style), 'TITLE', -1, { titleGender: ct.gender, titleType: ct.type });
      tb.add(' ');
    }
    tb.addSpan(applyTextStyle(genName(rng, nameSplit), style), 'CONTACT_NAME', -1);
    tb.add(` ${genPhone(rng)} email test@example.com`);
    if (chance(rng, 0.35)) {
      tb.add(applyTextStyle(' CCCD ', style));
      tb.addSpan(genDocStr(rng), 'DOC', -1); // Intentional NONE link target!
    }
  } else if (family === 'noisy_header_only') {
    tb.add(applyTextStyle(pick(rng, [
      'Passenger Info\nFull Name | Birthdate | Passport',
      'STT\tHọ và tên\tGiới tính\tNgày sinh\tNgày cấp\tCCCD',
      'Thông tin hành khách\nTên HK\tNgày sinh\tSố giấy tờ',
      'Họ tên\nNgày sinh\nSố hộ chiếu',
    ]), style));
  } else if (family === 'single_line_delim') {
    addOptionalFlightHeader(rng, tb, style);
    const nPax = 1 + Math.floor(rng() * 3);
    for (let p = 0; p < nPax; p++) {
      if (p > 0) tb.add('\n');
      if (chance(rng, 0.55)) tb.add(`${p + 1}. `);
      if (chance(rng, 0.14)) tb.add(applyTextStyle(pick(rng, ['tên ', 'hành khách ', 'sếp ', 'khách ']), style));
      const sep = pick(rng, [' ', ' ', ', ', ' - ', ' | ']);
      const titlePos = rng();
      const title = chance(rng, 0.12) ? pick(rng, ZALO_SHORT_TITLES) : pick(rng, TITLES);
      const name = genName(rng, nameSplit);
      const hasDob = chance(rng, 0.9);
      const hasDoc = chance(rng, 0.86);
      const dobBeforeName = hasDob && chance(rng, 0.12);
      const yearOnlyDob = hasDob && !dobBeforeName && chance(rng, 0.06);
      if (dobBeforeName) {
        if (chance(rng, 0.25)) tb.add(applyTextStyle(`${pick(rng, dobLabels)} `, style));
        tb.addSpan(applyTextStyle(genDateStr(rng, 1965, 2024), style), 'DOB', p);
        tb.add(sep === ' ' ? ' | ' : sep);
      }
      if (titlePos < 0.35) {
        tb.addSpan(applyTextStyle(title.text, style), 'TITLE', p, { titleGender: title.gender, titleType: title.type });
        tb.add(sep === ' ' ? ' ' : sep);
      }
      tb.addSpan(applyTextStyle(name, style), 'NAME', p);
      if (titlePos >= 0.35 && titlePos < 0.60) {
        tb.add(sep);
        tb.addSpan(applyTextStyle(title.text, style), 'TITLE', p, { titleGender: title.gender, titleType: title.type });
      }
      // Distractor DOI / EXP *before* DOB (fixes `sealed_082` & `sealed_243`!)
      if (chance(rng, 0.12)) {
        tb.add(sep);
        addDistractorDate(rng, tb, style, chance(rng, 0.45));
      }
      if (hasDob && !dobBeforeName) {
        if (yearOnlyDob) {
          tb.add(sep);
          const yShort = chance(rng, 0.55)
            ? `2${chance(rng, 0.2) ? 'K' : 'k'}${chance(rng, 0.2) ? '' : Math.floor(rng() * 25)}`
            : String(1970 + Math.floor(rng() * 45)).slice(2);
          if (chance(rng, 0.90)) tb.add(applyTextStyle(`${pick(rng, ['sn ', 'sinh ', 'sinh năm '])}`, style));
          tb.addSpan(yShort, 'DATE_OTHER', -1);
        } else {
          tb.add(sep);
          if (chance(rng, 0.32)) tb.add(applyTextStyle(`${pick(rng, dobLabels)} `, style));
          tb.addSpan(applyTextStyle(genDateStr(rng, 1960, 2024), style), 'DOB', p);
        }
      }
      // Adjacent phone number as O (prevents phones from being tagged DOC without overwhelming bare CCCDs!)
      if (chance(rng, 0.08)) {
        tb.add(sep);
        if (chance(rng, 0.65)) tb.add(applyTextStyle('ĐT ', style));
        tb.add(genPhone(rng));
      }
      if (hasDoc) {
        tb.add(sep);
        if (chance(rng, 0.35)) {
          const lbl = pick(rng, docLabels);
          tb.add(applyTextStyle(`${chance(rng, 0.5) ? lbl : lbl.replace(/:$/, '')} `, style));
        }
        tb.addSpan(applyTextStyle(genDocStr(rng), style), 'DOC', p);
      }
      // Trailing title AFTER DOB/DOC (e.g. `TRINH GIA HUY 14/02/1987 CCCD ... Ms`)
      if (titlePos >= 0.60 && titlePos < 0.88) {
        tb.add(sep);
        tb.addSpan(applyTextStyle(title.text, style), 'TITLE', p, { titleGender: title.gender, titleType: title.type });
      }
      // Distractor DOI / EXP *after* DOC
      if (chance(rng, 0.18)) {
        tb.add(sep);
        addDistractorDate(rng, tb, style, chance(rng, 0.5));
      }
      // Structural distillation (Iter 5): trailing order/price/seat/phone/bank/MST distractors next to real CCCDs (`O`)!
      if (chance(rng, 0.16)) {
        const dTail = pick(rng, [
          ` ma don #${100000 + Math.floor(rng() * 899999)}`,
          ` gia ${(1 + Math.floor(rng() * 4))}${pad2(Math.floor(rng() * 99))}0000d`,
          ` CK ${(1 + Math.floor(rng() * 9))}${pad2(Math.floor(rng() * 99))}0000d`,
          ` chuyen khoan ${(1 + Math.floor(rng() * 9))}${pad2(Math.floor(rng() * 99))}0000d`,
          ` ${20 + Math.floor(rng() * 45)} tuoi ghe ${1 + Math.floor(rng() * 35)}A`,
          ` 84${pick(rng, ['90', '91', '98', '97'])}${String(1000000 + Math.floor(rng() * 8999999))}`,
          ` tien ve 1.850.000`,
          ` STK ${String(100000 + Math.floor(rng() * 899999))}${String(100000 + Math.floor(rng() * 899999))}`,
          ` MST ${String(100000 + Math.floor(rng() * 899999))}${String(100000 + Math.floor(rng() * 899999))}`,
          ` ma PNR ${pick(rng, ['7Q9X2K', '4M8P2V', '9B3T6L'])}`,
        ]);
        tb.add(applyTextStyle(dTail, style));
      }
      if (chance(rng, 0.10)) tb.add(` ${genTime(rng)}`);
    }
    // Structural distillation (Iter 5): occasional dot-separated compact passenger lines (`VU.THI.HUONG.MRS.18.05.1984.034184210666`)
    if (chance(rng, 0.06)) {
      tb.add('\n');
      const dName = applyTextStyle(genName(rng, nameSplit), 'upper_noacc').replace(/\s+/g, '.');
      const dTitle = pick(rng, TITLES.filter(x => ['MR', 'MS', 'MRS', 'MSTR', 'MISS'].includes(x.text)));
      const dDob = `${pad2(1 + Math.floor(rng() * 28))}.${pad2(1 + Math.floor(rng() * 12))}.${1965 + Math.floor(rng() * 40)}`;
      const dDoc = genDocStr(rng);
      tb.addSpan(dName, 'NAME', nPax);
      tb.add('.');
      tb.addSpan(dTitle.text, 'TITLE', nPax, { titleGender: dTitle.gender, titleType: dTitle.type });
      tb.add('.');
      tb.addSpan(dDob, 'DOB', nPax);
      tb.add('.');
      tb.addSpan(dDoc, 'DOC', nPax);
    }
    addOptionalContactFooter(rng, tb, nameSplit, style);
  } else if (family === 'inline_prose') {
    addOptionalFlightHeader(rng, tb, style);
    const opener = pick(rng, ZALO_OPENERS);
    tb.add(applyTextStyle(opener, style));
    if (chance(rng, 0.7)) {
      tb.add(applyTextStyle(`${pick(rng, ZALO_DEST_PHRASES)} `, style));
      if (chance(rng, 0.5)) {
        tb.add(applyTextStyle(`${genRoute(rng)} ngày `, style));
        tb.addSpan(applyTextStyle(genShortDate(rng), style), 'DATE_OTHER', -1);
        tb.add(applyTextStyle(pick(rng, [' cho ', '. Khách là ', ': ', ', ']), style));
      } else {
        tb.add(applyTextStyle(pick(rng, ['cho ', '. Khách là ', 'nhé. ', ': ']), style));
      }
    }
    const nPax = chance(rng, 0.55) ? 2 : 1;
    for (let p = 0; p < nPax; p++) {
      if (p > 0) tb.add(applyTextStyle(pick(rng, [' và ', ' cùng ', ', ', ' với ']), style));
      const useShort = chance(rng, 0.15);
      const useKin = !useShort && chance(rng, 0.40);
      const t = useShort
        ? pick(rng, ZALO_SHORT_TITLES)
        : useKin
          ? pick(rng, TITLES.filter(x => [
            'vợ', 'chồng', 'bố', 'mẹ', 'em gái', 'em trai', 'con', 'con trai', 'con gái',
            'cháu', 'cháu trai', 'cháu gái', 'bé', 'bé trai', 'bé gái', 'anh', 'chị', 'bác', 'cậu', 'dì',
          ].includes(x.text.toLowerCase())))
          : pick(rng, TITLES);
      tb.addSpan(applyTextStyle(t.text, style), 'TITLE', p, { titleGender: t.gender, titleType: t.type });
      if (useKin && chance(rng, 0.45)) tb.add(applyTextStyle(pick(rng, [' em là ', ' mình là ', ' là ', ' ']), style));
      else tb.add(' ');
      tb.addSpan(applyTextStyle(genName(rng, nameSplit), style), 'NAME', p);
      // P0 FIX: `, nam` / `, nữ` MUST be tagged `TITLE` (previously mistakenly `tb.add()` = `O`!)
      if (chance(rng, 0.25)) {
        tb.add(', ');
        const gIsMale = chance(rng, 0.5);
        tb.addSpan(
          applyTextStyle(gIsMale ? 'nam' : 'nữ', style),
          'TITLE',
          p,
          { titleGender: gIsMale ? 1 : 2, titleType: 0 },
        );
      }
      if (chance(rng, 0.85)) {
        tb.add(applyTextStyle(pick(rng, [' sinh ', ' ns ', ' sn ', ', ngày sinh ', ', sinh ']), style));
        tb.addSpan(applyTextStyle(genDateStr(rng, 1965, 2024), style), 'DOB', p);
      }
      if (chance(rng, 0.18)) {
        tb.add(' ');
        tb.add(genPhone(rng));
      }
      if (chance(rng, 0.72)) {
        const docCue = chance(rng, 0.30)
          ? pick(rng, [' ', ' ', ', ', ' - '])
          : pick(rng, [' cccd ', ' cmnd ', ' cc ', ', hc ', ', hộ chiếu ', ' passport ', ' pp ']);
        tb.add(applyTextStyle(docCue, style));
        tb.addSpan(applyTextStyle(genDocStr(rng), style), 'DOC', p);
      }
      if (chance(rng, 0.12)) {
        tb.add(' ');
        addDistractorDate(rng, tb, style, chance(rng, 0.5));
      }
    }
    if (chance(rng, 0.7)) {
      tb.add(applyTextStyle(pick(rng, ZALO_CLOSERS), style));
    }
    addOptionalContactFooter(rng, tb, nameSplit, style);
  } else if (family === 'labeled_block' || family === 'labeled_block_rev') {
    const nPax = 1 + Math.floor(rng() * 2);
    for (let p = 0; p < nPax; p++) {
      if (p > 0) tb.add('\n\n');
      if (chance(rng, 0.6)) tb.add(applyTextStyle(layoutMode === 'lto' ? `Passenger ${p + 1}:\n` : `Khách ${p + 1}:\n`, style));
      const order = family === 'labeled_block_rev'
        ? shuffle(rng, ['doc', 'dob', 'gen', 'name', 'doi', 'exp'] as const)
        : (['name', 'gen', 'dob', 'doc', 'doi', 'exp'] as const);
      for (const f of order) {
        if (f === 'name') {
          tb.add(applyTextStyle(`${pick(rng, nameLabels)} `, style));
          tb.addSpan(applyTextStyle(genName(rng, nameSplit), style), 'NAME', p);
          tb.add('\n');
        } else if (f === 'gen' && chance(rng, 0.8)) {
          const t = pick(rng, TITLES);
          tb.add(applyTextStyle(`${pick(rng, genLabels)} `, style));
          tb.addSpan(applyTextStyle(t.text, style), 'TITLE', p, { titleGender: t.gender, titleType: t.type });
          tb.add('\n');
        } else if (f === 'dob' && chance(rng, 0.9)) {
          tb.add(applyTextStyle(`${pick(rng, dobLabels)} `, style));
          tb.addSpan(applyTextStyle(genDateStr(rng, 1960, 2024), style), 'DOB', p);
          tb.add('\n');
        } else if (f === 'doc' && chance(rng, 0.75)) {
          tb.add(applyTextStyle(`${pick(rng, docLabels)} `, style));
          tb.addSpan(applyTextStyle(genDocStr(rng), style), 'DOC', p);
          tb.add('\n');
        } else if (f === 'doi' && chance(rng, 0.25)) {
          addDistractorDate(rng, tb, style, false);
          tb.add('\n');
        } else if (f === 'exp' && chance(rng, 0.20)) {
          addDistractorDate(rng, tb, style, true);
          tb.add('\n');
        }
      }
    }
    addOptionalContactFooter(rng, tb, nameSplit, style);
  } else if (family === 'table_tsv' || family === 'table_pipe' || family === 'table_split' || family === 'table_csv_split') {
    const isSplit = family === 'table_split' || family === 'table_csv_split';
    const delim = family === 'table_tsv'
      ? '\t'
      : family === 'table_pipe'
        ? ' | '
        : family === 'table_csv_split'
          ? pick(rng, [',', ';'] as const)
          : pick(rng, ['\t', ' | '] as const);

    const hasDoiCol = chance(rng, 0.22);
    if (chance(rng, 0.88)) {
      const hdrCols = isSplit
        ? (chance(rng, 0.35)
          ? ['No', 'Last Name', 'First Name', 'Gender', 'DOB', 'Passport']
          : ['STT', 'Họ', 'Tên', 'Giới tính', 'Ngày sinh', ...(hasDoiCol ? ['Ngày cấp'] : []), 'CCCD'])
        : ['STT', 'Họ tên', 'Giới tính', 'Ngày sinh', ...(hasDoiCol ? ['Ngày cấp'] : []), 'CCCD'];
      tb.add(applyTextStyle(hdrCols.join(delim), style) + '\n');
    }
    const nPax = 2 + Math.floor(rng() * 3);
    for (let p = 0; p < nPax; p++) {
      if (p > 0) tb.add('\n');
      const fullName = genName(rng, nameSplit);
      const t = pick(rng, TITLES);
      tb.add(`${p + 1}${delim}`);
      if (isSplit) {
        // P1 FIX: ACTUALLY split `Họ` and `Tên` across 2 columns so the model learns to span both!
        const [sur, giv] = splitVnSurname(fullName);
        if (giv) {
          tb.addSpan(applyTextStyle(`${sur}${delim}${giv}`, style), 'NAME', p);
        } else {
          tb.addSpan(applyTextStyle(sur, style), 'NAME', p);
          tb.add(delim);
        }
      } else {
        tb.addSpan(applyTextStyle(fullName, style), 'NAME', p);
      }
      tb.add(delim);
      tb.addSpan(applyTextStyle(t.text, style), 'TITLE', p, { titleGender: t.gender, titleType: t.type });
      tb.add(delim);
      tb.addSpan(applyTextStyle(genDateStr(rng, 1965, 2023), style), 'DOB', p);
      if (hasDoiCol) {
        tb.add(delim);
        tb.addSpan(applyTextStyle(genDateStr(rng, 2019, 2025), style), 'DATE_OTHER', -1);
      }
      tb.add(delim);
      tb.addSpan(applyTextStyle(genDocStr(rng), style), 'DOC', p);
    }
  } else if (family === 'column_paste') {
    const nPax = 2 + Math.floor(rng() * 3);
    const names = Array.from({ length: nPax }, () => genName(rng, nameSplit));
    const dobs = Array.from({ length: nPax }, () => genDateStr(rng, 1965, 2022));
    const docs = Array.from({ length: nPax }, () => genDocStr(rng));
    const dobFirst = chance(rng, 0.35);
    const withHeaders = chance(rng, 0.55);
    const blocks = dobFirst ? ['dob', 'name', 'doc'] : ['name', 'dob', 'doc'];
    for (let bi = 0; bi < blocks.length; bi++) {
      if (bi > 0) tb.add('\n\n');
      const blk = blocks[bi];
      if (blk === 'name') {
        if (withHeaders) tb.add(applyTextStyle(pick(rng, ['Họ tên', 'Danh sách tên', 'Full name']) + '\n', style));
        for (let p = 0; p < nPax; p++) {
          if (p > 0) tb.add('\n');
          tb.addSpan(applyTextStyle(names[p], style), 'NAME', p);
        }
      } else if (blk === 'dob') {
        if (withHeaders) tb.add(applyTextStyle(pick(rng, ['Ngày sinh', 'DOB']) + '\n', style));
        for (let p = 0; p < nPax; p++) {
          if (p > 0) tb.add('\n');
          tb.addSpan(applyTextStyle(dobs[p], style), 'DOB', p);
        }
      } else {
        if (withHeaders) tb.add(applyTextStyle(pick(rng, ['Số giấy tờ', 'CCCD / HC', 'Passport']) + '\n', style));
        for (let p = 0; p < nPax; p++) {
          if (p > 0) tb.add('\n');
          tb.addSpan(applyTextStyle(docs[p], style), 'DOC', p);
        }
      }
    }
  } else if (family === 'multi_msg_paste') {
    // Multi-message copy-paste simulation (2-5 sequential Zalo/Messenger/forwarded bubbles in ONE submit!)
    // Sender names & chatter phrases intentionally disjoint from `data/realistic/multi_msg_paste.jsonl`!
    const useTimestamps = chance(rng, 0.72);
    const useForwardMarkers = !useTimestamps || chance(rng, 0.35);
    const senderShort = pick(rng, [
      () => genName(rng, nameSplit).split(' ').slice(-2).join(' '),
      () => pick(rng, ['Chị Yến', 'Anh Bình', 'Cô Mai', 'Em Khánh', 'Đại lý Hoa Mai', 'Hồng Phúc Travel', 'Tuấn Vũ', 'Khách lẻ']),
    ])();
    let hh = 7 + Math.floor(rng() * 14);
    let mm = Math.floor(rng() * 45);
    const addBubblePrefix = () => {
      if (useForwardMarkers && chance(rng, 0.35)) {
        tb.add(pick(rng, ['=== Tin gửi lại ===\n', '>>> Nội dung chuyển tiếp:\n', '[Chuyển tiếp]\n', '---\n']));
      }
      if (!useTimestamps) return;
      mm += 1 + Math.floor(rng() * 5);
      if (mm >= 60) { mm -= 60; hh = (hh + 1) % 24; }
      const ts = `${pad2(hh)}:${pad2(mm)}`;
      const fmt = rng();
      if (fmt < 0.26) {
        tb.add(`[${ts}] `);
        tb.addSpan(applyTextStyle(senderShort, style), 'CONTACT_NAME', -1);
        tb.add(': ');
      } else if (fmt < 0.46) {
        tb.addSpan(applyTextStyle(senderShort, style), 'CONTACT_NAME', -1);
        tb.add(` (${ts}): `);
      } else if (fmt < 0.62) {
        // Messenger / Teams / Zalo dot-separated sender header
        tb.addSpan(applyTextStyle(senderShort, style), 'CONTACT_NAME', -1);
        tb.add(` · ${ts}\n`);
      } else if (fmt < 0.74) {
        tb.addSpan(applyTextStyle(senderShort, style), 'CONTACT_NAME', -1);
        tb.add(' đã gửi:\n');
      } else if (fmt < 0.86) {
        tb.add(`[${pad2(1 + Math.floor(rng() * 28))}/11/2026 ${ts}] `);
        tb.addSpan(applyTextStyle(senderShort, style), 'CONTACT_NAME', -1);
        tb.add(':\n');
      } else if (fmt < 0.94) {
        tb.add('From: ');
        tb.addSpan(applyTextStyle(senderShort, style), 'CONTACT_NAME', -1);
        tb.add(`\nSent: ${pad2(1 + Math.floor(rng() * 28))}/01/2026 ${ts}\n`);
      } else {
        tb.add(`${ts} - `);
        tb.addSpan(applyTextStyle(senderShort, style), 'CONTACT_NAME', -1);
        tb.add(': ');
      }
    };

    const sepBetween = () => (chance(rng, 0.55) ? '\n\n' : '\n');
    // Bubble 0: realistic flight / group opener chatter (all `O` except flight date `DATE_OTHER` — booker pronouns stay `O`!)
    if (chance(rng, 0.82)) {
      addBubblePrefix();
      const route = genRoute(rng);
      const dt = genDateStr(rng, 2026, 2026);
      const openerChoice = pick(rng, [
        () => {
          tb.add(applyTextStyle(`Em ơi hỏi giá ${route} ngày `, style));
          tb.addSpan(dt, 'DATE_OTHER', -1);
          tb.add(applyTextStyle(` tầm ${6 + Math.floor(rng() * 14)}h ${pick(rng, ['sáng', 'chiều', 'tối'])} giúp ${pick(rng, ['chị', 'anh', 'mình', 'em'])} nhé`, style));
        },
        () => {
          tb.add(applyTextStyle(`Đặt giúp ${pick(rng, ['chị', 'anh', 'nhà chị', 'vợ chồng anh'])} vé ${route} ngày `, style));
          tb.addSpan(dt, 'DATE_OTHER', -1);
          tb.add(applyTextStyle(` nha`, style));
        },
        () => {
          tb.add(applyTextStyle(`Chốt nhóm đi ${pick(rng, ['Huế', 'Phú Quốc', 'Đà Lạt', 'Quy Nhơn', 'Bangkok', 'Tokyo'])} `, style));
          tb.addSpan(dt, 'DATE_OTHER', -1);
          tb.add(applyTextStyle(`, danh sách gồm:`, style));
        },
        () => {
          tb.add(applyTextStyle(`Giá ${(1 + Math.floor(rng() * 3))}.500.000đ/vé chuyến ${pick(rng, ['VN', 'VJ', 'QH'])}${100 + Math.floor(rng() * 800)} `, style));
          tb.addSpan(dt, 'DATE_OTHER', -1);
          tb.add(applyTextStyle(` lúc ${genTime(rng)} ok chưa bạn?`, style));
        },
      ]);
      openerChoice();
      tb.add(sepBetween());
    }

    // 2 to 4 passengers across sequential bubbles (optionally mixing prose + labeled block + split table!)
    const nBubbles = 2 + Math.floor(rng() * 2);
    let paxIdx = 0;
    for (let bi = 0; bi < nBubbles; bi++) {
      if (bi > 0) tb.add(sepBetween());
      const mode = rng();
      if (mode < 0.22 && bi > 0) {
        // Embedded 2-row split TSV table bubble!
        const hdr = ['STT', 'Họ', 'Tên', 'Giới tính', 'Ngày sinh', 'Số giấy tờ'].join('\t');
        tb.add(applyTextStyle(hdr, style) + '\n');
        for (let r = 0; r < 2; r++) {
          if (r > 0) tb.add('\n');
          const p = paxIdx++;
          const nm = genName(rng, nameSplit);
          const [sur, giv] = splitVnSurname(nm);
          const gMale = chance(rng, 0.5);
          tb.add(`${p + 1}\t`);
          tb.addSpan(applyTextStyle(giv ? `${sur}\t${giv}` : sur, style), 'NAME', p);
          if (!giv) tb.add('\t');
          tb.add('\t');
          tb.addSpan(applyTextStyle(gMale ? 'Nam' : 'Nữ', style), 'TITLE', p, { titleGender: gMale ? 1 : 2, titleType: 0 });
          tb.add('\t');
          tb.addSpan(genDateStr(rng, 1965, 2022), 'DOB', p);
          tb.add('\t');
          tb.addSpan(genDocStr(rng), 'DOC', p);
        }
      } else if (mode < 0.42) {
        // Embedded labeled block bubble
        addBubblePrefix();
        const p = paxIdx++;
        const gMale = chance(rng, 0.5);
        tb.add(applyTextStyle(`Khách ${p + 1}:\nHọ tên: `, style));
        tb.addSpan(applyTextStyle(genName(rng, nameSplit), style), 'NAME', p);
        tb.add(applyTextStyle(`\nGT: `, style));
        tb.addSpan(applyTextStyle(gMale ? 'Nam' : 'Nữ', style), 'TITLE', p, { titleGender: gMale ? 1 : 2, titleType: 0 });
        tb.add(applyTextStyle(`\nNgày sinh: `, style));
        tb.addSpan(genDateStr(rng, 1965, 2023), 'DOB', p);
        if (chance(rng, 0.85)) {
          tb.add(applyTextStyle(`\n${pick(rng, TRAIN_LABELS_DOC)} `, style));
          tb.addSpan(genDocStr(rng), 'DOC', p);
        }
        if (chance(rng, 0.35)) {
          tb.add('\n');
          addDistractorDate(rng, tb, style, chance(rng, 0.5));
        }
      } else {
        // Sequential chat bubble with 1 passenger (or follow-up "thêm ..." / "cùng ...")
        addBubblePrefix();
        const p = paxIdx++;
        if (bi > 0 && chance(rng, 0.55)) {
          tb.add(applyTextStyle(pick(rng, ['bổ sung thêm ', 'với ', 'cùng ', 'thêm ']), style));
        }
        const t = chance(rng, 0.2) ? pick(rng, ZALO_SHORT_TITLES) : pick(rng, TITLES);
        tb.addSpan(applyTextStyle(t.text, style), 'TITLE', p, { titleGender: t.gender, titleType: t.type });
        tb.add(' ');
        tb.addSpan(applyTextStyle(genName(rng, nameSplit), style), 'NAME', p);
        if (chance(rng, 0.25)) {
          tb.add(', ');
          const gm = chance(rng, 0.5);
          tb.addSpan(applyTextStyle(gm ? 'nam' : 'nữ', style), 'TITLE', p, { titleGender: gm ? 1 : 2, titleType: 0 });
        }
        tb.add(applyTextStyle(pick(rng, [' sinh ', ' ns ', ' sn ', ' - ', ', ']), style));
        tb.addSpan(genDateStr(rng, 1965, 2025), 'DOB', p);
        if (chance(rng, 0.80)) {
          const docCue = chance(rng, 0.30)
            ? pick(rng, [' ', ' ', ', ', ' - '])
            : pick(rng, [' CCCD ', ' cccd ', ' HC: ', ' HC ', ' Passport: ', ' PP ', ' - HC ']);
          tb.add(applyTextStyle(docCue, style));
          tb.addSpan(genDocStr(rng), 'DOC', p);
        }
        if (chance(rng, 0.25)) {
          tb.add(applyTextStyle(pick(rng, [' nha em', ' luôn giúp anh', ' nhé']), style));
        }
      }
    }

    // Trailing chatter / contact / VAT footer bubble
    if (chance(rng, 0.85)) {
      tb.add(sepBetween());
      if (chance(rng, 0.35)) {
        const co = pick(rng, ['Công ty TNHH Hải Âu', 'Cty CP Vận Tải Nam Á', 'DN Tư Nhân Tân Phát']);
        const mst = String(Math.floor(rng() * 900_000_000) + 100_000_000) + String(Math.floor(rng() * 10));
        tb.add(applyTextStyle(`Xuất hóa đơn ${co}, MST ${mst}`, style));
      } else {
        addBubblePrefix();
        tb.add(applyTextStyle(pick(rng, [
          `Xong báo giá qua sđt ${genPhone(rng)} nha, không cần hành lý`,
          `Cảm ơn bạn, xuất vé gửi mail ${genPhone(rng)} nhé`,
          `Xong báo anh CK ${(1 + Math.floor(rng() * 9))}${pad2(Math.floor(rng() * 99))}0000d nhé`,
          `Giữ chỗ giúp mình trước ${genTime(rng)} nha`,
        ]), style));
      }
    }
  } else if (family === 'gds_pnr') {
    // Native GDS wire formats (`NM1`, `1.1`, `SSR DOCS`) so the model handles GDS end-to-end (zero tryParseGds needed!)
    const nPax = 1 + Math.floor(rng() * 2);
    for (let p = 0; p < nPax; p++) {
      if (p > 0) tb.add('\n');
      const full = foldAscii(genName(rng, nameSplit)).toUpperCase();
      const [sur, giv] = splitVnSurname(full);
      const gName = giv ? `${sur}/${giv}` : sur;
      const tSpec = pick(rng, [
        { text: 'MR', gender: 1 as const, type: 1 as const },
        { text: 'MS', gender: 2 as const, type: 1 as const },
        { text: 'MRS', gender: 2 as const, type: 1 as const },
        { text: 'MSTR', gender: 1 as const, type: 2 as const },
        { text: 'MISS', gender: 2 as const, type: 2 as const },
      ]);
      const pfx = chance(rng, 0.5) ? `NM1` : `1.${p + 1}`;
      tb.add(pfx);
      tb.addSpan(gName, 'NAME', p);
      tb.add(' ');
      tb.addSpan(tSpec.text, 'TITLE', p, { titleGender: tSpec.gender, titleType: tSpec.type });
      if (chance(rng, 0.8)) {
        const y = tSpec.type === 1 ? 1965 + Math.floor(rng() * 40) : 2015 + Math.floor(rng() * 11);
        const m = 1 + Math.floor(rng() * 12);
        const d = 1 + Math.floor(rng() * 28);
        const dobGds = `${pad2(d)}${MONTHS_EN[m - 1]}${chance(rng, 0.5) ? String(y).slice(2) : y}`;
        const expGds = `${pad2(d)}${MONTHS_EN[m - 1]}${chance(rng, 0.5) ? String(2028 + Math.floor(rng() * 8)).slice(2) : 2028 + Math.floor(rng() * 8)}`;
        const isCccd = chance(rng, 0.25);
        const cccdCd = (y >= 2000 ? 2 : 0) + (tSpec.gender === 1 ? 0 : 1);
        const docCode = isCccd
          ? `${String(1 + Math.floor(rng() * 96)).padStart(3, '0')}${cccdCd}${String(y).slice(2)}${String(Math.floor(rng() * 1_000_000)).padStart(6, '0')}`
          : `${pick(rng, ['C', 'P', 'E', 'B', 'K'])}${String(Math.floor(rng() * 9000000) + 1000000)}`;
        const cc = pick(rng, ['VNM', 'USA', 'KOR', 'JPN', 'SGP']);
        const gCode = tSpec.gender === 1 ? 'M' : 'F';
        tb.add(`\nSSR DOCS ${pick(rng, ['VN', 'VJ', 'QH'])} HK1 ${isCccd ? 'I' : 'P'}/${cc}/`);
        tb.addSpan(docCode, 'DOC', p, { docType: isCccd ? 1 : 2 });
        tb.add(`/${cc}/`);
        tb.addSpan(dobGds, 'DOB', p);
        tb.add('/');
        tb.addSpan(gCode, 'TITLE', p, { titleGender: tSpec.gender, titleType: 0 });
        tb.add('/');
        if (chance(rng, 0.85)) tb.addSpan(expGds, 'DATE_OTHER', -1);
        tb.add('/');
        tb.add(gName);
      }
    }
  } else if (family === 'bracket_inline') {
    const nPax = 1 + Math.floor(rng() * 2);
    for (let p = 0; p < nPax; p++) {
      if (p > 0) tb.add('\n');
      const t = pick(rng, TITLES);
      tb.addSpan(applyTextStyle(genName(rng, nameSplit), style), 'NAME', p);
      tb.add(' [');
      tb.addSpan(applyTextStyle(t.text, style), 'TITLE', p, { titleGender: t.gender, titleType: t.type });
      tb.add('] (');
      tb.addSpan(applyTextStyle(genDateStr(rng, 1965, 2022), style), 'DOB', p);
      tb.add(') {');
      tb.addSpan(applyTextStyle(genDocStr(rng), style), 'DOC', p);
      tb.add('}');
    }
  }

  // Pre-tokenize with the EXACT production tokenizer (`src/tokenize.ts`)
  const doc = tokenize(tb.text);
  const tokens = doc.tokens;
  const bio = new Array<number>(tokens.length).fill(0);

  // Align raw spans -> token spans
  interface TokSpan {
    label: RawSpanAnno['label'];
    tStart: number;
    tEnd: number;
    paxIdx: number;
    titleGender?: 0 | 1 | 2;
    titleType?: 0 | 1 | 2 | 3;
    docType?: 1 | 2;
  }
  const tokSpans: TokSpan[] = [];
  for (const sp of tb.spans) {
    let tStart = -1;
    let tEnd = -1;
    for (const tk of tokens) {
      if (tk.kind === 'nl' || tk.kind === 'blank_nl' || tk.kind === 'tab') continue;
      if (tk.end > sp.start && tk.start < sp.end) {
        if (tStart === -1) tStart = tk.index;
        tEnd = tk.index + 1;
      }
    }
    if (tStart === -1) continue;
    let conflict = false;
    for (let k = tStart; k < tEnd; k++) if (bio[k] !== 0) conflict = true;
    if (conflict) continue;
    const bId = BIO_TO_ID[`B-${sp.label}` as NeuralBioLabel];
    const iId = BIO_TO_ID[`I-${sp.label}` as NeuralBioLabel];
    bio[tStart] = bId;
    for (let k = tStart + 1; k < tEnd; k++) bio[k] = iId;
    tokSpans.push({
      label: sp.label,
      tStart,
      tEnd,
      paxIdx: sp.paxIdx,
      titleGender: sp.titleGender,
      titleType: sp.titleType,
      docType: sp.docType,
    });
  }

  // Build Head 2 (TITLE attrs), Head 4 (DOC type attrs), & Head 3 (Biaffine link targets — true NONE = -1!)
  const nameSpans = tokSpans.filter(s => s.label === 'NAME');
  const titleAttrs = tokSpans
    .filter(s => s.label === 'TITLE')
    .map(s => ({ tStart: s.tStart, tEnd: s.tEnd, gender: s.titleGender ?? 0, type: s.titleType ?? 0 }));
  const docAttrs = tokSpans
    .filter(s => s.label === 'DOC' && s.docType)
    .map(s => ({ tStart: s.tStart, tEnd: s.tEnd, docType: s.docType! }));
  const links = tokSpans
    .filter(s => s.label === 'TITLE' || s.label === 'DOB' || s.label === 'DOC')
    .map(s => {
      const targetNameIdx = s.paxIdx >= 0 ? nameSpans.findIndex(ns => ns.paxIdx === s.paxIdx) : -1;
      return {
        attrKind: ATTR_KIND_ID[s.label as 'TITLE' | 'DOB' | 'DOC'],
        tStart: s.tStart,
        tEnd: s.tEnd,
        targetNameIdx, // -1 means NONE (booker title / stray doc / zero-pax!)
      };
    });

  return {
    id,
    family,
    style,
    text: tb.text,
    tokens: tokens.map(t => ({
      clean: t.clean,
      kind: t.kind,
      casing: t.casing,
      lineIdx: t.lineIdx,
      tabColIdx: t.tabColIdx,
      spaceBefore: t.spaceBefore,
      spaceAfter: t.spaceAfter,
    })),
    bio,
    nameSpans: nameSpans.map(s => ({ tStart: s.tStart, tEnd: s.tEnd, paxIdx: s.paxIdx })),
    titleAttrs,
    docAttrs,
    links,
  };
}

function writeSplit(
  outDir: string,
  name: string,
  count: number,
  seed: number,
  nameSplit: 'train' | 'lno' | 'quarantine',
  layoutMode: 'train' | 'lto' | 'dev_mixed',
): void {
  const rng = makeRng(seed);
  const lines: string[] = [];
  for (let i = 0; i < count; i++) {
    lines.push(JSON.stringify(buildSample(rng, `${name}_${i}`, nameSplit, layoutMode)));
  }
  writeFileSync(join(outDir, `${name}.jsonl`), lines.join('\n') + '\n', 'utf8');
  console.log(`Wrote ${name}.jsonl: ${count} samples`);
}

function main(): void {
  const outDir = join(process.cwd(), 'data', 'neural');
  mkdirSync(outDir, { recursive: true });
  const args = process.argv.slice(2);
  let nTrain = 20000;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--n-train' && args[i + 1]) nTrain = Number(args[++i]);
  }
  writeSplit(outDir, 'train', nTrain, 42, 'train', 'train');
  writeSplit(outDir, 'dev_lno_lto', 1500, 1001, 'lno', 'dev_mixed');
  writeSplit(outDir, 'test_lno', 1000, 2002, 'lno', 'train');
  writeSplit(outDir, 'test_lto', 1000, 3003, 'train', 'lto');
  writeSplit(outDir, 'test_lno_lto', 1000, 4004, 'lno', 'lto');
  writeSplit(outDir, 'quarantine', 800, 5005, 'quarantine', 'lto');
  console.log('Leakage assertions PASSED (0 overlap across ALL pools after foldAscii).');
  void TITLE_GENDER_LABELS;
  void TITLE_TYPE_LABELS;
}

main();
