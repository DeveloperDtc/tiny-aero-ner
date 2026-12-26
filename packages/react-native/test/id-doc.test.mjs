import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeMrzCheckDigit,
  dedupeIdDocumentResults,
  inspectCccdNumber,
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

test('inspectCccdNumber decodes digits 4-9 so invalid century triggers mismatch', () => {
  const info = inspectCccdNumber('001995123456');
  assert.equal(info.validFormat, true);
  assert.equal(info.gender, 'F');
  assert.equal(info.birthYear, 2395);

  const res = parseIdDocument(
    {
      qrPayloads: [
        '001995123456||Nguyễn Văn An|15031995|Nam|Hà Nội|10052021',
      ],
    },
    OPTS
  );
  assert.equal(res.status, 'review');
  assert.ok(res.reasons.includes('CCCD_DOB_MISMATCH'));
  assert.ok(res.reasons.includes('CCCD_GENDER_MISMATCH'));
});

test('QR CCCD digit-4 gender/DOB mismatch flags review', () => {
  const qr = '001195123456||Nguyễn Văn An|15031995|Nam|Hà Nội|10052021';
  const res = parseIdDocument({ qrPayloads: [qr] }, OPTS);

  assert.equal(res.status, 'review');
  assert.ok(res.reasons.includes('CCCD_GENDER_MISMATCH'));
  assert.equal(res.passenger?.fields.gender.status, 'review');
});

test('gender missing on the document is suggested from the CCCD number, still in review', () => {
  const fromQr = parseIdDocument(
    { qrPayloads: ['092194556677||Phạm Thanh Hoa|14021994||Cần Thơ|10052021'] },
    OPTS
  );
  const fromPrinted = parseIdDocument(
    {
      textLines: [
        'CĂN CƯỚC CÔNG DÂN',
        'Số / No.: 092194556677',
        'Họ và tên / Full name:',
        'PHẠM THANH HOA',
        'Ngày sinh / Date of birth: 14/02/1994',
      ],
    },
    OPTS
  );
  for (const res of [fromQr, fromPrinted]) {
    assert.equal(res.status, 'review');
    assert.equal(res.passenger?.gender, 'F');
    assert.equal(res.passenger?.fields.gender.status, 'review');
  }
});

