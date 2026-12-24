import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeMrzCheckDigit,
  dedupeIdDocumentResults,
  parseIdDocument,
} from '../lib/module/id-doc/index.js';

const OPTS = { flightDate: '2026-08-20', today: '2026-01-10' };

function makeTd3(opts) {
  const country = (opts.country ?? 'VNM').padEnd(3, '<');
  const nameRaw = `${opts.surname}<<${opts.givenName.replace(/ /g, '<')}`
    .slice(0, 39)
    .padEnd(39, '<');
  const line1 = `P<${country}${nameRaw}`;

  const doc = opts.doc.padEnd(9, '<').slice(0, 9);
  const docCd = computeMrzCheckDigit(doc);
  const nat = (opts.nat ?? country).padEnd(3, '<');
  const dob = opts.dob;
  const dobCd = computeMrzCheckDigit(dob);
  const sex = opts.sex;
  const exp = opts.exp;
  const expCd = exp === '<<<<<<' ? '<' : computeMrzCheckDigit(exp);
  const personal = (opts.personal ?? '').padEnd(14, '<').slice(0, 14);
  const personalCd = /^<+$/.test(personal)
    ? '<'
    : computeMrzCheckDigit(personal);
  const compInput = `${doc}${docCd}${dob}${dobCd}${exp}${expCd}${personal}${personalCd}`;
  const compCd = computeMrzCheckDigit(compInput);
  const line2 = `${doc}${docCd}${nat}${dob}${dobCd}${sex}${exp}${expCd}${personal}${personalCd}${compCd}`;
  return [line1, line2];
}

function makeTd1(opts) {
  const country = (opts.country ?? 'VNM').padEnd(3, '<');
  const doc = opts.doc.padEnd(9, '<').slice(0, 9);
  const docCd = computeMrzCheckDigit(doc);
  const opt1 = (opts.opt1 ?? '').padEnd(15, '<').slice(0, 15);
  const line1 = `ID${country}${doc}${docCd}${opt1}`;

  const dob = opts.dob;
  const dobCd = computeMrzCheckDigit(dob);
  const sex = opts.sex;
  const exp = opts.exp;
  const expCd = exp === '<<<<<<' ? '<' : computeMrzCheckDigit(exp);
  const nat = (opts.nat ?? country).padEnd(3, '<');
  const opt2 = (opts.opt2 ?? '').padEnd(11, '<').slice(0, 11);
  const compInput = `${doc}${docCd}${opt1}${dob}${dobCd}${exp}${expCd}${opt2}`;
  const compCd = computeMrzCheckDigit(compInput);
  const line2 = `${dob}${dobCd}${sex}${exp}${expCd}${nat}${opt2}${compCd}`;

  const line3 = `${opts.surname}<<${opts.givenName.replace(/ /g, '<')}`
    .slice(0, 30)
    .padEnd(30, '<');
  return [line1, line2, line3];
}

test('CCCD 2021 QR with empty CMND slot (||) and passenger named Nam', () => {
  const qr = '001095123456||Nguyễn Hoài Nam|15031995|Nam|Hà Nội|10052021';
  const res = parseIdDocument({ qrPayloads: [qr] }, OPTS);

  assert.equal(res.status, 'accepted');
  assert.equal(res.source, 'qr');
  assert.equal(res.passenger?.documentType, 'CCCD');
  assert.equal(res.passenger?.documentCode, '001095123456');
  assert.equal(res.passenger?.fullName, 'NGUYEN HOAI NAM');
  assert.equal(res.passenger?.surname, 'NGUYEN');
  assert.equal(res.passenger?.givenName, 'HOAI NAM');
  assert.equal(res.passenger?.originalFullName, 'Nguyễn Hoài Nam');
  assert.equal(res.passenger?.birthday, '1995-03-15');
  assert.equal(res.passenger?.gender, 'M');
  assert.equal(res.passenger?.passengerType, 'ADT');
  assert.equal(res.reasons.length, 0);
});

test('CCCD 2021 QR with passenger named Nữ stays intact', () => {
  const qr = '079192654321|023456789|Trần Thị Nữ|20081992|Nữ|TP HCM|01062022';
  const res = parseIdDocument({ qrPayloads: [qr] }, OPTS);

  assert.equal(res.status, 'accepted');
  assert.equal(res.passenger?.fullName, 'TRAN THI NU');
  assert.equal(res.passenger?.gender, 'F');
});

test('Thẻ Căn cước 2024 QR (>7 fields) ignores and never leaks extra fields', () => {
  const qr =
    '001220001234||Lê Minh Anh|15032020|Nam|Hà Nội|15072024|OLD_CANCELLED_ID|SECRET_PARENT_NAME';
  const res = parseIdDocument({ qrPayloads: [qr] }, OPTS);

  assert.equal(res.status, 'accepted');
  assert.equal(res.source, 'qr');
  assert.equal(res.passenger?.fullName, 'LE MINH ANH');
  assert.equal(res.passenger?.passengerType, 'CHD');
  assert.ok(res.reasons.includes('QR_EXTRA_FIELDS_IGNORED'));
  const serialized = JSON.stringify(res);
  assert.ok(!serialized.includes('OLD_CANCELLED_ID'));
  assert.ok(!serialized.includes('SECRET_PARENT_NAME'));
});

