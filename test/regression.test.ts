import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parsePassengers } from '../src/parse.ts';
import { processString, civilDateToLocalNoonIso } from '../src/adapters/lba.ts';
import { LBA_Gender, LBA_Identify } from '../src/types.ts';

const OPTS = { flightDate: '2026-06-15', today: '2026-01-10', useCrf: false };

describe('Confirmed legacy bug regressions', () => {
  it('does NOT treat trailing name starting with P (PHUONG) as Passport', () => {
    const res = parsePassengers('NGUYEN PHUONG MR 15/03/1995', OPTS);
    assert.equal(res.passengers.length, 1);
    const d = res.passengers[0].data;
    assert.equal(d.fullName, 'NGUYEN PHUONG');
    assert.equal(d.documentCode, undefined);
    assert.equal(d.documentType, undefined);
    assert.equal(d.gender, 'M');
    assert.equal(d.birthday, '1995-03-15');
  });

  it('does NOT swallow CCCD when name ends with PHUC', () => {
    const res = parsePassengers('PHAM VAN PHUC MR 15/03/1995 001095123456', OPTS);
    assert.equal(res.passengers.length, 1);
    const d = res.passengers[0].data;
    assert.equal(d.fullName, 'PHAM VAN PHUC');
    assert.equal(d.documentType, 'CCCD');
    assert.equal(d.documentCode, '001095123456');
  });

  it('does NOT treat flight number VN210 as name or 1995 as CCCD', () => {
    const res = parsePassengers('NGUYEN VAN AN MR 5/3/1995 VN210', OPTS);
    assert.equal(res.passengers.length, 1);
    const d = res.passengers[0].data;
    assert.equal(d.fullName, 'NGUYEN VAN AN');
    assert.equal(d.birthday, '1995-03-05');
    assert.equal(d.documentCode, undefined);
    assert.ok(res.unassigned.some(u => u.kind === 'flight' && u.text === 'VN210'));
  });

  it('rejects VN mobile phone numbers as CCCD', () => {
    const res = parsePassengers('Nguyen Van An MR 15/03/1995 0912345678', OPTS);
    assert.equal(res.passengers.length, 1);
    assert.equal(res.passengers[0].data.documentCode, undefined);
    assert.ok(res.unassigned.some(u => u.kind === 'phone' && u.text === '0912345678'));
  });

  it('groups 4-line labeled single passenger into 1 record (not 4)', () => {
    const input = [
      'Họ tên: Nguyễn Văn An',
      'Giới tính: Nam',
      'Ngày sinh: 15/03/1995',
      'CCCD: 001095123456',
    ].join('\n');
    const res = parsePassengers(input, OPTS);
    assert.equal(res.passengers.length, 1);
    const d = res.passengers[0].data;
    assert.equal(d.fullName, 'NGUYEN VAN AN');
    assert.equal(d.gender, 'M');
    assert.equal(d.type, 'ADT');
    assert.equal(d.birthday, '1995-03-15');
    assert.equal(d.documentType, 'CCCD');
    assert.equal(d.documentCode, '001095123456');
  });

  it('handles DOB identically regardless of host timezone (UTC / America/New_York)', () => {
    const res = parsePassengers('Nguyen Van An Mr 15/03/1995', OPTS);
    assert.equal(res.passengers[0].data.birthday, '1995-03-15');
    const iso = civilDateToLocalNoonIso('1995-03-15')!;
    const dt = new Date(iso);
    assert.equal(dt.getFullYear(), 1995);
    assert.equal(dt.getMonth() + 1, 3);
    assert.equal(dt.getDate(), 15);
  });

  it('preserves Gender.FEMALE === 0 cleanly in LBA adapter', () => {
    const out = processString('Tran Thi Binh Ms 20/08/1992 079192123456', OPTS);
    assert.equal(out.length, 1);
    assert.equal(out[0].gender, LBA_Gender.FEMALE);
    assert.equal(out[0].gender, 0);
    assert.equal(out[0].documentType, LBA_Identify.I);
    assert.equal(out[0].documentCode, '079192123456');
  });
});

