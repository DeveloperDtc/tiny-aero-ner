/**
 * Self-contained Node 24 runnable wrapper around the exact frozen LBA baseline logic
 * in `baseline/legacy-utils.ts` (replaces `@features/flight/constants` enum imports
 * with plain `as const` objects matching LBA values verbatim).
 */

const Gender = { FEMALE: 0, MALE: 1 } as const;
const Identify = { I: 'I', P: 'P' } as const;
const PassengerType = { ADT: 'ADT', CHD: 'CHD', INF: 'INF' } as const;

type Gender = (typeof Gender)[keyof typeof Gender];
type Identify = (typeof Identify)[keyof typeof Identify];
type PassengerType = (typeof PassengerType)[keyof typeof PassengerType];

export interface LegacyPassenger {
  fullName?: string;
  surname?: string;
  givenName?: string;
  birthday?: string;
  gender?: Gender;
  type?: PassengerType;
  documentCode?: string;
  documentType?: Identify;
}

const parseGender = (genderStr: string | null): { gender: Gender; type: PassengerType } | null => {
  if (!genderStr) return null;
  switch (genderStr.toLowerCase()) {
    case 'mr': return { gender: Gender.MALE, type: PassengerType.ADT };
    case 'mstr': return { gender: Gender.MALE, type: PassengerType.CHD };
    case 'ms': return { gender: Gender.FEMALE, type: PassengerType.ADT };
    case 'miss': return { gender: Gender.FEMALE, type: PassengerType.CHD };
    default: return null;
  }
};

const parseDob = (dobStr: string | null): string | undefined => {
  if (!dobStr) return undefined;
  const match = dobStr.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!match) return undefined;
  const [, day, month, year] = match;
  const date = new Date(`${year}-${month}-${day}`);
  if (isNaN(date.getTime())) return undefined;
  if (date.getFullYear() !== parseInt(year)) return undefined;
  if (date.getMonth() + 1 !== parseInt(month)) return undefined;
  if (date.getDate() !== parseInt(day)) return undefined;
  return date.toISOString();
};

const parseCCCD = (input: string, hasBirthday: boolean): { code?: string; type?: Identify } => {
  const cccdMatch = input.match(/\b(\d{8,})\b/);
  if (cccdMatch) return { code: cccdMatch[1], type: Identify.I };
  const standaloneNumberMatch = input.match(/\b(\d{3,})\b/);
  if (standaloneNumberMatch) return { code: standaloneNumberMatch[1], type: Identify.I };
  if (hasBirthday) {
    const twoDigitMatch = input.match(/\b(\d{2})\b/);
    if (twoDigitMatch) return { code: twoDigitMatch[1], type: Identify.I };
  }
  return {};
};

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
}): { code?: string; type?: Identify } => {
  const allMatches = Array.from(input.matchAll(/\b(P[A-Z0-9]+)\b/gi));
  if (allMatches.length > 0) {
    if (hasGender || hasBirthday) {
      const lastMatch = allMatches[allMatches.length - 1];
      const [, passportWord] = lastMatch;
      const hasNumber = /\d/.test(passportWord);
      if (textBeforePassport !== '' || hasNumber) {
        return { code: passportWord.substring(1), type: Identify.P };
      }
    } else {
      const matchWithNumber = allMatches.find(m => /\d/.test(m[1]));
      if (matchWithNumber) {
        return { code: matchWithNumber[1].substring(1), type: Identify.P };
      }
    }
  }
  return parseCCCD(input, hasBirthday);
};

const parseFullName = (nameStr: string): { fullName?: string; surname?: string; givenName?: string } => {
  const trimmed = nameStr.trim();
  if (trimmed.includes('/')) {
    const parts = trimmed.split('/').map(p => p.trim()).filter(p => p);
    if (parts.length >= 2) return { surname: parts[0], givenName: parts.slice(1).join(' ') };
  }
  return { fullName: trimmed };
};