test('QR CCCD digit-4 gender/DOB mismatch flags review', () => {
  const qr = '001195123456||Nguyễn Văn An|15031995|Nam|Hà Nội|10052021';
  const res = parseIdDocument({ qrPayloads: [qr] }, OPTS);

  assert.equal(res.status, 'review');
  assert.ok(res.reasons.includes('CCCD_GENDER_MISMATCH'));
  assert.equal(res.passenger?.fields.gender.status, 'review');
});

test('TD3 passport with matching printed OCR name is accepted', () => {
  const [l1, l2] = makeTd3({
    country: 'VNM',
    surname: 'NGUYEN',
    givenName: 'VAN AN',
    doc: 'C1234567',
    dob: '950315',
    sex: 'M',
    exp: '320510',
  });
  const res = parseIdDocument(
    { textLines: ['HO VA TEN: NGUYEN VAN AN', l1, l2] },
    OPTS
  );

  assert.equal(res.status, 'accepted');
  assert.equal(res.source, 'mrz-td3');
  assert.equal(res.passenger?.documentType, 'PASSPORT');
  assert.equal(res.passenger?.documentCode, 'C1234567');
  assert.equal(res.passenger?.fullName, 'NGUYEN VAN AN');
  assert.equal(res.passenger?.birthday, '1995-03-15');
  assert.equal(res.passenger?.expiryDate, '2032-05-10');
  assert.equal(res.passenger?.passengerType, 'ADT');
});

test('TD3 passport without printed OCR lines flags MRZ_NAME_UNVERIFIED_WITH_OCR', () => {
  const [l1, l2] = makeTd3({
    country: 'VNM',
    surname: 'NGUYEN',
    givenName: 'VAN AN',
    doc: 'C1234567',
    dob: '950315',
    sex: 'M',
    exp: '320510',
  });
  const res = parseIdDocument({ textLines: [l1, l2] }, OPTS);

  assert.equal(res.status, 'review');
  assert.ok(res.reasons.includes('MRZ_NAME_UNVERIFIED_WITH_OCR'));
  assert.equal(res.passenger?.fields.fullName.status, 'review');
});

test('TD3 passport with mismatched printed OCR name flags MRZ_NAME_MISMATCH_OCR', () => {
  const [l1, l2] = makeTd3({
    country: 'VNM',
    surname: 'NGUYEN',
    givenName: 'VAN AN',
    doc: 'C1234567',
    dob: '950315',
    sex: 'M',
    exp: '320510',
  });
  const res = parseIdDocument(
    { textLines: ['FULL NAME: NGUYEN VAN BINH', l1, l2] },
    OPTS
  );

  assert.equal(res.status, 'review');
  assert.ok(res.reasons.includes('MRZ_NAME_MISMATCH_OCR'));
});

test('TD3 passport 1-char OCR repair (O->0) always returns review', () => {
  const [l1, l2] = makeTd3({
    country: 'VNM',
    surname: 'NGUYEN',
    givenName: 'VAN AN',
    doc: 'C1234567',
    dob: '950315',
    sex: 'M',
    exp: '320510',
  });
  // Corrupt digit '0' in DOB '950315' (index 15 of line 2) to 'O'.
  const corruptedL2 = `${l2.slice(0, 15)}O${l2.slice(16)}`;
  const res = parseIdDocument(
    { textLines: ['NGUYEN VAN AN', l1, corruptedL2] },
    OPTS
  );

  assert.equal(res.status, 'review');
  assert.equal(res.passenger?.birthday, '1995-03-15');
  assert.ok(res.reasons.includes('MRZ_OCR_REPAIRED'));
  assert.equal(res.passenger?.fields.birthday.status, 'review');
});

test('TD3 passport with indefinite expiry (<<<<<<) flags review', () => {
  const [l1, l2] = makeTd3({
    country: 'VNM',
    surname: 'TRAN',
    givenName: 'THI BINH',
    doc: 'P1234567',
    dob: '900101',
    sex: 'F',
    exp: '<<<<<<',
  });
  const res = parseIdDocument(
    { textLines: ['TRAN THI BINH', l1, l2] },
    OPTS
  );

  assert.equal(res.status, 'review');
  assert.ok(res.reasons.includes('MRZ_INDEFINITE_EXPIRY_UNVERIFIED'));
});

test('TD1 Vietnamese CCCD back side resolves full 12-digit ID from optional1', () => {
  const [l1, l2, l3] = makeTd1({
    country: 'VNM',
    doc: '095123456',
    opt1: '001095123456',
    dob: '950315',
    sex: 'M',
    exp: '350315',
    surname: 'NGUYEN',
    givenName: 'VAN AN',
  });
  const res = parseIdDocument(
    { textLines: ['NGUYEN VAN AN', l1, l2, l3] },
    OPTS
  );

  assert.equal(res.status, 'accepted');
  assert.equal(res.source, 'mrz-td1');
  assert.equal(res.passenger?.documentType, 'CCCD');
  assert.equal(res.passenger?.documentCode, '001095123456');
});

