/**
 * Name span detector & surname/given-name splitter.
 * Uses lexicons only as soft cues so foreign names (O'Connor, Jean-Luc, Kim Min Jun, Tanaka Yuki)
 * always survive untouched. Preserves exact raw offsets.
 */

import {
  DOB_LABEL_WORDS,
  DOC_LABEL_WORDS,
  EXPIRY_LABEL_WORDS,
  FLIGHT_LABEL_WORDS,
  GENDER_LABEL_WORDS,
  NAME_LABEL_WORDS,
  PHONE_LABEL_WORDS,
  VN_MIDDLE_WORDS,
  VN_SURNAMES,
} from '../lexicon.ts';
import { cleanNameAscii } from '../normalize.ts';
import type { Token } from '../tokenize.ts';
import type { ReasonCode, Span } from '../types.ts';

export interface NameCandidate {
  readonly fullName: string;
  readonly surname?: string;
  readonly givenName?: string;
  readonly hasExplicitSlash: boolean;
  readonly span: Span;
  readonly tokenStart: number;
  readonly tokenEnd: number; // exclusive
  readonly confidence: number;
  readonly source?: 'rule' | 'crf';
  readonly reasons: readonly ReasonCode[];
}

const PROSE_NOISE_PHRASES = new Set([
  'dat', 'book', 'booking', 'giup', 'cho', 'voi', 'va', 'cung', 'nha', 'nhe', 'nho',
  'gui', 'danh', 'sach', 'ds', 'list', 'hanh', 'khach', 'hk', 'pax', 'xuat', 've',
  'bay', 'chuyen', 'chang', 'di', 've', 'khu', 'hoi', 'ngay', 'thang', 'nam', 'sinh',
  'so', 'cccd', 'cmnd', 'cmt', 'cc', 'ccdc', 'ho', 'chieu', 'hc', 'pp', 'passport',
  'gioi', 'tinh', 'gt', 'gender', 'sex', 'sx', 'ten', 'full', 'name', 'fullname',
  'dob', 'birth', 'birthday', 'born', 'sdt', 'dt', 'tel', 'phone', 'lien', 'he',
  'hotline', 'zalo', 'mail', 'email', 'cap', 'het', 'han', 'exp', 'expiry', 'issue',
  'issued', 'tuoi', 'be', 'em', 'anh', 'chi', 'ong', 'ba', 'co', 'chu', 'cam', 'on',
  'thanks', 'thank', 'tks', 'chao', 'hi', 'hello', 'dear', 'ok', 'oke', 'okay',
  'check', 'gia', 'tien', 'hanh', 'ly', 'ky', 'gui', 'xach', 'tay', 'ghe', 'seat',
  'pnr', 'code', 'ma', 'stt', 'no', 'ben', 'cong', 'ty', 'cty', 'tu', 'den', 'tai',
  'luc', 'gio', 'sang', 'chieu', 'toi', 'dem', 'la', 'cua', 'minh', 'ban', 'toi',
  'nhung', 'cac', 'nay', 'mai', 'nua', 'them', 'moi', 'duoc', 'can', 'muon', 'nhu',
  'sau', 'day', 'nhe', 'ạ', 'a', 'ah', 'oi', 'e', 'k', 'ko', 'khong', 'da', 'vang',
  'info', 'thong', 'tin', 'khach', 'hang', 'dat', 've', 'may', 'bay', 'hang', 'khong',
  'doc', 'docs', 'giay', 'to', 'shc', 'socc', 'socccd', 'socmnd', 'sn', 'ns', 'alo',
  'gui', 'nho', 'check', 'gia', 've', 'di', 'bay', 'chang', 'han', 'sgn', 'dad',
  'bo', 'me', 'vo', 'chong', 'con', 'sih', 'ngy', 'chiu', 'sg', 'hn', 'hcm', 'dn',
  'bao', 'nhieu', 'khoang', 'tam', 'xem', 'hoi', 'mua', 'chuyen', 'lich', 'gio',
  'chuyen', 'khoan', 'stk', 'ngan', 'bank', 'vcb', 'tcb', 'mb', 'acb', 'bidv', 'vnd',
  're', 'dat', 'mac', 'khong', 'co', 'duoc', 'chua', 'roi', 'nha', 'nhe', 'ha', 'nhi', 'ay',
  'di', 've', 'den', 'tu', 'o', 'len', 'xuong', 'qua', 'nhat', 'tot', 'nhanh',
  'sep', 'dum', 'giu', 'cho', 'xong', 'ck', 'vat', 'hoa', 'don', 'nhan', 'mat', 'ad',
  'shop', 'doi', 'tac', 'nuoc', 'ngoai', 'cam', 'on', 'chut', 'cung', 'luon', 'voi', 'ho',
  'giay', 'can', 'cuoc', 'suat', 'an', 'xe', 'lan', 'ghe', 'canh', 'nhau', 'chon', 'gan',
  'cua', 'sang', 'toi', 'chieu', 'trua', 'mai', 'nay', 'hom', 'thang', 'nam', 'ngay',
  'com', 'vn', 'net', 'org', 'cong', 'ty', 'cty', 'lh', 'lien', 'he', 'mail', 'email',
  'doan', 'ds', 'chot', 'giup', 'bo', 'me', 'vo', 'chong', 'con', 'em', 'be', 'nha',
  'sn', 'ns', 'que', 'quan', 'thuong', 'tru', 'dia', 'chi', 'noi', 'cap', 'bac',
]);