describe('Domain edge cases (Round 2 consensus rules)', () => {
  it('supports LBA documented example line verbatim', () => {
    const res = parsePassengers('Nguyễn Văn A Mr 01/01/1990 P321123321111', OPTS);
    assert.equal(res.passengers.length, 1);
    const d = res.passengers[0].data;
    assert.equal(d.fullName, 'NGUYEN VAN A');
    assert.equal(d.gender, 'M');
    assert.equal(d.type, 'ADT');
    assert.equal(d.birthday, '1990-01-01');
    assert.equal(d.documentType, 'PASSPORT');
    assert.equal(d.documentCode, '321123321111');
  });

  it('flags bare P1234567 as review with stripped first and verbatim alternative', () => {
    const res = parsePassengers('TRAN VAN B MR 01/01/1990 P1234567', OPTS);
    const dc = res.passengers[0].fields.documentCode;
    assert.equal(dc.status, 'review');
    assert.equal(dc.value, '1234567');
    assert.deepEqual(dc.alternatives, ['P1234567']);
    assert.ok(dc.reasons.includes('BARE_P_PASSPORT_AMBIGUOUS'));
    assert.equal(res.passengers[0].data.documentCode, undefined);
  });

  it('keeps P1234567 verbatim when explicit passport cue is present', () => {
    const res = parsePassengers('TRAN VAN B MR 01/01/1990 Hộ chiếu: P1234567', OPTS);
    const dc = res.passengers[0].fields.documentCode;
    assert.equal(dc.status, 'accepted');
    assert.equal(dc.value, 'P1234567');
  });

  it('resolves MSTR/MISS to INF when DOB is within INF range relative to today - 7d', () => {
    const res = parsePassengers('Nguyen Minh Khang Mstr 15/11/2025', OPTS);
    assert.equal(res.passengers[0].data.type, 'INF');
    assert.equal(res.passengers[0].data.gender, 'M');
  });

  it('flags MSTR without DOB as review CHD_OR_INF_AMBIGUOUS', () => {
    const res = parsePassengers('Nguyen Minh Khang Mstr', OPTS);
    const tf = res.passengers[0].fields.type;
    assert.equal(tf.status, 'review');
    assert.equal(tf.value, 'CHD');
    assert.deepEqual(tf.alternatives, ['INF']);
  });

  it('does NOT misclassify Vietnamese name words Anh/Nam/Nữ/Bé as titles', () => {
    const r1 = parsePassengers('Nguyễn Hoàng Anh 12/05/1996 048196112233', OPTS);
    assert.equal(r1.passengers[0].data.fullName, 'NGUYEN HOANG ANH');

    const r2 = parsePassengers('Lê Văn Nam 19/07/1991 031091334455', OPTS);
    assert.equal(r2.passengers[0].data.fullName, 'LE VAN NAM');
    assert.equal(r2.passengers[0].data.gender, 'M'); // from the CCCD number, not from the word "Nam"
    assert.equal(r2.passengers[0].fields.gender.source, 'cccd');

    const r3 = parsePassengers('Phạm Thanh Nữ 14/02/1994 092194556677', OPTS);
    assert.equal(r3.passengers[0].data.fullName, 'PHAM THANH NU');
  });

  it('takes a missing gender from the CCCD only when the CCCD itself is accepted', () => {
    const table = (dob: string) => `Họ tên\tNgày sinh\tCCCD\nLê Văn Hùng\t${dob}\t031091334455`;
    for (const text of ['Lê Văn Hùng 19/07/1991 031091334455', table('19/07/1991')]) {
      const { gender } = parsePassengers(text, OPTS).passengers[0].fields;
      assert.deepEqual([gender.status, gender.value, gender.source], ['accepted', 'M', 'cccd']);
    }
    for (const text of ['Lê Văn Hùng 19/07/1985 031091334455', table('19/07/1985')]) {
      const { gender } = parsePassengers(text, OPTS).passengers[0].fields;
      assert.deepEqual([gender.status, gender.value], ['review', 'M']);
      assert.ok(gender.reasons.includes('CCCD_INFERRED_GENDER'));
    }
  });

  it('flags CCCD gender and birth-year mismatch for review', () => {
    const res = parsePassengers('Nguyen Van An Mr 15/03/1995 001190123456', OPTS);
    const p = res.passengers[0];
    assert.equal(p.needsReview, true);
    assert.ok(p.warnings.includes('CCCD_DOB_MISMATCH'));
    assert.ok(p.warnings.includes('CCCD_GENDER_MISMATCH'));
    assert.equal(p.data.documentCode, undefined);
  });

  it('handles Vietnamese prose natural sentence', () => {
    const res = parsePassengers(
      'Anh Nguyễn Văn An, sinh ngày 15 tháng 3 năm 1995, CCCD số 001095123456.',
      OPTS,
    );
    assert.equal(res.passengers.length, 1);
    const d = res.passengers[0].data;
    assert.equal(d.fullName, 'NGUYEN VAN AN');
    assert.equal(d.gender, 'M');
    assert.equal(d.type, 'ADT');
    assert.equal(d.birthday, '1995-03-15');
    assert.equal(d.documentCode, '001095123456');
  });

  it('handles foreign names with slash, apostrophe, and hyphen', () => {
    const r1 = parsePassengers('SMITH/JOHN MR 05MAR1985 E01234567', OPTS);
    assert.equal(r1.passengers[0].data.surname, 'SMITH');
    assert.equal(r1.passengers[0].data.givenName, 'JOHN');
    assert.equal(r1.passengers[0].data.documentCode, 'E01234567');

    const r2 = parsePassengers("O'Connor Jean-Luc Mr 1988-11-22", OPTS);
    assert.equal(r2.passengers[0].data.fullName, 'O CONNOR JEAN LUC');
    assert.equal(r2.passengers[0].data.birthday, '1988-11-22');
  });

  it('detects and flags stacked column paste for review', () => {
    const input = [
      'Nguyễn Văn An',
      'Trần Thị Bình',
      '15/03/1995',
      '20/08/1992',
    ].join('\n');
    const res = parsePassengers(input, OPTS);
    assert.equal(res.passengers.length, 2);
    assert.ok(res.warnings.includes('COLUMN_PASTE_REVIEW'));
    assert.equal(res.passengers[0].needsReview, true);
    assert.equal(res.passengers[1].needsReview, true);
  });

  it('handles explicit Đ/đ -> D mapping', () => {
    const res = parsePassengers('Đặng Đức Đạt Mr 10/10/1990', OPTS);
    assert.equal(res.passengers[0].data.fullName, 'DANG DUC DAT');
    assert.equal(res.passengers[0].data.surname, 'DANG');
    assert.equal(res.passengers[0].data.givenName, 'DUC DAT');
  });
});
