/**
 * Compact domain lexicons for Vietnamese/international airline booking quick-input.
 * Lexicons are used as soft features/cues — NEVER as hard filters that drop foreign names.
 */

export const VN_SURNAMES = new Set([
  'nguyen', 'tran', 'le', 'pham', 'hoang', 'huynh', 'phan', 'vu', 'vo', 'dang',
  'bui', 'do', 'ho', 'ngo', 'duong', 'ly', 'dinh', 'doan', 'dao', 'trinh',
  'truong', 'lam', 'phung', 'mai', 'to', 'ha', 'ta', 'chu', 'luong', 'thai',
  'chau', 'tang', 'kieu', 'quach', 'ton', 'la', 'tong', 'vuong', 'khong', 'trieu',
  'mac', 'nong', 'giang', 'bach', 'dong', 'quang', 'cu', 'thach', 'son', 'lo',
  'luu', 'nghiem', 'cao', 'vi', 'au', 'giap', 'ong', 'han', 'diep', 'thoi',
  'lieu', 'sam', 'ban', 'nham', 'hua', 'trung', 'ngoc', 'tieu', 'tu', 'khuc',
  'dan', 'phat', 'van', 'nhan', 'khuat', 'ma', 'cam', 'dam', 'doanh', 'can',
  // Unambiguous Vietnamese ethnic minority clans / surnames (removed 'mua', 'chang', 'nay' which collide with everyday words)
  'sung', 'ksor', 'siu', 'puih', 'kpa', 'eban', 'nie', 'mlo', 'bkrong', 'cham', 'ro', 'bling',
]);

export const VN_MIDDLE_WORDS = new Set([
  'van', 'thi', 'minh', 'hoang', 'duc', 'ngoc', 'thanh', 'quoc', 'anh', 'gia',
  'xuan', 'thu', 'hai', 'hong', 'kim', 'bao', 'khanh', 'tuan', 'nhat', 'huu',
  'dinh', 'phuong', 'thuy', 'trung', 'quang', 'my', 'thao', 'nhu', 'phu', 'tan',
  'trieu', 'tien', 'trong', 'viet', 'cong', 'nam', 'nu', 'binh', 'duy', 'khang',
  'khoa', 'tu', 'truc', 'diem', 'cat', 'bich', 'kieu', 'lan', 'lien', 'linh',
]);

/** Common Vietnamese given/middle words that collide with role/title words. */
export const AMBIGUOUS_NAME_WORDS = new Set([
  'anh', 'em', 'be', 'nam', 'nu', 'chi', 'co', 'chu', 'bac', 'ba', 'ong', 'chau',
  'sinh', 'ho', 'ten', 'ngay', 'thang', 'phuc', 'phuong', 'phat', 'phong', 'phu',
  'son', 'han', 'tan', 'minh', 'mai', 'hang', 'hai', 'lan', 'loan', 'loc', 'tin',
]);

/** Valid Vietnamese CCCD province/country codes (001–096 per Circular 07/2016/TT-BCA, plus 100+ overseas? Keep 001–096). */
export function isValidVnProvinceCode(code3: string): boolean {
  const n = Number(code3);
  return Number.isInteger(n) && n >= 1 && n <= 96;
}

export const MONTH_MAP: Readonly<Record<string, number>> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

/** Common airline IATA 2-letter prefixes for domestic/regional flights into/out of Vietnam. */
export const AIRLINE_CODES = new Set([
  'vn', 'vj', 'qh', 'bl', 'vu', '9g', '0v',
  'sq', 'tg', 'cx', 'ke', 'oz', 'nh', 'jl', 'ci', 'br', 'ek', 'qr', 'ey',
  'tk', 'af', 'lh', 'ba', 'aa', 'ua', 'dl', 'mu', 'cz', 'ca', 'mf', 'fd',
  'ak', 'tr', '3k', 'mh', 'pg', 'pr', 'ga', '5j', 'z2', 'id', 'od', 'sl',
  'vz', 'dd', 'tw', '7c', 'lj', 'bx', 'ze', 'rs', 'uo', 'hx', 'nx',
]);