/** Words that are NEVER valid standalone name words regardless of capitalization. */
const HARD_NON_NAME_WORDS = new Set([
  'alo', 'bay', 'chuyen', 'hethan', 'ngaycap', 'check', 'book', 'booking', 'pnr',
  'cccd', 'cmnd', 'cmt', 'ccdc', 'passport', 'hochieu', 'dob', 'birthday',
  'ngaysinh', 'ngaysih', 'namsinh', 'gioitinh', 'hoten', 'fullname', 'surname',
  'givenname', 'phone', 'sdt', 'hotline', 'email', 'gmail', 'flight', 'zalo',
  'sgn', 'dad', 'cxr', 'pqc', 'hph', 'dli', 'vca', 'hui', 'vii', 'bmv', 'bkk', 'sin',
  'icn', 'nrt', 'hnd', 'kix', 'tpe', 'hkg', 'kul', 'syd', 'mel', 'cdg', 'lhr',
  'sg', 'hn', 'hcm', 'dn', 'vnd', 'vcb', 'tcb', 'mb', 'acb', 'bidv', 'stk',
  'stt', 'hello', 'dear', 'thanks', 'tks', 'ok', 'oke', 'okay', 'list', 'info',
  'gds', 'ssr', 'docs', 'hk', 'chao', 'admin', 'shop', 'khach', 'vat', 'ck',
  'vietcombank', 'techcombank', 'mbbank', 'bidv', 'vpbank', 'acb', 'sep', 'ad', 'ds',
  'sn', 'ns',
]);

/** Unambiguous prose verbs/fillers/pronouns stripped from leading/trailing name boundaries regardless of casing. */
const STRONG_EDGE_PROSE = new Set([
  'dat', 'book', 'booking', 'giup', 'cho', 'voi', 'va', 'cung', 'nha', 'nhe', 'nho',
  'gui', 'danh', 'sach', 'ds', 'list', 'hanh', 'khach', 'hk', 'pax', 'xuat', 've',
  'chuyen', 'chang', 'khu', 'hoi', 'bao', 'gia', 'check', 'xin', 'ho', 'ten', 'thong',
  'tin', 'can', 'muon', 'oi', 'alo', 'chao', 'hi', 'hello', 'dear', 'ok', 'oke', 'okay',
  'thanks', 'thank', 'tks', 'cam', 'on', 'mua', 'xem', 'tim', 'giu', 'chot', 'dum',
  'vk', 'ck', 'nguoi', 'tuan', 'sau', 'truoc', 'ngay', 'thang', 'nay', 'mai', 'hom',
  'c', 'e', 'k', 'ko', 'khong', 'da', 'vang', 'la', 'cua', 'minh', 'ban', 'day', 'di',
  'bay', 'tu', 'den', 'tai', 'gio', 'sang', 'chieu', 'toi', 'dem',
]);

/** Ethnic minority surnames where `<surname> a <given>` is a real name (incl. lowercase unaccented). */
const ETHNIC_INFIX_SURNAMES = new Set([
  'mua', 'chang', 'thao', 'vang', 'giang', 'sung', 'lo', 'ho', 'ly', 'vu', 'lau',
]);

/** Words that must stop a Vietnamese name run even immediately after a surname/middle name. */
const HARD_VN_NAME_BREAK = new Set([
  'sinh', 'cccd', 'cmnd', 'cmt', 'cc', 'ccdc', 'hc', 'pp', 'dob', 'sn', 'ns', 'gt',
  'gioitinh', 'gender', 'sex', 'sx', 'sdt', 'dt', 'tel', 'phone', 'lh', 'lienhe',
  'mr', 'ms', 'mrs', 'mstr', 'miss', 'male', 'female', 'adt', 'chd', 'inf', 'passport',
  'hochieu', 'doc', 'docs', 'ngay', 'thang', 'tuoi', 'di', 'bay', 've', 'giup', 'cho',
  'dat', 'book', 'gui', 'xuat', 'bao', 'gia', 'check', 'cua', 'va', 'voi', 'cung',
  'nha', 'nhe', 'oi', 'alo',
]);
const LABEL_WORD_SET = new Set([
  ...NAME_LABEL_WORDS,
  ...DOB_LABEL_WORDS,
  ...DOC_LABEL_WORDS,
  ...GENDER_LABEL_WORDS,
  ...PHONE_LABEL_WORDS,
  ...FLIGHT_LABEL_WORDS,
  ...EXPIRY_LABEL_WORDS,
]);