test('TD3 passport with matching printed OCR name AND doc number is accepted', () => {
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
    {
      textLines: [
        'HO VA TEN: NGUYEN VAN AN',
        'PASSPORT NO: C1234567',
        l1,
        l2,
      ],
    },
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

test('TD3 passport with split Surname/Given names lines matches printed OCR', () => {
  const [l1, l2] = makeTd3({
    country: 'USA',
    surname: "O'CONNOR".replace("'", ''),
    givenName: 'JOHN',
    doc: 'A9876543',
    dob: '900512',
    sex: 'M',
    exp: '340510',
  });
  const res = parseIdDocument(
    {
      textLines: ["SURNAME: O'CONNOR", 'GIVEN NAMES: JOHN', 'A9876543', l1, l2],
    },
    OPTS
  );

  assert.equal(res.status, 'accepted');
  assert.equal(res.passenger?.surname, 'OCONNOR');
  assert.equal(res.passenger?.givenName, 'JOHN');
});

test('TD3 passport tolerates missing trailing < filler on line 1', () => {
  const [l1, l2] = makeTd3({
    country: 'VNM',
    surname: 'NGUYEN',
    givenName: 'VAN AN',
    doc: 'C1234567',
    dob: '950315',
    sex: 'M',
    exp: '320510',
  });
  const shortL1 = l1.slice(0, 42); // dropped 2 trailing '<'
  const res = parseIdDocument(
    { textLines: ['NGUYEN VAN AN', 'C1234567', shortL1, l2] },
    OPTS
  );

  assert.equal(res.status, 'accepted');
  assert.equal(res.passenger?.documentCode, 'C1234567');
});

test('TD3 passport without printed OCR lines flags MRZ_NAME_UNVERIFIED_WITH_OCR and MRZ_DOC_NUMBER_UNVERIFIED', () => {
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
  assert.ok(res.reasons.includes('MRZ_DOC_NUMBER_UNVERIFIED'));
});

test('TD3 passport rejects shortened MRZ name matching longer printed name', () => {
  const [l1, l2] = makeTd3({
    country: 'VNM',
    surname: 'NGUYEN',
    givenName: 'VAN',
    doc: 'C1234567',
    dob: '950315',
    sex: 'M',
    exp: '320510',
  });
  const res = parseIdDocument(
    { textLines: ['NGUYEN VAN AN', 'C1234567', l1, l2] },
    OPTS
  );

  assert.equal(res.status, 'review');
  assert.ok(res.reasons.includes('MRZ_NAME_MISMATCH_OCR'));
});

test('TD3 passport with dropped << separator flags MRZ_NAME_MALFORMED', () => {
  const [l1, l2] = makeTd3({
    country: 'VNM',
    surname: 'NGUYEN',
    givenName: 'VAN AN',
    doc: 'C1234567',
    dob: '950315',
    sex: 'M',
    exp: '320510',
  });
  const badL1 = l1.replace('<<', '<') + '<';
  const res = parseIdDocument(
    { textLines: ['NGUYEN VAN AN', 'C1234567', badL1, l2] },
    OPTS
  );

  assert.equal(res.status, 'review');
  assert.ok(res.reasons.includes('MRZ_NAME_MALFORMED'));
});

test('TD3 passport G<->6 and 1<->L mod-10 blind spots MUST return review', () => {
  const [l1, l2] = makeTd3({
    country: 'VNM',
    surname: 'NGUYEN',
    givenName: 'VAN AN',
    doc: 'C1234567',
    dob: '950315',
    sex: 'M',
    exp: '320510',
  });
  // Replace '6' -> 'G' (16 % 10 === 6) and '1' -> 'L' (21 % 10 === 1).
  const blindG = `${l2.slice(0, 6)}G${l2.slice(7)}`;
  const resG = parseIdDocument(
    { textLines: ['NGUYEN VAN AN', 'C1234567', l1, blindG] },
    OPTS
  );
  assert.equal(resG.status, 'review');
  assert.ok(resG.reasons.includes('MRZ_DOC_NUMBER_UNVERIFIED'));

  const blindL = `${l2.slice(0, 1)}L${l2.slice(2)}`;
  const resL = parseIdDocument(
    { textLines: ['NGUYEN VAN AN', 'C1234567', l1, blindL] },
    OPTS
  );
  assert.equal(resL.status, 'review');
  assert.ok(resL.reasons.includes('MRZ_DOC_NUMBER_UNVERIFIED'));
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
  const corruptedL2 = `${l2.slice(0, 15)}O${l2.slice(16)}`;
  const res = parseIdDocument(
    { textLines: ['NGUYEN VAN AN', 'C1234567', l1, corruptedL2] },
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
    { textLines: ['TRAN THI BINH', 'P1234567', l1, l2] },
    OPTS
  );

  assert.equal(res.status, 'review');
  assert.ok(res.reasons.includes('MRZ_INDEFINITE_EXPIRY_UNVERIFIED'));
});

test('TD1 non-VNM national ID card returns review UNSUPPORTED_DOCUMENT_TYPE', () => {
  const [l1, l2, l3] = makeTd1({
    country: 'DEU',
    doc: 'L01X00T47',
    dob: '900101',
    sex: 'F',
    exp: '320510',
    surname: 'MUSTERMANN',
    givenName: 'ERIKA',
  });
  const res = parseIdDocument(
    { textLines: ['MUSTERMANN ERIKA', l1, l2, l3] },
    OPTS
  );

  assert.equal(res.status, 'review');
  assert.ok(res.reasons.includes('UNSUPPORTED_DOCUMENT_TYPE'));
});

test('TD1 VNM CCCD back side rejects 6->G fallback silently becoming 9-char accepted', () => {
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
  // Replace '6' in line1 doc field (index 13) with 'G'.
  const blindL1 = `${l1.slice(0, 13)}G${l1.slice(14)}`;
  const res = parseIdDocument(
    { textLines: ['NGUYEN VAN AN', blindL1, l2, l3] },
    OPTS
  );
  assert.equal(res.status, 'review');
  assert.ok(res.reasons.includes('MRZ_CHECK_DIGIT_FAILED'));
});

test('Both QR and MRZ with failed MRZ expiry check digit never accept bad expiryDate', () => {
  const qr = '001095123456||Nguyễn Văn An|15031995|Nam|Hà Nội|10052021';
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
  // Corrupt expiry '350315' -> '850315' (fails check digit).
  const badL2 = `${l2.slice(0, 8)}8${l2.slice(9)}`;
  const res = parseIdDocument(
    { qrPayloads: [qr], textLines: [l1, badL2, l3] },
    OPTS
  );

  assert.equal(res.status, 'review');
  assert.ok(res.reasons.includes('MRZ_CHECK_DIGIT_FAILED'));
  assert.equal(res.passenger?.expiryDate, undefined);
});

test('dedupeIdDocumentResults merges clean front QR + back CCCD (no printed name) as accepted with expiryDate', () => {
  const qrRes = {
    ...parseIdDocument(
      {
        qrPayloads: [
          '001095123456||Nguyễn Văn An|15031995|Nam|Hà Nội|10052021',
        ],
      },
      OPTS
    ),
    sourceIndices: [0],
  };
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
  // Real back of CCCD has NO printed passenger name!
  const mrzRes = {
    ...parseIdDocument({ textLines: [l1, l2, l3] }, OPTS),
    sourceIndices: [1],
  };
  assert.equal(mrzRes.status, 'review');

  const merged = dedupeIdDocumentResults([mrzRes, qrRes]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0]?.source, 'qr');
  assert.equal(merged[0]?.status, 'accepted');
  assert.equal(merged[0]?.passenger?.expiryDate, '2035-03-15');
  assert.deepEqual(merged[0]?.sourceIndices, [1, 0]);
});

test('Multiple valid QRs in one photo flag MULTIPLE_DOCUMENTS review', () => {
  const res = parseIdDocument(
    {
      qrPayloads: [
        '001095123456||Nguyễn Văn An|15031995|Nam|Hà Nội|10052021',
        '079192654321||Trần Thị Bình|20081992|Nữ|TP HCM|01062022',
      ],
    },
    OPTS
  );
  assert.equal(res.status, 'review');
  assert.ok(res.reasons.includes('MULTIPLE_DOCUMENTS'));
});

test('Invalid flightDate flags INVALID_FLIGHT_DATE review instead of silent fallback', () => {
  const res = parseIdDocument(
    {
      qrPayloads: ['001095123456||Nguyễn Văn An|15031995|Nam|Hà Nội|10052021'],
    },
    { flightDate: '20/08/2030', today: '2026-01-10' }
  );
  assert.equal(res.status, 'review');
  assert.ok(res.reasons.includes('INVALID_FLIGHT_DATE'));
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

test('CCCD QR exposes issueDate and enriches placeOfOrigin + expiryDate from printed text', () => {
  const res = parseIdDocument(
    {
      qrPayloads: ['001095123456||Nguyễn Văn An|15031995|Nam|Hà Nội|10052021'],
      textLines: [
        'CĂN CƯỚC CÔNG DÂN',
        'Quốc tịch / Nationality: Việt Nam',
        'Quê quán / Place of origin:',
        'Đông Anh, Hà Nội',
        'Nơi thường trú / Place of residence:',
        'Cầu Giấy, Hà Nội',
        'Có giá trị đến: 15/03/2035',
      ],
    },
    OPTS
  );
  assert.equal(res.status, 'accepted');
  assert.equal(res.source, 'qr');
  assert.equal(res.passenger?.nationality, 'VNM');
  assert.equal(res.passenger?.issueDate, '2021-05-10');
  assert.equal(res.passenger?.expiryDate, '2035-03-15');
  assert.equal(res.passenger?.placeOfOrigin, 'Đông Anh, Hà Nội');
  // P0-1: QR fields stay accepted; optional printed OCR enrichments stay review!
  assert.equal(res.passenger?.fields.issueDate.status, 'accepted');
  assert.equal(res.passenger?.fields.expiryDate.status, 'review');
  assert.equal(res.passenger?.fields.placeOfOrigin.status, 'review');
  assert.ok(res.passenger?.fields.expiryDate.reasons.includes('PRINTED_TEXT_FALLBACK'));
  assert.ok(res.passenger?.fields.placeOfOrigin.reasons.includes('PRINTED_TEXT_FALLBACK'));
});

test('P0-1: expired printed expiryDate is flagged review + MRZ_EXPIRED, never accepted', () => {
  const res = parseIdDocument(
    {
      qrPayloads: ['001095123456||Nguyễn Văn An|15031995|Nam|Hà Nội|10052021'],
      textLines: ['Có giá trị đến: 15/03/2020'],
    },
    OPTS
  );
  assert.equal(res.passenger?.expiryDate, '2020-03-15');
  assert.equal(res.passenger?.fields.expiryDate.status, 'review');
  assert.ok(res.passenger?.fields.expiryDate.reasons.includes('MRZ_EXPIRED'));
});

test('P0-2: 2024 front labels (Ngày, tháng, năm sinh / hết hạn) never leak into issueDate', () => {
  const res = parseIdDocument(
    {
      qrPayloads: ['001095123456||Nguyễn Văn An|15031995|Nam|Hà Nội|'],
      textLines: [
        'CĂN CƯỚC',
        'Ngày, tháng, năm sinh / Date of birth: 15/03/1995',
        'Ngày, tháng, năm hết hạn / Date of expiry: 15/03/2035',
        'Ngày cấp',
        'Ngày hết hạn',
        '15/05/2030',
      ],
    },
    OPTS
  );
  assert.equal(res.passenger?.issueDate, undefined);
  assert.equal(res.passenger?.fields.issueDate.status, 'missing');
});

test('P0-3: unkeyed back metadata does NOT merge onto 1 QR + 1 unreadable other card', () => {
  const qrA = {
    ...parseIdDocument(
      {
        qrPayloads: ['001095123456||Nguyễn Văn An|15031995|Nam|Hà Nội|10052021'],
      },
      OPTS
    ),
    sourceIndices: [0],
  };
  const unreadableB = {
    status: 'rejected',
    reasons: ['NO_QR_OR_MRZ_FOUND'],
    sourceIndices: [1],
  };
  const backB = {
    ...parseIdDocument(
      {
        textLines: [
          'Ngày cấp / Date of issue: 15/05/2024',
          'Nơi cấp: Bộ Công an',
          'Có giá trị đến: 01/01/2033',
        ],
      },
      OPTS
    ),
    sourceIndices: [2],
  };
  const merged = dedupeIdDocumentResults([qrA, unreadableB, backB]);
  assert.equal(merged.length, 3);
  assert.equal(merged[0]?.passenger?.issuePlace, undefined);
  assert.equal(merged[0]?.passenger?.expiryDate, undefined);
});

test('P1-2: QR accepted + ocr-text front of same card keeps QR accepted without downgrade', () => {
  const qrA = {
    ...parseIdDocument(
      {
        qrPayloads: ['001095123456||Nguyễn Văn An|15031995|Nam|Hà Nội|10052021'],
      },
      OPTS
    ),
    sourceIndices: [0],
  };
  const ocrFrontA = {
    ...parseIdDocument(
      {
        textLines: [
          'CĂN CƯỚC CÔNG DÂN',
          'Số / No.: 001095123456',
          'Họ và tên / Full name: NGUYỄN VĂN AN',
          'Ngày sinh / Date of birth: 15/03/1995',
          'Giới tính / Sex: Nam',
          'Quốc tịch / Nationality: Việt Nam',
          'Quê quán / Place of origin: Đông Anh, Hà Nội',
        ],
      },
      OPTS
    ),
    sourceIndices: [1],
  };
  const merged = dedupeIdDocumentResults([qrA, ocrFrontA]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0]?.source, 'qr');
  assert.equal(merged[0]?.status, 'accepted');
  assert.equal(merged[0]?.passenger?.fields.fullName.status, 'accepted');
  assert.equal(merged[0]?.passenger?.placeOfOrigin, 'Đông Anh, Hà Nội');
  assert.equal(merged[0]?.passenger?.fields.placeOfOrigin.status, 'review');
});

test('P1-3 & P2-4 & P2-6: nationality typo does not split key, licence rejected, wrapped placeOfOrigin joins', () => {
  const frontTypo = {
    ...parseIdDocument(
      {
        textLines: [
          'CĂN CƯỚC',
          'Số định danh cá nhân / Personal identification number: 001095123456',
          'Họ và tên / Full name: NGUYỄN VĂN AN',
          'Ngày sinh / Date of birth: 15/03/1995',
          'Giới tính / Sex: Nam',
          'Quốc tịch / Nationality: Việt Nan',
          'Quê quán / Place of origin: Phú Thành,',
          'Yên Thành, Nghệ An',
        ],
      },
      OPTS
    ),
    sourceIndices: [0],
  };
  assert.equal(frontTypo.passenger?.nationality, 'VNM');
  assert.equal(
    frontTypo.passenger?.placeOfOrigin,
    'Phú Thành, Yên Thành, Nghệ An'
  );

  // Driving licence must NOT parse as CCCD.
  const licence = parseIdDocument(
    {
      textLines: [
        'GIẤY PHÉP LÁI XE / DRIVING LICENCE',
        'Số / No.: 001095123456',
        'Họ và tên / Full name: NGUYỄN VĂN AN',
        'Ngày sinh / Date of birth: 15/03/1995',
      ],
    },
    OPTS
  );
  assert.equal(licence.status, 'rejected');

  // Passport unreadable back must NOT return CCCD back metadata.
  const passportBack = parseIdDocument(
    {
      textLines: [
        'HỘ CHIẾU / PASSPORT',
        'Ngày cấp / Date of issue: 15/05/2024',
        'Nơi cấp / Place of issue: Cục Quản lý xuất nhập cảnh',
      ],
    },
    OPTS
  );
  assert.equal(passportBack.status, 'rejected');
  assert.deepEqual(passportBack.reasons, ['NO_QR_OR_MRZ_FOUND']);
});

test('P0-3: 2024 front label "Personal identification number" does NOT trigger back metadata', () => {
  const res = parseIdDocument(
    {
      textLines: [
        'CĂN CƯỚC',
        'Personal identification number: 001095123456',
        'Ngày, tháng, năm sinh / Date of birth: 15/03/1995',
      ],
    },
    OPTS
  );
  assert.equal(res.status, 'rejected');
  assert.deepEqual(res.reasons, ['NO_QR_OR_MRZ_FOUND']);
});

test('Printed-text fallback parses CCCD front when QR fails and ALWAYS returns review', () => {
  const res = parseIdDocument(
    {
      textLines: [
        'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM',
        'CĂN CƯỚC CÔNG DÂN',
        'Citizen Identity Card',
        'Số / No.: 001095123456',
        'Họ và tên / Full name:',
        'NGUYỄN VĂN AN',
        'Ngày sinh / Date of birth: 15/03/1995',
        'Giới tính / Sex: Nam',
        'Quốc tịch / Nationality: Việt Nam',
        'Quê quán / Place of origin:',
        'Đông Anh, Hà Nội',
        'Có giá trị đến: 15/03/2035',
      ],
    },
    OPTS
  );
  assert.equal(res.status, 'review');
  assert.equal(res.source, 'ocr-text');
  assert.ok(res.reasons.includes('PRINTED_TEXT_FALLBACK'));
  assert.equal(res.passenger?.documentType, 'CCCD');
  assert.equal(res.passenger?.documentCode, '001095123456');
  assert.equal(res.passenger?.fullName, 'NGUYEN VAN AN');
  assert.equal(res.passenger?.birthday, '1995-03-15');
  assert.equal(res.passenger?.gender, 'M');
  assert.equal(res.passenger?.nationality, 'VNM');
  assert.equal(res.passenger?.placeOfOrigin, 'Đông Anh, Hà Nội');
  assert.equal(res.passenger?.expiryDate, '2035-03-15');
  assert.equal(res.passenger?.fields.documentCode.status, 'review');
});

test('Back-side Vietnamese issue date enriches MRZ and merges with front printed/QR scan', () => {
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
  const backRes = {
    ...parseIdDocument(
      {
        textLines: ['Ngày, tháng, năm / Date, month, year: 10/05/2021', l1, l2, l3],
      },
      OPTS
    ),
    sourceIndices: [1],
  };
  assert.equal(backRes.passenger?.issueDate, '2021-05-10');

  const frontOcr = {
    ...parseIdDocument(
      {
        textLines: [
          'CĂN CƯỚC CÔNG DÂN',
          'Số / No.: 001095123456',
          'Họ và tên / Full name:',
          'NGUYỄN VĂN AN',
          'Ngày sinh / Date of birth: 15/03/1995',
          'Giới tính / Sex: Nam',
          'Quốc tịch / Nationality: Việt Nam',
          'Quê quán / Place of origin:',
          'Phú Thành, Yên Thành, Nghệ An',
        ],
      },
      OPTS
    ),
    sourceIndices: [0],
  };

  const merged = dedupeIdDocumentResults([frontOcr, backRes]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0]?.source, 'mrz-td1');
  assert.equal(merged[0]?.passenger?.issueDate, '2021-05-10');
  assert.equal(merged[0]?.passenger?.expiryDate, '2035-03-15');
  assert.equal(
    merged[0]?.passenger?.placeOfOrigin,
    'Phú Thành, Yên Thành, Nghệ An'
  );
  assert.deepEqual(merged[0]?.sourceIndices, [0, 1]);
});

test('Same-line Sex and Nationality labels parse both fields cleanly', () => {
  const res = parseIdDocument(
    {
      textLines: [
        'CĂN CƯỚC CÔNG DÂN',
        'Số / No.: 001195123456',
        'Họ và tên / Full name: TRẦN THỊ BÌNH',
        'Ngày sinh / Date of birth: 15/03/1995',
        'Giới tính / Sex: Nữ   Quốc tịch / Nationality: Việt Nam',
        'Ngày 10 tháng 05 năm 2021',
      ],
    },
    OPTS
  );
  assert.equal(res.status, 'review');
  assert.equal(res.passenger?.gender, 'F');
  assert.equal(res.passenger?.nationality, 'VNM');
  assert.equal(res.passenger?.issueDate, '2021-05-10');
});

test('TD1 tolerates split adjacent MRZ fragments and 1-char < filler drift on lines 1 & 2', () => {
  const [l1, l2, l3] = makeTd1({
    country: 'VNM',
    doc: '098007583',
    opt1: '033098007583',
    dob: '980509',
    sex: 'M',
    exp: '380509',
    surname: 'NGO',
    givenName: 'MINH HAI',
  });
  // Drop one `<` in line 1 (`29` chars) + lead with `1DVNM`, split line 2 across 2 fragments.
  const noisyL1 = `1${l1.slice(1, 28)}${l1.slice(29)}`;
  const splitL2a = l2.slice(0, 18);
  const splitL2b = l2.slice(18);
  const res = parseIdDocument(
    {
      textLines: [
        'Ngày cấp / Date of issue: 15/05/2024',
        'Nơi cấp / Place of issue: BỘ CÔNG AN',
        noisyL1,
        splitL2a,
        splitL2b,
        l3,
      ],
    },
    OPTS
  );
  assert.equal(res.source, 'mrz-td1');
  assert.equal(res.status, 'review');
  assert.equal(res.passenger?.documentCode, '033098007583');
  assert.equal(res.passenger?.issueDate, '2024-05-15');
  assert.equal(res.passenger?.issuePlace, 'BỘ CÔNG AN');
});

test('Back-side metadata-only photo extracts issueDate + issuePlace and merges onto single front card', () => {
  const front = {
    ...parseIdDocument(
      {
        textLines: [
          'CĂN CƯỚC CÔNG DÂN',
          'Số / No.: 033098007583',
          'Họ và tên / Full name:',
          'NGÔ MINH HẢI',
          'Ngày sinh / Date of birth: 09/05/1998',
          'Giới tính / Sex: Nam',
          'Quốc tịch / Nationality: Việt Nam',
          'Có giá trị đến: 09/05/2038',
        ],
      },
      OPTS
    ),
    sourceIndices: [1],
  };
  const backOnly = {
    ...parseIdDocument(
      {
        textLines: [
          'Đặc điểm nhận dạng / Personal identification:',
          'Ngày, tháng, năm / Date, month, year: 15/05/2024',
          'CỤC CẢNH SÁT QUẢN LÝ HÀNH CHÍNH',
          'VỀ TRẬT TỰ XÃ HỘI',
        ],
      },
      OPTS
    ),
    sourceIndices: [0],
  };
  assert.equal(backOnly.status, 'review');
  assert.equal(backOnly.source, 'ocr-text');
  assert.equal(backOnly.passenger?.issueDate, '2024-05-15');
  assert.equal(
    backOnly.passenger?.issuePlace,
    'Cục Cảnh sát quản lý hành chính về trật tự xã hội'
  );

  const merged = dedupeIdDocumentResults([backOnly, front]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0]?.passenger?.documentCode, '033098007583');
  assert.equal(merged[0]?.passenger?.issueDate, '2024-05-15');
  assert.equal(
    merged[0]?.passenger?.issuePlace,
    'Cục Cảnh sát quản lý hành chính về trật tự xã hội'
  );
  assert.deepEqual(merged[0]?.sourceIndices, [1, 0]);
});

