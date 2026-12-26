/**
 * Creates a realistic, completely disjoint **multi-message copy-paste** benchmark:
 * `data/realistic/multi_msg_paste.jsonl` (120 composite inputs, ~360-440 passengers).
 *
 * Simulates how Vietnamese travel agents actually copy 3-6 consecutive Zalo / Messenger /
 * Viber bubbles and paste them into ONE Quick Input submit:
 *  - Zalo sender/timestamp headers (`[14:23] Chị Hoa:`, `Minh Tâm (09:15):`, `14:02 - Khách:`)
 *  - Multiple formats concatenated (`chat + labeled block + table + GDS + contact/VAT`)
 *  - Forwarded chains separated by `---` / blank lines / `Chuyển tiếp:`
 *  - Incremental multi-bubble additions (chatter + pax 1 + pax 2 + baggage/price follow-up)
 *  - Mixed Vietnamese + ethnic minority + foreign passengers in one paste
 *
 * ZERO phrases copied from `scripts/generate-v2.ts`! Used strictly as an evaluation benchmark.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { foldAscii } from '../src/normalize.ts';
import type { DatasetRecord, EvalPassengerGold, GenderCode, PassengerData, PaxTypeCode } from '../src/types.ts';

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
function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

const FLIGHT_DATE = '2026-08-20';
const TODAY = '2026-01-10';

interface SynthPax {
  rawName: string;
  fullName: string;
  surname: string;
  givenName: string;
  gender: GenderCode;
  dob: string; // YYYY-MM-DD
  dobDisplay: string;
  type: PaxTypeCode;
  docType?: 'CCCD' | 'PASSPORT';
  docCode?: string;
  docLabel?: string;
  titlePrefix?: string;
  titleWord?: string;
  isMstr?: boolean;
}

const VN_MALE_NAMES = [
  ['Trịnh', 'Quang', 'Huy'], ['Phùng', 'Đức', 'Mạnh'], ['Đoàn', 'Văn', 'Tài'],
  ['Tạ', 'Hữu', 'Nghĩa'], ['Lương', 'Hoàng', 'Anh'], ['Thái', 'Nhật', 'Minh'],
  ['Châu', 'Bình', 'An'], ['Quách', 'Gia', 'Bảo'], ['Kiều', 'Tuấn', 'Kiệt'],
  ['Nguyễn', 'Văn', 'Bảy'], ['Vũ', 'Văn', 'Sinh'], ['Hoàng', 'Đức', 'Toàn'],
  ['Lê', 'Ngọc', 'Tuấn'], ['Phạm', 'Quốc', 'Thịnh'], ['Trần', 'Minh', 'Khang'],
];
const VN_FEMALE_NAMES = [
  ['Đoàn', 'Thị', 'Hân'], ['Trịnh', 'Thị', 'Phương', 'Anh'], ['Tạ', 'Ngọc', 'Lan'],
  ['Lương', 'Thúy', 'Hiền'], ['Châu', 'Bảo', 'Ngọc'], ['Kiều', 'Thị', 'Kim', 'Liên'],
  ['Phùng', 'Minh', 'Thư'], ['Thái', 'Hồng', 'Nhung'], ['Nguyễn', 'Thị', 'Cáp'],
  ['Võ', 'Thị', 'Duyên'], ['Đặng', 'Khánh', 'Vy'], ['Bùi', 'Thanh', 'Thảo'],
  ['Hồ', 'Mỹ', 'Quyên'], ['Đỗ', 'Thu', 'Hằng'], ['Mai', 'Phương', 'Uyen'],
];
const ETHNIC_NAMES: Array<[string, GenderCode]> = [
  ['Mùa A Páo', 'M'], ["H'Hen Niê", 'F'], ["K'Bình", 'M'], ['Giàng A Sủ', 'M'],
  ["Rơ Chăm H'Yến", 'F'], ['Sùng Thị Pọm', 'F'], ['Vàng A Pao', 'M'],
];
const FOREIGN_NAMES: Array<[string, string, GenderCode]> = [
  ['SMITH', 'JOHN', 'M'], ['MILLER', 'EMMA', 'F'], ['TAKAHASHI', 'KENJI', 'M'],
  ['KIM', 'SEO-WOO', 'F'], ["O'SULLIVAN", 'JEAN-PIERRE', 'M'], ['AL-MANSOOR', 'KHALID', 'M'],
  ['ROSSI', 'ELENA', 'F'], ['AHMAD', 'NADIA', 'F'],
];

const SENDER_NAMES = ['Chị Trang', 'Anh Dũng', 'Minh Tâm', 'Shop Thu Hà', 'Hoàng Nam', 'Ngọc Linh', 'Khách VIP', 'Lan Hương'];

function makeDoc(rng: () => number, gender: GenderCode, y: number, forcePassport = false): {
  docType: 'CCCD' | 'PASSPORT';
  docCode: string;
  docLabel: string;
} {
  if (!forcePassport && chance(rng, 0.65)) {
    const prov = pick(rng, ['001', '027', '031', '036', '048', '056', '079', '092']);
    const cd = y >= 2000 ? (gender === 'M' ? 2 : 3) : (gender === 'M' ? 0 : 1);
    const yy = pad2(y % 100);
    const tail = String(100000 + Math.floor(rng() * 899999));
    return { docType: 'CCCD', docCode: `${prov}${cd}${yy}${tail}`, docLabel: pick(rng, ['CCCD', 'CCCD:', 'cccd']) };
  }
  const kind = rng();
  if (kind < 0.4) {
    const code = `P${String(1000000 + Math.floor(rng() * 8999999))}`;
    return { docType: 'PASSPORT', docCode: code, docLabel: pick(rng, ['HC:', 'Passport:', 'hộ chiếu']) };
  }
  if (kind < 0.75) {
    const pfx = pick(rng, ['C', 'B', 'E', 'K', 'N']);
    const code = `${pfx}${String(10000000 + Math.floor(rng() * 89999999))}`;
    return { docType: 'PASSPORT', docCode: code, docLabel: pick(rng, ['Passport', 'HC:', 'PP']) };
  }
  const code = `C${Math.floor(rng() * 9)}H${10 + Math.floor(rng() * 89)}K${Math.floor(rng() * 9)}L${Math.floor(rng() * 9)}`;
  return { docType: 'PASSPORT', docCode: code, docLabel: 'Passport:' };
}

function fmtDob(rng: () => number, y: number, m: number, d: number): string {
  const r = rng();
  if (r < 0.5) return `${pad2(d)}/${pad2(m)}/${y}`;
  if (r < 0.7) return `${d}/${m}/${y}`;
  if (r < 0.85) return `${pad2(d)}-${pad2(m)}-${y}`;
  return `${pad2(d)}.${pad2(m)}.${y}`;
}

function cleanAscii(s: string): string {
  // Same rule as every other benchmark set and `normalizeName`: apostrophes and hyphens become spaces.
  return foldAscii(s).toUpperCase().replace(/[^A-Z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

function makePax(rng: () => number, ageGroup: 'ADT' | 'CHD' | 'INF', kind: 'vn' | 'ethnic' | 'foreign' = 'vn', withDoc = true): SynthPax {
  const y = ageGroup === 'ADT' ? 1968 + Math.floor(rng() * 34)
    : ageGroup === 'CHD' ? 2016 + Math.floor(rng() * 7)
      : 2025;
  const m = 1 + Math.floor(rng() * 11);
  const d = 1 + Math.floor(rng() * 27);

  let rawName = '';
  let fullName = '';
  let surname = '';
  let givenName = '';
  let gender: GenderCode = chance(rng, 0.5) ? 'M' : 'F';

  if (kind === 'foreign') {
    const [sur, giv, g] = pick(rng, FOREIGN_NAMES);
    gender = g;
    rawName = chance(rng, 0.5) ? `${sur}/${giv}` : `${sur} ${giv}`;
    surname = cleanAscii(sur);
    givenName = cleanAscii(giv);
    fullName = `${surname} ${givenName}`;
  } else if (kind === 'ethnic') {
    const [nm, g] = pick(rng, ETHNIC_NAMES);
    gender = g;
    rawName = nm;
    fullName = cleanAscii(nm);
    const sp = fullName.indexOf(' ');
    surname = fullName.slice(0, sp);
    givenName = fullName.slice(sp + 1);
  } else {
    const parts = gender === 'M' ? pick(rng, VN_MALE_NAMES) : pick(rng, VN_FEMALE_NAMES);
    rawName = parts.join(' ');
    if (chance(rng, 0.22)) rawName = rawName.toLowerCase();
    else if (chance(rng, 0.35)) rawName = foldAscii(rawName);
    else if (chance(rng, 0.18)) rawName = rawName.toUpperCase();
    fullName = cleanAscii(parts.join(' '));
    const sp = fullName.indexOf(' ');
    surname = fullName.slice(0, sp);
    givenName = fullName.slice(sp + 1);
  }

  const doc = withDoc && ageGroup === 'ADT' ? makeDoc(rng, gender, y, kind === 'foreign') : undefined;
  const titlePrefix = ageGroup === 'ADT'
    ? (gender === 'M' ? pick(rng, ['Anh', 'Mr', 'anh']) : pick(rng, ['Chị', 'Ms', 'chị']))
    : (gender === 'M' ? pick(rng, ['Bé trai', 'Mstr']) : pick(rng, ['Bé gái', 'Miss']));

  return {
    rawName,
    fullName,
    surname,
    givenName,
    gender,
    dob: `${y}-${pad2(m)}-${pad2(d)}`,
    dobDisplay: fmtDob(rng, y, m, d),
    type: ageGroup,
    ...(doc ? doc : {}),
    titlePrefix,
    isMstr: titlePrefix === 'Mstr' || titlePrefix === 'Miss',
  };
}

function toGold(p: SynthPax, reviewFields: readonly (keyof PassengerData)[] = []): EvalPassengerGold {
  const g: EvalPassengerGold = {
    fullName: p.fullName,
    surname: p.surname,
    givenName: p.givenName,
    gender: p.gender,
    type: p.type,
    birthday: p.dob,
    ...(p.docType && p.docCode ? { documentType: p.docType, documentCode: p.docCode } : {}),
    ...(reviewFields.length ? { reviewFields } : {}),
  };
  return g;
}

function bubbleHeader(rng: () => number, sender: string, hh: number, mm: number): string {
  const r = rng();
  if (r < 0.45) return `[${pad2(hh)}:${pad2(mm)}] ${sender}: `;
  if (r < 0.75) return `${sender} (${pad2(hh)}:${pad2(mm)}): `;
  if (r < 0.90) return `[23/12/2026 ${pad2(hh)}:${pad2(mm)}] ${sender}:\n`;
  return `${pad2(hh)}:${pad2(mm)} - ${sender}: `;
}

function buildComposite(rng: () => number, idx: number): DatasetRecord {
  const pattern = idx % 6;
  const sender = pick(rng, SENDER_NAMES);
  let hh = 8 + Math.floor(rng() * 12);
  let mm = Math.floor(rng() * 40);
  const nextTime = () => {
    mm += 1 + Math.floor(rng() * 4);
    if (mm >= 60) { mm -= 60; hh = (hh + 1) % 24; }
    return bubbleHeader(rng, sender, hh, mm);
  };

  const parts: string[] = [];
  const gold: EvalPassengerGold[] = [];
  let slice: DatasetRecord['slice'] = 'multiline_multi';

  if (pattern === 0) {
    // Pattern A: Zalo multi-bubble copy-paste with timestamps & chatter
    slice = 'zalo_prose';
    parts.push(`${nextTime()}alo em check vé HN-PQC ngày 20/08/2026 giúp chị nha, tầm 9h sáng á`);
    const p1 = makePax(rng, 'ADT', 'vn', true);
    const p2 = makePax(rng, 'ADT', 'vn', true);
    parts.push(`${nextTime()}${p1.titlePrefix} ${p1.rawName} sinh ${p1.dobDisplay} ${p1.docLabel} ${p1.docCode}`);
    parts.push(`${nextTime()}với ${p2.titlePrefix} ${p2.rawName}, ns ${p2.dobDisplay}, ${p2.docLabel} ${p2.docCode}`);
    gold.push(toGold(p1), toGold(p2));
    if (chance(rng, 0.7)) {
      const p3 = makePax(rng, 'CHD', 'vn', false);
      parts.push(`${nextTime()}thêm ${p3.titlePrefix} ${p3.rawName} ${p3.dobDisplay} luôn em`);
      gold.push(toGold(p3));
    }
    parts.push(`${nextTime()}xong nhắn tổng tiền qua sđt 0987.654.321 nha, ko lấy hành lý đâu`);
  } else if (pattern === 1) {
    // Pattern B: Mixed format in ONE submit (chat opener + labeled block + TSV table + VAT footer)
    slice = 'gds_excel';
    parts.push(`Chốt đoàn Đà Nẵng 20/08/2026 nha em, danh sách gồm:`);
    const p1 = makePax(rng, 'ADT', 'vn', true);
    parts.push(`Khách 1:\nHọ tên: ${p1.rawName}\nGT: ${p1.gender === 'M' ? 'Nam' : 'Nữ'}\nNgày sinh: ${p1.dobDisplay}\n${p1.docLabel} ${p1.docCode}\nNgày cấp: 12/05/2022`);
    gold.push(toGold(p1));
    const p2 = makePax(rng, 'ADT', 'vn', true);
    const p3 = makePax(rng, 'ADT', 'vn', true);
    const splitName = (p: SynthPax) => {
      const sp = p.rawName.indexOf(' ');
      return sp > 0 ? `${p.rawName.slice(0, sp)}\t${p.rawName.slice(sp + 1)}` : `${p.rawName}\t`;
    };
    parts.push(
      `STT\tHọ\tTên\tGiới tính\tNgày sinh\tSố giấy tờ\n` +
      `2\t${splitName(p2)}\t${p2.gender === 'M' ? 'Nam' : 'Nữ'}\t${p2.dobDisplay}\t${p2.docCode}\n` +
      `3\t${splitName(p3)}\t${p3.gender === 'M' ? 'Nam' : 'Nữ'}\t${p3.dobDisplay}\t${p3.docCode}`,
    );
    gold.push(toGold(p2), toGold(p3));
    parts.push(`Xuất hóa đơn công ty TNHH An Phát, MST 0312987654`);
  } else if (pattern === 2) {
    // Pattern C: Forwarded chain across multiple messages separated by `---` / `Chuyển tiếp:`
    slice = 'multiline_multi';
    const p1 = makePax(rng, 'ADT', 'vn', true);
    const p2 = makePax(rng, 'ADT', 'vn', true);
    const p3 = makePax(rng, 'INF', 'vn', false);
    parts.push(`--- Tin nhắn chuyển tiếp ---\n${p1.titlePrefix} ${p1.rawName} - ${p1.dobDisplay} - ${p1.docLabel} ${p1.docCode}`);
    parts.push(`--- Forwarded ---\n${p2.titlePrefix} ${p2.rawName}, ${p2.dobDisplay}, ${p2.docLabel} ${p2.docCode}\nNgày hết hạn: 15/09/2033`);
    parts.push(`Chuyển tiếp:\nEm bé ${p3.gender === 'M' ? 'trai' : 'gái'} ${p3.rawName} sinh ${p3.dobDisplay}`);
    gold.push(toGold(p1), toGold(p2), toGold(p3));
    parts.push(`Người đặt: Chị Thu 0912345678, mail: thu@example.vn`);
  } else if (pattern === 3) {
    // Pattern D: Incremental multi-bubble (family booking with `a`/`c`/`vk`/`ck`/`mẹ`/`con`)
    slice = 'family_age';
    const p1 = makePax(rng, 'ADT', 'vn', true); p1.gender = 'M';
    const p2 = makePax(rng, 'ADT', 'vn', true); p2.gender = 'F';
    const p3 = makePax(rng, 'CHD', 'vn', false);
    Object.assign(p1, makeDoc(rng, 'M', Number(p1.dob.slice(0, 4)), false));
    Object.assign(p2, makeDoc(rng, 'F', Number(p2.dob.slice(0, 4)), false));
    const h = nextTime();
    parts.push(`${h}Đặt giúp gia đình bay SGN-CXR 20/08/2026`);
    parts.push(`${nextTime()}ck ${p1.rawName}, nam, ${p1.dobDisplay}, ${p1.docLabel} ${p1.docCode}`);
    parts.push(`${nextTime()}vk ${p2.rawName}, nữ, ${p2.dobDisplay}, ${p2.docLabel} ${p2.docCode}`);
    parts.push(`${nextTime()}con ${p3.gender === 'M' ? 'trai' : 'gái'} ${p3.rawName} sn ${p3.dobDisplay}`);
    parts.push(`${nextTime()}ok giữ chỗ hộ mình trước 17:00 nha`);
    gold.push(toGold(p1), toGold(p2), toGold(p3));
  } else if (pattern === 4) {
    // Pattern E: Noisy chat + numbered list + price/flight distractors + contact footer
    slice = 'zalo_prose';
    const p1 = makePax(rng, 'ADT', 'vn', true);
    const p2 = makePax(rng, 'ADT', 'vn', true);
    const p3 = makePax(rng, 'ADT', 'vn', true);
    parts.push(`Giá 2.450.000đ/vé chuyến VJ142 20/08/2026 lúc [11:30] ok ko em?`);
    parts.push(
      `1. ${p1.titlePrefix} ${p1.rawName} ${p1.dobDisplay} ${p1.docLabel} ${p1.docCode}\n` +
      `2. ${p2.titlePrefix} ${p2.rawName} ${p2.dobDisplay} ${p2.docLabel} ${p2.docCode}\n` +
      `3. ${p3.titlePrefix} ${p3.rawName} ${p3.dobDisplay} ${p3.docLabel} ${p3.docCode}`,
    );
    parts.push(`Liên hệ:\nAnh Quân 0909888777\nCảm ơn em, xuất xong báo anh CK 7350000d`);
    gold.push(toGold(p1), toGold(p2), toGold(p3));
  } else {
    // Pattern F: Mixed Vietnamese + ethnic minority + foreign + GDS line pasted together!
    slice = 'foreign_name';
    const pEth = makePax(rng, 'ADT', 'ethnic', true);
    const pFor = makePax(rng, 'ADT', 'foreign', true);
    const pVn = makePax(rng, 'ADT', 'vn', true);
    parts.push(`${nextTime()}Khách đoàn quốc tế đi BKK 20/08/2026:`);
    parts.push(`${pEth.titlePrefix} ${pEth.rawName} - ${pEth.dobDisplay} - ${pEth.docLabel} ${pEth.docCode}`);
    parts.push(`${pFor.gender === 'M' ? 'Mr' : 'Ms'} ${pFor.rawName}, ${pFor.dobDisplay}, Passport: ${pFor.docCode}`);
    const gdsTitle = pVn.gender === 'M' ? 'MR' : 'MS';
    const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    const [yy, mm2, dd2] = pVn.dob.split('-');
    const gdsDob = `${dd2}${months[Number(mm2) - 1]}${yy}`;
    parts.push(`1.1${pVn.surname}/${pVn.givenName} ${gdsTitle}\nSSR DOCS VN HK1 ${pVn.docType === 'CCCD' ? 'I' : 'P'}/VNM/${pVn.docCode}/VNM/${gdsDob}/${pVn.gender}/15MAR32/${pVn.surname}/${pVn.givenName}`);
    gold.push(toGold(pEth), toGold(pFor), toGold(pVn));
  }

  const sep = chance(rng, 0.5) ? '\n\n' : '\n';
  return {
    id: `mmp_${String(idx + 1).padStart(3, '0')}`,
    text: parts.join(sep),
    source: 'synthetic',
    slice,
    flightDate: FLIGHT_DATE,
    today: TODAY,
    passengers: gold,
  };
}

function main(): void {
  const rng = makeRng(20261223);
  const outDir = join(process.cwd(), 'data', 'realistic');
  mkdirSync(outDir, { recursive: true });
  const rows: string[] = [];
  let totalPax = 0;
  for (let i = 0; i < 120; i++) {
    const rec = buildComposite(rng, i);
    totalPax += rec.passengers.length;
    rows.push(JSON.stringify(rec));
  }
  const fp = join(outDir, 'multi_msg_paste.jsonl');
  writeFileSync(fp, rows.join('\n') + '\n', 'utf8');
  console.log(`Wrote ${fp}: 120 composite pastes / ${totalPax} passengers`);
}

main();