/** Split full name matching LBA `splitFullName` (first space). */
export function splitFullNameFirstSpace(fullName: string): {
  surname?: string;
  givenName?: string;
} {
  const spaceIdx = fullName.indexOf(' ');
  if (spaceIdx === -1) {
    return {};
  }
  return {
    surname: fullName.slice(0, spaceIdx),
    givenName: fullName.slice(spaceIdx + 1),
  };
}

function isGluedNameToken(t: Token): boolean {
  if (t.kind !== 'word' || t.hasAccent) return false;
  const f = t.fold;
  if (f.length < 4) return false;
  for (const sfx of ['mstr', 'miss', 'mrs', 'mr', 'ms']) {
    if (f.endsWith(sfx) && f.length - sfx.length >= 2) {
      if (sfx === 'ms' && ['items', 'terms', 'forms', 'names', 'rooms', 'teams', 'games', 'times'].includes(f)) {
        return false;
      }
      return true;
    }
  }
  return false;
}

function stripGluedTitle(word: string): string {
  const f = word.toLowerCase();
  for (const sfx of ['mstr', 'miss', 'mrs', 'mr', 'ms']) {
    if (f.endsWith(sfx) && f.length - sfx.length >= 2) {
      return word.slice(0, word.length - sfx.length);
    }
  }
  return word;
}

function isNameConnector(t: Token): boolean {
  return t.kind === 'punct' && (t.clean === '/' || t.clean === '-' || t.clean === "'");
}