test('Unkeyed back-side metadata does NOT cross-contaminate when 2+ different passengers exist', () => {
  const paxA = {
    ...parseIdDocument(
      {
        qrPayloads: ['001095123456||Nguyễn Văn An|15031995|Nam|Hà Nội|10052021'],
      },
      OPTS
    ),
    sourceIndices: [0],
  };
  const paxB = {
    ...parseIdDocument(
      {
        qrPayloads: ['079192654321||Trần Thị Bình|20081992|Nữ|TP HCM|01062022'],
      },
      OPTS
    ),
    sourceIndices: [1],
  };
  const backOnly = {
    ...parseIdDocument(
      {
        textLines: [
          'Ngày cấp / Date of issue: 15/05/2024',
          'Nơi cấp: Bộ Công an',
        ],
      },
      OPTS
    ),
    sourceIndices: [2],
  };

  const merged = dedupeIdDocumentResults([paxA, paxB, backOnly]);
  assert.equal(merged.length, 3);
  assert.equal(merged[0]?.passenger?.issuePlace, undefined);
  assert.equal(merged[1]?.passenger?.issuePlace, undefined);
});

test('Real iPhone fix: MRZ < misread as K (NGOK MINHKHAI) adopts clean front name (NGO MINH HAI) as review', () => {
  const [l1, l2] = makeTd1({
    country: 'VNM',
    doc: '098007583',
    opt1: '033098007583',
    dob: '980509',
    sex: 'M',
    exp: '380509',
    surname: 'NGO',
    givenName: 'MINH HAI',
  });
  // Simulate Vision reading `<` as `K` inside TD1 line 3 (`NGOK<MINHKHAI<<<...`).
  const badL3 = 'NGOK<MINHKHAI'.padEnd(30, '<');
  const backMrz = {
    ...parseIdDocument(
      {
        textLines: [
          'Ngày, tháng, năm / Date, month, year: 28/06/2021',
          'CỤC CẢNH SÁT QUẢN LÝ HÀNH CHÍNH VỀ TRẬT TỰ XÃ HỘI',
          l1,
          l2,
          badL3,
        ],
      },
      OPTS
    ),
    sourceIndices: [0],
  };
  const frontOcr = {
    ...parseIdDocument(
      {
        textLines: [
          'CĂN CƯỚC CÔNG DÂN',
          'Số / No.: 033098007583',
          'Họ và tên / Full name: NGÔ MINH HẢI',
          'Ngày sinh / Date of birth: 09/05/1998',
          'Giới tính / Sex: Nam',
          'Quốc tịch / Nationality: Việt Nam',
          'Quê quán / Place of origin: Hoàn Long, Yên Mỹ, Hưng Yên',
        ],
      },
      OPTS
    ),
    sourceIndices: [1],
  };

  const merged = dedupeIdDocumentResults([backMrz, frontOcr]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0]?.source, 'mrz-td1');
  assert.equal(merged[0]?.status, 'review');
  assert.equal(merged[0]?.passenger?.fullName, 'NGO MINH HAI');
  assert.equal(merged[0]?.passenger?.surname, 'NGO');
  assert.equal(merged[0]?.passenger?.givenName, 'MINH HAI');
  assert.equal(merged[0]?.passenger?.fields.fullName.status, 'review');
  assert.equal(merged[0]?.passenger?.fields.expiryDate.status, 'accepted');
  assert.ok(!merged[0]?.reasons.includes('QR_MRZ_MISMATCH'));
  assert.deepEqual(merged[0]?.sourceIndices, [0, 1]);
});

test('MRZ chevron-noise repair does NOT accept genuinely different front name', () => {
  const [l1, l2, l3] = makeTd1({
    country: 'VNM',
    doc: '098007583',
    opt1: '033098007583',
    dob: '980509',
    sex: 'M',
    exp: '380509',
    surname: 'NGO',
    givenName: 'MINH HAI',
  });
  const backMrz = {
    ...parseIdDocument({ textLines: [l1, l2, l3] }, OPTS),
    sourceIndices: [0],
  };
  const frontWrong = {
    ...parseIdDocument(
      {
        textLines: [
          'CĂN CƯỚC CÔNG DÂN',
          'Số / No.: 033098007583',
          'Họ và tên / Full name: TRẦN VĂN BÌNH',
          'Ngày sinh / Date of birth: 09/05/1998',
          'Giới tính / Sex: Nam',
        ],
      },
      OPTS
    ),
    sourceIndices: [1],
  };
  const merged = dedupeIdDocumentResults([backMrz, frontWrong]);
  assert.equal(merged[0]?.passenger?.fullName, 'NGO MINH HAI');
  assert.ok(merged[0]?.reasons.includes('QR_MRZ_MISMATCH'));
});
