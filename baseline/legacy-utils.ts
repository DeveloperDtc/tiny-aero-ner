import {
  Gender,
  Identify,
  PassengerType,
} from '@features/flight/constants';
import { Document, Passenger, QuickInputPassengerInfo } from '../../types';

// Map giới tính sang gender và type
const parseGender = (
  genderStr: string | null,
): { gender: Gender; type: PassengerType } | null => {
  if (!genderStr) return null;

  const normalized = genderStr.toLowerCase();
  switch (normalized) {
    case 'mr':
      return { gender: Gender.MALE, type: PassengerType.ADT };
    case 'mstr':
      return { gender: Gender.MALE, type: PassengerType.CHD };
    case 'ms':
      return { gender: Gender.FEMALE, type: PassengerType.ADT };
    case 'miss':
      return { gender: Gender.FEMALE, type: PassengerType.CHD };
    default:
      return null;
  }
};

// Parse ngày sinh DD/MM/yyyy
const parseDob = (dobStr: string | null): string | undefined => {
  if (!dobStr) return undefined;

  const match = dobStr.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!match) return undefined;

  const [, day, month, year] = match;
  const date = new Date(`${year}-${month}-${day}`);

  // Validate date
  if (isNaN(date.getTime())) return undefined;
  if (date.getFullYear() !== parseInt(year)) return undefined;
  if (date.getMonth() + 1 !== parseInt(month)) return undefined;
  if (date.getDate() !== parseInt(day)) return undefined;

  return date.toISOString();
};

// Helper function để parse CCCD
const parseCCCD = (
  input: string,
  hasBirthday: boolean,
): {
  code?: string;
  type?: Identify;
} => {
  // Thử match CCCD (toàn số, ít nhất 8 chữ số)
  const cccdMatch = input.match(/\b(\d{8,})\b/);
  if (cccdMatch) {
    return {
      code: cccdMatch[1],
      type: Identify.I,
    };
  }

  // Thử match số đơn lẻ 3+ chữ số (có thể là CCCD ngắn)
  const standaloneNumberMatch = input.match(/\b(\d{3,})\b/);
  if (standaloneNumberMatch) {
    return {
      code: standaloneNumberMatch[1],
      type: Identify.I,
    };
  }

  // Nếu có birthday, số 2 chữ số đơn lẻ có thể là CCCD
  if (hasBirthday) {
    const twoDigitMatch = input.match(/\b(\d{2})\b/);
    if (twoDigitMatch) {
      return {
        code: twoDigitMatch[1],
        type: Identify.I,
      };
    }
  }

  return {};
};

// Parse CCCD hoặc Hộ chiếu
const parseDocument = ({
  input,
  hasBirthday,
  hasGender,
  textBeforePassport,
}: {
  input: string;
  hasBirthday: boolean;
  hasGender: boolean;
  textBeforePassport: string;
}): {
  code?: string;
  type?: Identify;
} => {
  // Tìm tất cả các từ bắt đầu bằng P
  const allMatches = Array.from(input.matchAll(/\b(P[A-Z0-9]+)\b/gi));

  if (allMatches.length > 0) {
    if (hasGender || hasBirthday) {
      // Tìm từ P cuối cùng (sau gender/dob)
      const lastMatch = allMatches[allMatches.length - 1];
      const [, passportWord] = lastMatch;
      const hasNumber = /\d/.test(passportWord);

      if (textBeforePassport !== '' || hasNumber) {
        return {
          code: passportWord.substring(1),
          type: Identify.P,
        };
      }
    } else {
      // Khi không có gender/dob, tìm từ P có chứa số (ví dụ P987654321, P123)
      const matchWithNumber = allMatches.find(m => /\d/.test(m[1]));
      if (matchWithNumber) {
        return {
          code: matchWithNumber[1].substring(1),
          type: Identify.P,
        };
      }
    }
  }

  // Không có từ bắt đầu bằng P là Passport, tiếp tục parse CCCD
  return parseCCCD(input, hasBirthday);
};

// Parse họ tên (có thể có dấu / để phân cách họ/tên)
const parseFullName = (
  nameStr: string,
): {
  fullName?: string;
  surname?: string;
  givenName?: string;
} => {
  const trimmed = nameStr.trim();

  // Kiểm tra nếu có dấu / để phân cách họ/tên
  if (trimmed.includes('/')) {
    const parts = trimmed
      .split('/')
      .map(p => p.trim())
      .filter(p => p);
    if (parts.length >= 2) {
      return {
        surname: parts[0],
        givenName: parts.slice(1).join(' '),
      };
    }
  }

  // Nếu không có dấu /, coi toàn bộ là fullName
  return {
    fullName: trimmed,
  };
};