function isStopWord(t: Token, next: Token | undefined, prev: Token | undefined): boolean {
  if (t.kind !== 'word') return true;
  const f = t.fold;
  // "Hoàng", "Nguyễn", "Anh", "Nam", "Nữ", "Ho", "Sinh" can be real name words!
  if (f === 'ho' && next && next.kind === 'word' && next.fold === 'chieu') return true;
  if (f === 'ho' && next && next.kind === 'word' && next.fold === 'ten') return true;
  if (f === 'ho' && next && next.kind === 'word' && next.fold === 'va') return true;
  if (f === 'han' && prev && prev.kind === 'word' && prev.fold === 'het') return true;
  if (f === 'han' && next && next.kind === 'punct' && next.clean === '-') return true;
  if (f === 'ho' && next && next.clean === ':') return true;
  if (f === 'sinh') {
    if (
      prev &&
      prev.kind === 'word' &&
      (VN_MIDDLE_WORDS.has(prev.fold) || prev.fold === 'a') &&
      (!next || (next.fold !== 'ngay' && next.clean !== ':'))
    ) {
      return false;
    }
    if (next && (next.fold === 'ngay' || next.kind === 'digits' || next.clean === ':')) return true;
  }
  if (f === 'nam' && next && next.kind === 'digits' && next.clean.length === 4) return true;
  if (f === 'ten' && next && next.clean === ':') return true;
  if (f === 'khach' && next && (next.kind === 'digits' || next.clean === ':')) return true;
  // IMPORTANT: "Bảy"/"Bẩy" (Vietnamese given name!) folds to "bay" — NOT a flight cue/stopword!
  // Also allow unaccented "bay" right after a Vietnamese middle name ("nguyen van bay 15/03/1995").
  if (f === 'bay' && !/[ảẩ]/.test(t.clean.toLowerCase()) && !(prev && prev.kind === 'word' && VN_MIDDLE_WORDS.has(prev.fold))) return true;
  if (f === 'alo' || f === 'chuyen' || f === 'hethan' || f === 'ngaycap') return true;
  if (LABEL_WORD_SET.has(f) && next && next.clean === ':') return true;

  // Respect Vietnamese diacritics for lowercase words that collide with real given/middle names!
  // e.g. "tiến" (given name) vs "tiền" (money), "đạt" (name) vs "đặt" (book), "gia" (middle) vs "giá" (price)
  const rawLower = t.clean.toLowerCase();
  if (t.hasAccent) {
    if (f === 'tien' && rawLower !== 'tiền') return false;
    if (f === 'dat' && rawLower !== 'đặt') return false;
    if (f === 'gia' && rawLower !== 'giá') return false;
    if (f === 'ba' && rawLower !== 'bà') return false;
    if (f === 'co' && rawLower !== 'cô') return false;
    if (f === 'chau' && rawLower !== 'cháu') return false;
    if (f === 'chi' && rawLower !== 'chị') return false;
    if (f === 'anh' && rawLower !== 'anh') return false;
    if (f === 'ha' && rawLower !== 'hà') return false;
    if (f === 'tu' && rawLower !== 'từ') return false;
    if (f === 'nam' && rawLower !== 'năm') {
      // Wait: "nam" has no accent; accented is "năm" (year)
    }
    if (f === 'nam' && rawLower === 'năm') return true;
    if (f === 'la' && rawLower !== 'là') return false;
    if (f === 'ma' && rawLower !== 'mã') return false;
    if (f === 'can' && rawLower !== 'cần') return false;
    if (f === 'tai' && rawLower !== 'tại') return false;
    if (f === 'den' && rawLower !== 'đến') return false;
    if (f === 'moi' && rawLower !== 'mới') return false;
    if (f === 'minh' && rawLower !== 'mình') return false;
    if (f === 'thao' && rawLower !== 'thảo') return false;
    if (f === 'ngan' && rawLower !== 'ngắn') return false;
    if (f === 'tin' && rawLower !== 'tín') return false;
    if (f === 'khong' && rawLower === 'không') return true;
    if (f === 'co' && rawLower === 'có') return true;
    if (f === 're' && rawLower === 'rẻ') return true;
    if (f === 'duoc' && rawLower === 'được') return true;
  }

  // Lowercase "a" vs accented polite particle "ạ" / Zalo shorthand "a" (= anh):
  // allow "a su", "sung a phu", "giang a pao", "mua a sinh", "ho a cho", "a tu", NEVER "giup a ve", "a oi", or "a Tuan"
  if (f === 'a') {
    if (rawLower === 'ạ' || rawLower === 'à' || rawLower === 'á') return true;
    const isEthnicInfixCtx =
      !!prev &&
      prev.kind === 'word' &&
      (ETHNIC_INFIX_SURNAMES.has(prev.fold) || (!PROSE_NOISE_PHRASES.has(prev.fold) && VN_SURNAMES.has(prev.fold)));
    if (!next || next.kind !== 'word' || next.fold === 'oi' || (!isEthnicInfixCtx && PROSE_NOISE_PHRASES.has(next.fold))) return true;
    if (isEthnicInfixCtx && next.fold !== 'oi' && next.fold !== 'ngay' && next.fold !== 'cccd' && next.fold !== 'cmnd') {
      return false;
    }
    // Note: "a Tuấn" (lowercase "a" + capitalized non-short word or VN surname) is Zalo pronoun "anh Tuấn", NOT ethnic surname "A"!
    const nextIsShortEthnic = next.fold.length <= 3 && !VN_SURNAMES.has(next.fold);
    const isLineLead = !prev || prev.kind === 'nl' || prev.kind === 'blank_nl' || prev.kind === 'punct';
    if (isLineLead && (t.casing === 'upper' || (t.casing === 'lower' && nextIsShortEthnic && next.casing === 'lower'))) {
      return false;
    }
    // Ethnic infix "<surname> A <given>" (including Mùa A Sinh, Hờ A Cho, Thào A Sủ, Vàng A Páo, lowercase too!)
    if (
      prev &&
      prev.kind === 'word' &&
      (ETHNIC_INFIX_SURNAMES.has(prev.fold) || (!PROSE_NOISE_PHRASES.has(prev.fold) && VN_SURNAMES.has(prev.fold)))
    ) {
      return false;
    }
    if (prev && prev.kind === 'word' && t.casing === 'upper' && next.casing !== 'none') return false;
    return true;
  }

  // Standalone Vietnamese ethnic prefix "k'binh" / "h'hen" (lowercase or capitalized)
  if ((f === 'k' || f === 'h') && next && next.kind === 'punct' && (next.clean === "'" || next.clean === '’')) {
    return false;
  }

  // Allow ethnic surnames right before infix "a" ("mua a sinh", "thao a su", "vang a pao", "chang a ...")
  if (ETHNIC_INFIX_SURNAMES.has(f) && next && next.kind === 'word' && next.fold === 'a') {
    return false;
  }

  // Zalo shorthand pronoun "c" / "vk" / "ck" / "e" before a VN surname or capitalized name ("c Trần Thị Lan", "vk Lê Hoa")
  if (
    (f === 'c' || f === 'vk' || f === 'ck') &&
    next &&
    next.kind === 'word' &&
    (VN_SURNAMES.has(next.fold) || next.casing !== 'lower')
  ) {
    return true;
  }

  // Lowercase Vietnamese shorthand "doan" ("đoàn") vs surname "Đoàn"
  if (f === 'doan') {
    if (prev && ['ds', 'gui', 've', 'di', 'cung', 'voi'].includes(prev.fold)) return true;
    if (!next || next.kind !== 'word' || next.clean === ':' || ['cong', 'bay', 'khach', 'di', 'nay'].includes(next.fold) || next.clean.toLowerCase() === 'mình') {
      return true;
    }
    // If followed by a Vietnamese middle name or capitalized word ("Đoàn Văn Hậu", "Đoàn Thùy Trang") -> keep surname!
    return !(VN_MIDDLE_WORDS.has(next.fold) || (next.casing !== 'lower' && !PROSE_NOISE_PHRASES.has(next.fold)));
  }

  // Never drop given name "Sinh" right after a Vietnamese surname + middle name ("Nguyễn Văn Sinh") or ethnic infix "A" ("Mùa A Sinh")
  if (
    f === 'sinh' &&
    prev &&
    prev.kind === 'word' &&
    prev.fold !== 'ngay' &&
    prev.fold !== 'so' &&
    (!next || (next.fold !== 'ngay' && next.clean !== ':'))
  ) {
    return false;
  }

  // Never drop words that immediately follow a Vietnamese surname or middle name (fixes lowercase ~36% combo bug!)
  const prevIsVnNameAnchor =
    prev &&
    prev.kind === 'word' &&
    prev.fold !== 'ngay' &&
    prev.fold !== 'so' &&
    prev.fold !== 'dat' &&
    prev.fold !== 'cho' &&
    prev.fold !== 'giup' &&
    prev.fold !== 'di' &&
    prev.fold !== 'bay' &&
    prev.fold !== 'gui' &&
    (VN_MIDDLE_WORDS.has(prev.fold) ||
      (VN_SURNAMES.has(prev.fold) && !['ho', 'ha', 'ma', 'la', 'ta', 'co', 'ba', 'do', 'han', 'an', 'to', 'tu', 'vi', 'ban', 'dan', 'can', 'ong'].includes(prev.fold)));
  const isBayFlight = f === 'bay' && !/[ảẩ]/.test(rawLower) && !(prev && prev.kind === 'word' && VN_MIDDLE_WORDS.has(prev.fold));
  const isBaoPriceVerb = f === 'bao' && (rawLower === 'báo' || next?.fold === 'gia' || next?.fold === 've');
  const isGiaPriceWord = f === 'gia' && (rawLower === 'giá' || prev?.fold === 'bao' || prev?.fold === 'check');
  if (
    prevIsVnNameAnchor &&
    t.kind === 'word' &&
    (!HARD_VN_NAME_BREAK.has(f) ||
      (f === 'bay' && !isBayFlight) ||
      (f === 'bao' && !isBaoPriceVerb) ||
      (f === 'gia' && !isGiaPriceWord))
  ) {
    // Do not swallow accented prose verbs/pronouns (`đặt`, `giúp`, `mình`, `giá`, `không`, `được`, `tiền`, `ngày`, `cần`, `làm`, `năm`)
    const isAccentedProse =
      t.hasAccent &&
      ['đặt', 'giá', 'mình', 'tiền', 'không', 'được', 'cần', 'làm', 'năm', 'cũng', 'rồi', 'nhé', 'nhà', 'bà', 'cô', 'chị', 'vợ', 'bố', 'mẹ', 'cháu'].includes(rawLower);
    if (!isAccentedProse && next?.clean !== ':') return false;
  }

  // Keep lowercase Vietnamese prose noise out unless it's clearly adjacent to a VN surname/capitalized name
  if (t.casing === 'lower' && PROSE_NOISE_PHRASES.has(f)) {
    // Allow lowercase VN full-name input like "nguyen van an" or "tran thi be"
    if (
      VN_SURNAMES.has(f) &&
      f !== 'ho' &&
      f !== 'ha' &&
      f !== 'ma' &&
      f !== 'la' &&
      f !== 'ta' &&
      f !== 'co' &&
      f !== 'ba' &&
      f !== 'do'
    ) {
      return false;
    }
    if (prev && prev.kind === 'word' && VN_SURNAMES.has(prev.fold) && (f === 'anh' || f === 'nam' || f === 'nu' || f === 'be' || f === 'sinh' || f === 'ho' || f === 'tien' || f === 'dat')) {
      return false;
    }
    return true;
  }

  // Stop kinship/header words when clearly not a Vietnamese surname/given name
  if ((f === 'vo' || f === 'chong' || f === 'bo' || f === 'me' || f === 'con') && t.hasAccent) {
    // Wait: "Võ" (tilde) is a very common Vietnamese surname! "vợ" (dot below) is wife!
    if (f === 'vo' && rawLower !== 'vợ') return false;
    if (f === 'bo' && rawLower === 'bố') return true;
    if (f === 'me' && rawLower === 'mẹ') return true;
    if (f === 'vo' && rawLower === 'vợ') return true;
    if (f === 'chong' && rawLower === 'chồng') return true;
  }
  if (f === 'con' && next && (next.kind === 'word' && (next.fold === 'em' || next.fold === 'trai' || next.fold === 'gai' || VN_SURNAMES.has(next.fold)))) {
    return true;
  }
  if (f === 'sih' && prev && prev.fold === 'ngay') return true;
  if (f === 'ngay' && next && (next.fold === 'sih' || next.fold === 'snh' || next.fold === 'sinh' || next.fold === 'cap' || next.fold === 'bay')) return true;
  if (f === 'ngy' && next && (next.fold === 'sinh' || next.fold === 'sih')) return true;
  if (f === 'ho' && next && next.fold === 'chiu') return true;
  if (f === 'chiu' && prev && prev.fold === 'ho') return true;

  // Unaccented/capitalized words that are unambiguous prose/label keywords
  if (HARD_NON_NAME_WORDS.has(f)) {
    return true;
  }
  // Never stop accented Vietnamese given name "Hân" / "Hàn" OR uppercase "HAN" after a Vietnamese middle name ("VO THI HAN") as airport code "HAN"
  if (f === 'han') {
    if (t.hasAccent && (rawLower === 'hân' || rawLower === 'hàn' || rawLower === 'hán')) {
      return false;
    }
    if (prev && prev.kind === 'word' && (prev.fold === 'thi' || prev.fold === 'van' || prev.fold === 'ngoc' || prev.fold === 'gia' || prev.fold === 'minh' || prev.fold === 'bao') && (!next || next.clean !== '-')) {
      return false;
    }
    if (prev && prev.kind === 'word' && (prev.fold === 'het' || prev.fold === 'bay' || prev.fold === 'di' || prev.fold === 'tu')) {
      return true;
    }
    if (t.clean === 'HAN' && (!prev || prev.kind !== 'word' || (next && next.clean === '-'))) {
      return true;
    }
  }
  // Never stop accented "Cần" inside prose phrase "cần đặt"
  if (f === 'can' && rawLower === 'cần') return true;
  if (f === 'tre' && rawLower === 'trễ') return true;
  if (f === 'do' && rawLower === 'đỡ') return true;
  if (f === 'bac' && rawLower === 'bác') return true;
  if (f === 'dao' && prev && prev.fold === 'con') return true; // "Côn Đảo"
  if (f === 'cua' && rawLower === 'cửa') return true;
  if (f === 'chon' && rawLower === 'chọn') return true;

  return false;
}