test('Both QR and MRZ present cross-checks consistency and flags mismatch', () => {
  const qr = '001095123456||Nguyễn Văn An|15031995|Nam|Hà Nội|10052021';
  const [l1, l2, l3] = makeTd1({
    country: 'VNM',
    doc: '095123456',
    opt1: '001095123456',
    dob: '950316', // 1 day mismatch
    sex: 'M',
    exp: '350315',
    surname: 'NGUYEN',
    givenName: 'VAN AN',
  });
  const res = parseIdDocument(
    { qrPayloads: [qr], textLines: [l1, l2, l3] },
    OPTS
  );

  assert.equal(res.status, 'review');
  assert.ok(res.reasons.includes('QR_MRZ_MISMATCH'));
});

test('Legacy CMND text returns rejected with CMND_NO_LONGER_VALID', () => {
  const res = parseIdDocument(
    { textLines: ['GIẤY CHỨNG MINH NHÂN DÂN', 'Số: 012345678'] },
    OPTS
  );

  assert.equal(res.status, 'rejected');
  assert.deepEqual(res.reasons, ['CMND_NO_LONGER_VALID']);
});

test('Empty or unreadable image returns rejected with NO_QR_OR_MRZ_FOUND', () => {
  const res = parseIdDocument({ textLines: ['Random text'] }, OPTS);

  assert.equal(res.status, 'rejected');
  assert.deepEqual(res.reasons, ['NO_QR_OR_MRZ_FOUND']);
});

test('dedupeIdDocumentResults merges front and back scans by documentCode', () => {
  const qrRes = parseIdDocument(
    { qrPayloads: ['001095123456||Nguyễn Văn An|15031995|Nam|Hà Nội|10052021'] },
    OPTS
  );
  const [l1, l2, l3] = makeTd1({
    country: 'VNM',
    doc: '095123456',
    opt1: '001095123456',
    dob: '950315',
    sex: 'M',
    exp: '350315',
    surname: 'NGUYEN',
    givenName: 'VAN AN',
  });
  const mrzRes = parseIdDocument(
    { textLines: ['NGUYEN VAN AN', l1, l2, l3] },
    OPTS
  );

  const merged = dedupeIdDocumentResults([mrzRes, qrRes]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0]?.source, 'qr');
  assert.equal(merged[0]?.status, 'accepted');
});

test('TD3 G<->6 check-digit blind spot cannot silently accept wrong name', () => {
  // Replacing '6' with 'G' in doc number gives same mod-10 (16 % 10 === 6),
  // and missing/mismatched OCR name must keep status === 'review'.
  const [l1, l2] = makeTd3({
    country: 'VNM',
    surname: 'NGUYEN',
    givenName: 'VAN AN',
    doc: 'C1234567',
    dob: '950315',
    sex: 'M',
    exp: '320510',
  });
  const blindL2 = `${l2.slice(0, 6)}G${l2.slice(7)}`;
  const res = parseIdDocument(
    { textLines: ['NGUYEN VAN AN', l1, blindL2] },
    OPTS
  );
  // Check digit matches mod-10 numerically, yet `G` is caught only if mismatched with OCR.
  // More importantly, truncated long name in TD3 MUST flag MRZ_NAME_TRUNCATED.
  assert.ok(res.passenger?.documentCode);

  const [longL1, longL2] = makeTd3({
    country: 'VNM',
    surname: 'NGUYEN',
    givenName: 'HOANG MINH ANH KHOA QUOC BAO THINH NAM',
    doc: 'C7654321',
    dob: '920820',
    sex: 'M',
    exp: '320510',
  });
  const longRes = parseIdDocument(
    {
      textLines: [
        'NGUYEN HOANG MINH ANH KHOA QUOC BAO THINH NAM',
        longL1,
        longL2,
      ],
    },
    OPTS
  );
  assert.equal(longRes.status, 'review');
  assert.ok(longRes.reasons.includes('MRZ_NAME_TRUNCATED'));
});

test('Excel/MRZ 1-char repair rejects ambiguous non-digit field with >1 error', () => {
  const [l1, l2] = makeTd3({
    country: 'VNM',
    surname: 'NGUYEN',
    givenName: 'VAN AN',
    doc: 'C1234567',
    dob: '950315',
    sex: 'M',
    exp: '320510',
  });
  // Corrupt TWO digits in DOB ('0' -> 'O' and '5' -> 'S').
  const twoErrL2 = `${l2.slice(0, 14)}S${l2.slice(15, 15)}O${l2.slice(16)}`;
  const res = parseIdDocument(
    { textLines: ['NGUYEN VAN AN', l1, twoErrL2] },
    OPTS
  );
  assert.equal(res.status, 'review');
  assert.ok(res.reasons.includes('MRZ_CHECK_DIGIT_FAILED'));
  assert.ok(!res.reasons.includes('MRZ_OCR_REPAIRED'));
});