/** Known Vietnam + common international 3-letter airport IATA codes. */
export const AIRPORT_CODES = new Set([
  'han', 'sgn', 'dad', 'cxr', 'pqc', 'hph', 'vdo', 'vii', 'thd', 'hui', 'pxu',
  'bmv', 'uih', 'tbb', 'dli', 'vca', 'vcs', 'vkg', 'cah', 'din', 'vdh', 'vcl',
  'sin', 'bkk', 'dmk', 'kul', 'icn', 'gmp', 'pus', 'cju', 'nrt', 'hnd', 'kix',
  'ngo', 'fuk', 'tpe', 'khh', 'hkg', 'mfm', 'pek', 'pkx', 'pvg', 'sha', 'can',
  'szx', 'cdg', 'lhr', 'fra', 'ams', 'syd', 'mel', 'bne', 'lax', 'sfo', 'jfk',
  'doh', 'dxb', 'auh', 'ist', 'mnl', 'cgk', 'dps', 'rep', 'pnh', 'vte', 'lpq',
  'rgn', 'del', 'bom', 'tpa', 'yvr', 'yyz',
]);

/** Field-label words that introduce passenger attributes (never part of a name). */
export const NAME_LABEL_WORDS = new Set([
  'ten', 'fullname', 'name', 'pax', 'khach', 'hk', 'hanhkhach', 'hoten', 'surname', 'givenname',
]);

export const DOB_LABEL_WORDS = new Set([
  'dob', 'birth', 'birthday', 'born', 'ngaysinh', 'sinh', 'sn', 'ns', 'namsinh', 'bday',
]);

export const DOC_LABEL_WORDS = new Set([
  'cccd', 'cmnd', 'cmt', 'cc', 'ccdc', 'id', 'idcard', 'idno', 'so', 'hc', 'pp',
  'passport', 'hochieu', 'doc', 'docs', 'giayto', 'shc', 'socc', 'socccd', 'socmnd',
]);

export const GENDER_LABEL_WORDS = new Set([
  'gt', 'gioitinh', 'gender', 'sex', 'sx',
]);

export const PHONE_LABEL_WORDS = new Set([
  'sdt', 'dt', 'tel', 'phone', 'hotline', 'call', 'lh', 'lienhe', 'zalo', 'mob', 'mobile', 'sodienthoai',
]);

export const FLIGHT_LABEL_WORDS = new Set([
  'chuyen', 'chuyenbay', 'flight', 'flt', 'bay', 'di', 've', 'khoihanh', 'xuatphat', 'ngaybay', 'ngaydi', 'ngayve', 'chang', 'pnr', 'code', 'datve', 'booking', 'madatcho',
]);

export const EXPIRY_LABEL_WORDS = new Set([
  'hethan', 'han', 'exp', 'expiry', 'expired', 'ngaycap', 'cap', 'issued', 'issue', 'hieuluc', 'gtdd',
]);

export const NOISE_NON_NAME_WORDS = new Set([
  'dat', 'book', 'booking', 'giup', 'cho', 'voi', 'va', 'cung', 'nha', 'nhe', 'a', 'ah',
  'em', 'anh', 'chi', 'chao', 'hi', 'hello', 'dear', 'gui', 'ds', 'danhsach', 'list',
  'xuat', 've', 'hang', 'khong', 'cong', 'ty', 'cty', 'bên', 'ben', 'khachhang', 'nguoi',
  'lon', 'tre', 'so', 'sinh', 'be', 'tuoi', 'tong', 'cong', 'cam', 'on', 'thanks', 'thank',
  'tks', 'ok', 'oke', 'okay', 'check', 'gia', 'tien', 'dong', 'vnd', 'k', 'tr', 'trieu',
  'kg', 'hanhly', 'ky', 'gui', 'xach', 'tay', 'ghe', 'seat', 'suat', 'an', 'meal', 'info',
  'thongtin', 'can', 'muon', 'nho', 'add', 'them', 'sua', 'doi', 'huy', 'ngay', 'thang', 'nam',
  'gio', 'phut', 'sang', 'chieu', 'toi', 'dem', 'nay', 'mai', 'kia', 'di', 've', 'khu', 'hoi',
  'mot', 'chieu', 'duoi', 'tren', 'la', 'cua', 'minh', 'ban', 'toi', 'chung', 'ta', 'cac', 'nhung',
  'so', 'dien', 'thoai', 'email', 'mail', 'gmail', 'dia', 'chi', 'no', 'stt', 'mr', 'mrs', 'ms',
  'mstr', 'miss', 'dr', 'prof', 'nam', 'nu', 'male', 'female', 'adt', 'chd', 'inf', 'adult',
  'child', 'infant', 'hn', 'hcm', 'sg', 'dn', 'da', 'nang', 'ha', 'noi', 'sai', 'gon', 'nha',
  'trang', 'phu', 'quoc', 'quang', 'binh', 'hue', 'vinh', 'hai', 'phong', 'can', 'tho',
]);

export const VIETNAMESE_MONTH_WORD = 'thang';
export const VIETNAMESE_YEAR_WORD = 'nam';
export const VIETNAMESE_DAY_WORD = 'ngay';
