import type { ReasonCode } from '../../../../../src/types.ts';

export const REASON_LABELS: Record<ReasonCode, string> = {
  ASSIGNMENT_AMBIGUOUS: 'Không chắc thông tin này thuộc hành khách nào',
  COLUMN_PASTE_REVIEW:
    'Dữ liệu dạng dán cột (tên riêng, ngày riêng) — cần xác nhận ghép dòng',
  BARE_P_PASSPORT_AMBIGUOUS:
    'Chưa rõ chữ P đầu là tiền tố loại giấy tờ hay số hộ chiếu thật',
  AMBIGUOUS_DATE_ORDER: 'Định dạng ngày/tháng có thể là MM/DD thay vì DD/MM',
  TWO_DIGIT_YEAR: 'Năm sinh chỉ có 2 chữ số — cần xác nhận thế kỷ',
  INCOMPLETE_DOB_YEAR_ONLY:
    'Chỉ có năm sinh, thiếu ngày/tháng (không tự bịa 01/01)',
  INVALID_DOB: 'Ngày sinh không hợp lệ',
  CCCD_DOB_MISMATCH: 'Năm sinh trong số CCCD khác với ngày sinh nhập vào',
  CCCD_GENDER_MISMATCH: 'Giới tính trong số CCCD khác với danh xưng nhập vào',
  CCCD_INFERRED_GENDER:
    'Giới tính suy từ số CCCD, chưa tự điền vì số CCCD đang cần kiểm tra',
  CCCD_UNKNOWN_PROVINCE: 'Mã tỉnh 3 số đầu của CCCD nằm ngoài danh mục 001–096',
  CCCD_LEADING_ZERO_LOST: 'Số có 10–11 chữ số, nghi mất số 0 đầu từ Excel',
  CMND_UNCUED_REVIEW: 'Chuỗi 9 chữ số không có nhãn CMND — cần xác nhận',
  CMND_NO_LONGER_VALID:
    'CMND 9 số đã hết giá trị từ 01/01/2025 — cần CCCD hoặc hộ chiếu',
  UNCUED_PASSPORT_SHORT: 'Số giấy tờ ngắn — cần xác nhận',
  PHONE_REJECTED_AS_DOC: 'Đã loại bỏ số điện thoại khỏi trường giấy tờ',
  FLIGHT_NO_REJECTED: 'Đã loại bỏ mã chuyến bay / ngày bay',
  PAX_TYPE_AGE_MISMATCH:
    'Loại khách (ADT/CHD/INF) lệch với độ tuổi theo ngày bay',
  CHD_OR_INF_AMBIGUOUS:
    'Mstr/Miss không kèm ngày sinh — chưa rõ trẻ em (CHD) hay em bé (INF)',
  SINGLE_WORD_NAME: 'Họ tên chỉ có 1 từ — quy chuẩn yêu cầu tối thiểu 2 từ',
  NAME_ORDER_UNCERTAIN: 'Thứ tự họ/tên nước ngoài chưa chắc chắn',
  GLUED_TITLE: 'Danh xưng dính liền vào tên (vd: ANMR)',
  LOW_CONFIDENCE: 'Độ tin cậy thấp — nên kiểm tra lại',
  UNASSIGNED_TOKENS_DROPPED: 'Có thông tin thừa không gán được cho khách nào',
  DOB_OUT_OF_RANGE: 'Ngày sinh nằm ngoài giới hạn tuổi bay (ADT/CHD/INF)',
  DOC_EXPIRED_OR_EXPIRY_CUE: 'Đã bỏ qua ngày cấp / ngày hết hạn giấy tờ',
  DUPLICATE_PASSENGER_HINT: 'Có thể trùng lặp hành khách',
};

export const UNASSIGNED_KIND_LABELS: Record<string, string> = {
  phone: 'SĐT',
  flight: 'Chuyến bay',
  pnr: 'PNR',
  date_non_dob: 'Ngày bay / hạn',
  noise: 'Khác',
};

export function formatGender(g?: 'M' | 'F' | 0 | 1): string {
  if (g === 'M' || g === 1) return 'Nam (M)';
  if (g === 'F' || g === 0) return 'Nữ (F)';
  return '—';
}

export function formatDocType(t?: 'CCCD' | 'PASSPORT' | 'I' | 'P'): string {
  if (t === 'CCCD' || t === 'I') return 'CCCD/CMND';
  if (t === 'PASSPORT' || t === 'P') return 'Hộ chiếu';
  return '—';
}

export function formatPaxType(t?: 'ADT' | 'CHD' | 'INF'): string {
  if (t === 'ADT') return 'Người lớn (ADT)';
  if (t === 'CHD') return 'Trẻ em (CHD)';
  if (t === 'INF') return 'Em bé (INF)';
  return '—';
}