/** Determine whether a token index is already claimed by DOB/doc/phone/flight/title or is a glued title. */
export function detectNames(
  tokens: readonly Token[],
  raw: string,
  blockedIndices: ReadonlySet<number>,
  gluedTitleIndices: ReadonlySet<number>,
): NameCandidate[] {
  const results: NameCandidate[] = [];

  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    const isGlued = gluedTitleIndices.has(i) && isGluedNameToken(t);
    if (
      (!isGlued && blockedIndices.has(i)) ||
      t.kind !== 'word' ||
      (!isGlued && isStopWord(t, tokens[i + 1], tokens[i - 1]))
    ) {
      i++;
      continue;
    }

    // Grow contiguous name run
    const start = i;
    // Skip travel destination phrases immediately after "đi" / "ra" / "bay" / "về" / "tới" / "đến"
    // (Vietnamese NEVER says "vé đi <PassengerName>")
    const beforeStart = start > 0 ? tokens[start - 1] : undefined;
    if (
      beforeStart &&
      beforeStart.kind === 'word' &&
      ['di', 'ra', 'toi', 'den', 'bay'].includes(beforeStart.fold) &&
      !VN_SURNAMES.has(t.fold) &&
      t.fold !== 'anh' &&
      t.fold !== 'chi' &&
      t.fold !== 'em' &&
      t.fold !== 'a' &&
      t.fold !== 'k' &&
      t.fold !== 'h'
    ) {
      let skip = start + 1;
      while (skip < tokens.length && tokens[skip].kind === 'word' && !blockedIndices.has(skip) && !VN_SURNAMES.has(tokens[skip].fold)) {
        skip++;
      }
      i = skip;
      continue;
    }
    let end = i + 1;
    let hasSlash = false;
    let hasGlued = isGlued;
    while (end < tokens.length) {
      const cur = tokens[end];
      const curIsGlued = gluedTitleIndices.has(end) && isGluedNameToken(cur);
      if (cur.kind === 'nl' || cur.kind === 'blank_nl') break;
      if (curIsGlued) {
        hasGlued = true;
        end++;
        break;
      }
      if (blockedIndices.has(end)) break;
      if (isNameConnector(cur)) {
        // Allow `/` (surname/given), `-` (Jean-Luc), `'` (O'Connor) only between letters
        const nxt = tokens[end + 1];
        if (nxt && nxt.kind === 'word' && !blockedIndices.has(end + 1) && !isStopWord(nxt, tokens[end + 2], cur)) {
          if (cur.clean === '/') hasSlash = true;
          end++;
          continue;
        }
        break;
      }
      if (cur.kind === 'word' && !isStopWord(cur, tokens[end + 1], tokens[end - 1])) {
        end++;
        continue;
      }
      break;
    }

    // Build cleaned text from the exact slice
    let sliceTokens = tokens.slice(start, end);
    // Drop trailing stray punctuation
    while (sliceTokens.length > 0 && sliceTokens[sliceTokens.length - 1].kind === 'punct') {
      sliceTokens.pop();
    }
    // Trim leading/trailing unambiguous prose words regardless of casing (fixes ALL-CAPS "DAT VE CHO NGUYEN VAN AN"!)
    // Preserve ethnic names like "Mùa A Sinh" or "A Sủ" and surname "Đoàn" / "Hồ" / "Hà" / "Đỗ" / "Tô" / "Tạ" / "Bà" / "Mai".
    const hasVnSurnameInside = sliceTokens.some(tk => tk.kind === 'word' && VN_SURNAMES.has(tk.fold));
    if (!hasSlash) {
      while (sliceTokens.length >= 2) {
        const first = sliceTokens[0];
        if (first.kind !== 'word') break;
        const firstRaw = first.clean.toLowerCase();
        const isEthnicLead =
          (first.fold === 'a' && first.casing !== 'lower' && sliceTokens.length === 2 && sliceTokens[1].fold.length <= 3) ||
          (sliceTokens[1]?.kind === 'punct' && (sliceTokens[1].clean === "'" || sliceTokens[1].clean === '’')) ||
          (ETHNIC_INFIX_SURNAMES.has(first.fold) && sliceTokens[1]?.fold === 'a');
        if (isEthnicLead) break;
        const isMaiSurname = first.fold === 'mai' && sliceTokens[1]?.kind === 'word' && (VN_MIDDLE_WORDS.has(sliceTokens[1].fold) || sliceTokens.length >= 3);
        if (isMaiSurname) break;
        // Do NOT strip surname "Đỗ"/"Hồ"/"Hạ"/"Tạ" when accented
        if ((first.fold === 'ho' && firstRaw === 'hồ') || (first.fold === 'bao' && firstRaw === 'bảo') || (first.fold === 'cho' && firstRaw === 'chợ')) break;
        if (STRONG_EDGE_PROSE.has(first.fold) && (hasVnSurnameInside || first.fold !== 'c')) {
          // Only strip "HO" if it's followed by a clear prose/surname word, wait: keep "HO VAN AN" / "HO THI LAN"!
          if (first.fold === 'ho' && sliceTokens[1]?.kind === 'word' && (VN_MIDDLE_WORDS.has(sliceTokens[1].fold) || sliceTokens[1].fold === 'a')) break;
          // Keep "MAI ANH TUAN"
          if (first.fold === 'mai') break;
          // Keep "ON" rarely a surname
          sliceTokens = sliceTokens.slice(1);
          continue;
        }
        break;
      }
      // Trim trailing unambiguous prose words (never strip after an ethnic infix "a" or single-word middle/surname)
      while (sliceTokens.length >= 3) {
        const last = sliceTokens[sliceTokens.length - 1];
        const beforeLast = sliceTokens[sliceTokens.length - 2];
        if (last.kind !== 'word') break;
        if (beforeLast?.kind === 'word' && beforeLast.fold === 'a') break;
        const lastRaw = last.clean.toLowerCase();
        // Keep given names like "Bảo", "Thông", "Tin", "Đạt", "Giang", "Tú", "Châu", "Mai", "Minh", "Hải", "Chi", "Sáng", "Tâm", "Đức"
        const keepAsGiven =
          ['bao', 'minh', 'mai', 'sang', 'chi', 'dat', 'gio', 'ban', 'duong', 'lam', 'nam', 'nu', 'tuan', 'binh', 'lan', 'hoa', 'an', 'han', 'sinh', 'bay', 'cap', 'khanh', 'tam', 'nhi', 'linh', 'ha', 'vu', 'vo', 'chau', 'phuong', 'phuc', 'phat', 'phong', 'phu', 'son', 'tan', 'hang', 'hai', 'loan', 'loc', 'tin', 'tu', 'my', 'thao', 'nhu', 'thu', 'hong', 'kim', 'bich', 'kieu', 'lien', 'diem', 'cat', 'truc', 'khoa', 'khang', 'duy', 'huu', 'trong', 'viet', 'cong', 'tien', 'trieu', 'quang', 'trung', 'thuy', 'nhat', 'gia', 'quoc', 'thanh', 'ngoc', 'duc', 'hoang'].includes(last.fold) &&
          !['đặt', 'báo', 'giá', 'giúp', 'mình', 'cần', 'muốn', 'đến', 'tới', 'nhé', 'nha', 'ơi', 'sau', 'trước', 'tối', 'chiều', 'gửi', 'cho', 'với', 'cùng'].includes(lastRaw);
        if (keepAsGiven) break;
        // Do NOT trim trailing "bay" right after a Vietnamese middle name ("nguyen van bay")
        if (last.fold === 'bay' && beforeLast?.kind === 'word' && VN_MIDDLE_WORDS.has(beforeLast.fold)) break;
        if (STRONG_EDGE_PROSE.has(last.fold) && !(last.fold === 'tu' && lastRaw !== 'từ')) {
          sliceTokens = sliceTokens.slice(0, -1);
          continue;
        }
        break;
      }
      // Reject pure calendar/enquiry phrases like "THU HAI TUAN SAU" or "BAO GIA VE"
      const foldedWords = sliceTokens.filter(tk => tk.kind === 'word').map(tk => tk.fold);
      const joinedF = foldedWords.join(' ');
      if (/\b(?:thu hai|thu ba|thu tu|thu nam|thu sau|thu bay|chu nhat)\b/.test(joinedF) && /\btuan\b/.test(joinedF)) {
        i = end;
        continue;
      }
    }
    if (sliceTokens.length === 0) {
      i = end;
      continue;
    }

    const trueEnd = sliceTokens[sliceTokens.length - 1].index + 1;
    const rawSpan: Span = [sliceTokens[0].start, sliceTokens[sliceTokens.length - 1].end];

    let fullName = '';
    let surname: string | undefined;
    let givenName: string | undefined;

    if (hasSlash) {
      const rawJoined = sliceTokens
        .map((tk, idx) => {
          const piece = hasGlued && idx === sliceTokens.length - 1 ? stripGluedTitle(tk.raw) : tk.raw;
          return piece;
        })
        .join(' ');
      const slashParts = rawJoined.split('/').map(p => cleanNameAscii(p)).filter(Boolean);
      if (slashParts.length >= 2) {
        surname = slashParts[0];
        givenName = slashParts.slice(1).join(' ');
        fullName = `${surname} ${givenName}`;
      } else {
        fullName = cleanNameAscii(rawJoined);
      }
    } else {
      const parts = sliceTokens.map((tk, idx) => {
        if (tk.kind === 'punct') return ' ';
        const piece = hasGlued && idx === sliceTokens.length - 1 && isGluedNameToken(tk)
          ? stripGluedTitle(tk.raw)
          : tk.raw;
        return piece;
      });
      fullName = cleanNameAscii(parts.join(' '));
      const split = splitFullNameFirstSpace(fullName);
      surname = split.surname;
      givenName = split.givenName;
    }

    if (!fullName || fullName.length < 2) {
      i = Math.max(end, i + 1);
      continue;
    }

    const words = fullName.split(' ').filter(Boolean);
    const reasons: ReasonCode[] = [];
    if (hasGlued) reasons.push('GLUED_TITLE');

    // Filter out single lowercase non-surname noise words
    if (words.length === 1) {
      const single = sliceTokens[0];
      if (
        single.casing === 'lower' &&
        !VN_SURNAMES.has(single.fold) &&
        !hasGlued
      ) {
        i = Math.max(end, i + 1);
        continue;
      }
      reasons.push('SINGLE_WORD_NAME');
    }

    // Drop spans consisting only of filler verbs/prepositions like "DAT GIUP"
    const allStop = sliceTokens
      .filter(tk => tk.kind === 'word')
      .every(tk => PROSE_NOISE_PHRASES.has(tk.fold) && !VN_SURNAMES.has(tk.fold));
    // Allow lowercase single-word "doan"/"mua"/"ho" or ethnic prefix pair ("a su", "a tu", "k'binh", "h'hen")
    const isShortEthnicPair =
      (sliceTokens.length === 2 &&
        sliceTokens[0].fold === 'a' &&
        sliceTokens[0].clean.toLowerCase() === 'a' &&
        sliceTokens[1].kind === 'word' &&
        !PROSE_NOISE_PHRASES.has(sliceTokens[1].fold)) ||
      (sliceTokens.length >= 2 &&
        sliceTokens[1].kind === 'punct' &&
        (sliceTokens[1].clean === "'" || sliceTokens[1].clean === '’') &&
        /^[kh]$/i.test(sliceTokens[0].clean)) ||
      (sliceTokens.length >= 3 &&
        sliceTokens[1].kind === 'word' &&
        sliceTokens[1].fold === 'a' &&
        ETHNIC_INFIX_SURNAMES.has(sliceTokens[0].fold));
    if (allStop && !hasSlash && !isShortEthnicPair) {
      i = Math.max(end, i + 1);
      continue;
    }

    const startsWithVnSurname = VN_SURNAMES.has(tokens[start].fold);
    const conf =
      reasons.includes('SINGLE_WORD_NAME') || reasons.includes('GLUED_TITLE')
        ? 0.65
        : hasSlash || startsWithVnSurname
          ? 0.96
          : words.length >= 2
            ? 0.88
            : 0.6;

    results.push({
      fullName,
      surname,
      givenName,
      hasExplicitSlash: hasSlash,
      span: rawSpan,
      tokenStart: sliceTokens[0].index,
      tokenEnd: trueEnd,
      confidence: conf,
      reasons,
    });

    // Sanity reference for raw length unused check
    void raw;
    i = Math.max(end, i + 1);
  }

  return results;
}