const parseLine = (line: string): LegacyPassenger | null => {
  const trimmed = line.trim();
  if (!trimmed) return null;
  let remaining = trimmed;

  const genderMatch = remaining.match(/\b(mr|mstr|ms|miss)\b/i);
  const genderInfo = genderMatch ? parseGender(genderMatch[1]) : null;
  const hasGender = !!genderInfo;
  if (genderMatch) remaining = remaining.replace(/\b(mr|mstr|ms|miss)\b/gi, '').trim();

  const dobMatch = remaining.match(/\b(\d{2}\/\d{2}\/\d{4})\b/);
  const birthday = dobMatch ? parseDob(dobMatch[1]) : undefined;
  const hasBirthday = !!birthday;
  if (dobMatch) remaining = remaining.replace(/\b\d{2}\/\d{2}\/\d{4}\b/, '').trim();

  remaining = remaining.replace(/\b\d{1,2}\/\d{1,2}\/\d{2}\b/g, '').trim();
  remaining = remaining.replace(/\b\d{1,2}\/\d{1,2}\b/g, '').trim();

  const invalidDob6 = remaining.match(/\b(\d{6})\b/);
  if (invalidDob6) {
    const [, six] = invalidDob6;
    const day = parseInt(six.substring(0, 2));
    const month = parseInt(six.substring(2, 4));
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
      const after = remaining.substring(invalidDob6.index! + invalidDob6[0].length).trim();
      if (/\b\d{8,}\b/.test(after) || /\bP[A-Z0-9]+\b/i.test(after)) {
        remaining = remaining.replace(new RegExp(`\\b${six}\\b`), '').trim();
      }
    }
  }

  const invalidDob8 = remaining.match(/\b(\d{8})\b/);
  if (invalidDob8) {
    const [, eight] = invalidDob8;
    const day = parseInt(eight.substring(0, 2));
    const month = parseInt(eight.substring(2, 4));
    const year = parseInt(eight.substring(4, 8));
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12 && year >= 1900 && year <= 2100) {
      const after = remaining.substring(invalidDob8.index! + invalidDob8[0].length).trim();
      if (/\b\d{8,}\b/.test(after) || /\bP[A-Z0-9]+\b/i.test(after)) {
        remaining = remaining.replace(new RegExp(`\\b${eight}\\b`), '').trim();
      }
    }
  }

  let passportMatch: RegExpMatchArray | null = null;
  if (hasGender || hasBirthday) {
    const allMatches = Array.from(remaining.matchAll(/\b(P[A-Z0-9]+)\b/gi));
    if (allMatches.length > 0) passportMatch = allMatches[allMatches.length - 1];
  } else {
    passportMatch = remaining.match(/\b(P[A-Z0-9]+)\b/i);
  }
  let textBeforePassport = '';
  if (passportMatch && passportMatch.index !== undefined) {
    textBeforePassport = remaining.substring(0, passportMatch.index).trim();
  }
  const document = parseDocument({ input: remaining, hasBirthday, hasGender, textBeforePassport });
  if (document.code) {
    if (document.type === Identify.P) {
      remaining = remaining.replace(new RegExp(`\\bP${document.code}\\b`, 'i'), '').trim();
    } else if (document.code.length >= 8) {
      remaining = remaining.replace(/\b\d{8,}\b/, '').trim();
    } else if (document.code.length >= 3) {
      remaining = remaining.replace(/\b\d{3,}\b/, '').trim();
    } else {
      remaining = remaining.replace(/\b\d{2}\b/, '').trim();
    }
  }

  remaining = remaining.replace(/\b\d{3,7}\b/g, '').trim();
  if (!birthday) remaining = remaining.replace(/\b\d{1,2}\b/g, '').trim();

  const nameInfo = parseFullName(remaining);
  if (!nameInfo.fullName && (!nameInfo.surname || !nameInfo.givenName)) return null;

  const result: LegacyPassenger = {};
  if (nameInfo.fullName) result.fullName = nameInfo.fullName;
  else {
    if (nameInfo.surname) result.surname = nameInfo.surname;
    if (nameInfo.givenName) result.givenName = nameInfo.givenName;
  }
  if (genderInfo) {
    result.gender = genderInfo.gender;
    result.type = genderInfo.type;
  }
  if (birthday) result.birthday = birthday;
  if (document.code) {
    result.documentCode = document.code;
    result.documentType = document.type;
  }
  return result;
};

export const processString = (strInput: string): Array<LegacyPassenger> => {
  const result: Array<LegacyPassenger> = [];
  for (const line of strInput.split('\n')) {
    const parsed = parseLine(line);
    if (parsed) result.push(parsed);
  }
  return result;
};