// Parse một dòng thành thông tin passenger
const parseLine = (line: string): QuickInputPassengerInfo | null => {
  const trimmed = line.trim();
  if (!trimmed) return null; // Bỏ qua dòng trống

  let remaining = trimmed;

  // 1. Extract giới tính (nếu có)
  const genderMatch = remaining.match(/\b(mr|mstr|ms|miss)\b/i);
  const genderInfo = genderMatch ? parseGender(genderMatch[1]) : null;
  const hasGender = !!genderInfo;
  if (genderMatch) {
    remaining = remaining.replace(/\b(mr|mstr|ms|miss)\b/gi, '').trim();
  }

  // 2. Extract ngày sinh (nếu có) - chỉ match DD/MM/yyyy
  const dobMatch = remaining.match(/\b(\d{2}\/\d{2}\/\d{4})\b/);
  const birthday = dobMatch ? parseDob(dobMatch[1]) : undefined;
  const hasBirthday = !!birthday;
  if (dobMatch) {
    remaining = remaining.replace(/\b\d{2}\/\d{2}\/\d{4}\b/, '').trim();
  }

  // 3. Clean remaining: loại bỏ các pattern date không hợp lệ trước khi parse document
  // - Loại bỏ pattern date không hợp lệ (DD/MM không có năm, hoặc DD/MM/yy với năm 2 chữ số)
  // Match DD/MM/yy (năm 2 chữ số) và remove
  remaining = remaining.replace(/\b\d{1,2}\/\d{1,2}\/\d{2}\b/g, '').trim();
  // Match DD/MM (không có năm) và remove
  remaining = remaining.replace(/\b\d{1,2}\/\d{1,2}\b/g, '').trim();

  // 3.1. Loại bỏ pattern birthday sai format (số liền nhau có thể là DDMM, DDMMYY, DDMMYYYY)
  // Chỉ bỏ qua nếu phía sau có số >= 8 digits hoặc Passport
  // Nếu không có → số đó có thể là CCCD, giữ lại để parse document

  // Check pattern 6 digits (DDMMYY)
  const invalidDob6DigitsMatch = remaining.match(/\b(\d{6})\b/);
  if (invalidDob6DigitsMatch) {
    const [, sixDigits] = invalidDob6DigitsMatch;
    const day = parseInt(sixDigits.substring(0, 2));
    const month = parseInt(sixDigits.substring(2, 4));

    // Kiểm tra xem có phải là pattern date không hợp lệ không
    // (DD <= 31, MM <= 12, YY là năm hợp lệ)
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
      // Check xem phía sau có số >= 8 digits hoặc Passport không
      const afterSixDigits = remaining
        .substring(
          invalidDob6DigitsMatch.index! + invalidDob6DigitsMatch[0].length,
        )
        .trim();

      const hasLongNumberAfter = /\b\d{8,}\b/.test(afterSixDigits);
      const hasPassportAfter = /\bP[A-Z0-9]+\b/i.test(afterSixDigits);

      // Chỉ bỏ qua 6 digits nếu phía sau có số >= 8 digits hoặc Passport
      if (hasLongNumberAfter || hasPassportAfter) {
        // Đây là birthday sai format (DDMMYY) → bỏ qua
        remaining = remaining
          .replace(new RegExp(`\\b${sixDigits}\\b`), '')
          .trim();
      }
    }
  }

  // Check pattern 8 digits (DDMMYYYY)
  const invalidDob8DigitsMatch = remaining.match(/\b(\d{8})\b/);
  if (invalidDob8DigitsMatch) {
    const [, eightDigits] = invalidDob8DigitsMatch;
    const day = parseInt(eightDigits.substring(0, 2));
    const month = parseInt(eightDigits.substring(2, 4));
    const year = parseInt(eightDigits.substring(4, 8));

    // Kiểm tra xem có phải là pattern date không hợp lệ không
    // (DD <= 31, MM <= 12, YYYY là năm hợp lệ)
    if (
      day >= 1 &&
      day <= 31 &&
      month >= 1 &&
      month <= 12 &&
      year >= 1900 &&
      year <= 2100
    ) {
      // Check xem phía sau có số >= 8 digits hoặc Passport không
      const afterEightDigits = remaining
        .substring(
          invalidDob8DigitsMatch.index! + invalidDob8DigitsMatch[0].length,
        )
        .trim();

      // Check xem có số >= 8 digits hoặc Passport phía sau không
      const hasLongNumberAfter = /\b\d{8,}\b/.test(afterEightDigits);
      const hasPassportAfter = /\bP[A-Z0-9]+\b/i.test(afterEightDigits);

      // Chỉ bỏ qua 8 digits nếu phía sau có số >= 8 digits hoặc Passport
      if (hasLongNumberAfter || hasPassportAfter) {
        // Đây là birthday sai format (DDMMYYYY) → bỏ qua
        remaining = remaining
          .replace(new RegExp(`\\b${eightDigits}\\b`), '')
          .trim();
      }
      // Nếu không có → 8 digits đó là CCCD, giữ lại để parse document
    }
  }

  // 4. Extract CCCD hoặc Hộ chiếu (nếu có)
  // Lấy phần text trước từ P (nếu có) để kiểm tra context
  // Nếu có gender/dob, tìm từ P cuối cùng (sau gender/dob)
  // Nếu không có, tìm từ P đầu tiên
  let passportMatch: RegExpMatchArray | null = null;
  if (hasGender || hasBirthday) {
    // Tìm tất cả các từ P, lấy từ cuối cùng
    const allMatches = Array.from(remaining.matchAll(/\b(P[A-Z0-9]+)\b/gi));
    if (allMatches.length > 0) {
      passportMatch = allMatches[allMatches.length - 1];
    }
  } else {
    // Tìm từ P đầu tiên
    passportMatch = remaining.match(/\b(P[A-Z0-9]+)\b/i);
  }
  
  let textBeforePassport = '';
  if (passportMatch && passportMatch.index !== undefined) {
    textBeforePassport = remaining.substring(0, passportMatch.index).trim();
  }
  
  const document = parseDocument({
    input: remaining,
    hasBirthday,
    hasGender,
    textBeforePassport,
  });
  if (document.code) {
    // Remove document từ remaining
    if (document.type === Identify.P && document.code) {
      const passportRegex = new RegExp(`\\bP${document.code}\\b`, 'i');
      remaining = remaining.replace(passportRegex, '').trim();
    } else if (document.code) {
      // Remove CCCD (có thể là 8+ digits, 3+ digits, hoặc 2 digits nếu có birthday)
      if (document.code.length >= 8) {
        remaining = remaining.replace(/\b\d{8,}\b/, '').trim();
      } else if (document.code.length >= 3) {
        remaining = remaining.replace(/\b\d{3,}\b/, '').trim();
      } else {
        // 2 digits CCCD (chỉ khi có birthday)
        remaining = remaining.replace(/\b\d{2}\b/, '').trim();
      }
    }
  }

  // 5. Clean remaining: loại bỏ số còn sót lại (có thể là birthday sai format hoặc số không hợp lệ)
  // - Loại bỏ số 3-7 chữ số (có thể là birthday sai format như DDMM, DDMMYY)
  // - Loại bỏ số 1-2 chữ số (có thể là ngày/tháng không hợp lệ) - chỉ khi không có birthday
  // Tên không được chứa số, nên tất cả số còn sót lại đều phải bỏ qua

  // Loại bỏ số 3-7 chữ số (có thể là birthday sai format)
  remaining = remaining.replace(/\b\d{3,7}\b/g, '').trim();

  // Loại bỏ số 1-2 chữ số (chỉ khi không có birthday)
  if (!birthday) {
    remaining = remaining.replace(/\b\d{1,2}\b/g, '').trim();
  }

  // 6. Phần còn lại là họ tên (bắt buộc)
  const nameInfo = parseFullName(remaining);
  // Họ tên là bắt buộc: phải có fullName hoặc (surname và givenName)
  if (!nameInfo.fullName && (!nameInfo.surname || !nameInfo.givenName)) {
    return null; // Bỏ qua dòng này nếu không có họ tên hợp lệ
  }

  // 6. Build result - CHỈ gán các field khi có giá trị
  const result: QuickInputPassengerInfo = {} as QuickInputPassengerInfo;

  // Nếu có fullName thì gán fullName, nếu không thì gán surname và givenName
  if (nameInfo.fullName) {
    result.fullName = nameInfo.fullName;
  } else {
    if (nameInfo.surname) {
      result.surname = nameInfo.surname;
    }
    if (nameInfo.givenName) {
      result.givenName = nameInfo.givenName;
    }
  }

  // Chỉ thêm gender và type nếu có
  if (genderInfo) {
    result.gender = genderInfo.gender;
    result.type = genderInfo.type;
  }

  // Chỉ thêm birthday nếu có
  if (birthday) {
    result.birthday = birthday;
  }

  // Chỉ thêm code và type nếu có
  if (document.code) {
    result.documentCode = document.code;
    result.documentType = document.type;
  }

  return result as Pick<
    Passenger,
    'fullName' | 'surname' | 'givenName' | 'birthday' | 'gender' | 'type'
  > &
    Pick<Document, 'code' | 'type'>;
};

// Hàm chính: xử lý nhiều dòng, mỗi dòng là một passenger
export const processString = (
  strInput: string,
): Array<QuickInputPassengerInfo> => {
  // Tách input thành các dòng
  const lines = strInput.split('\n');
  const result: Array<QuickInputPassengerInfo> = [];

  // Xử lý từng dòng
  for (const line of lines) {
    const parsed = parseLine(line);
    // Chỉ push vào result nếu parse thành công (có fullName hoặc surname+givenName)
    if (parsed) {
      result.push(parsed);
    }
  }

  return result;
};
