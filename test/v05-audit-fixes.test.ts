import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parsePassengers as parseHybridOnly } from '../src/hybrid.ts';
import { parsePassengers } from '../src/parse.ts';
import { foldAscii } from '../src/normalize.ts';

const OPTS = { flightDate: '2026-06-15', today: '2026-01-10' };

describe('v0.5 audit fixes (Opus 5.6 + Gemini 4 Neon)', () => {
  it('P0-1: departure date (same year) or past header date never shifts DOB/passport across passengers', () => {
    const msg = [
      'HN-SG 20/02/2026 VN210',
      'Nguyễn Văn An 15/03/1995 C1234567',
      'Trần Thị Bình 20/08/1992 C7654321',
      'Lê Văn Cường 19/07/1991 C1112223',
    ].join('\n');
    const r = parsePassengers(msg, OPTS);
    assert.equal(r.passengers.length, 3);
    assert.equal(r.passengers[0].data.birthday, '1995-03-15');
    assert.equal(r.passengers[0].data.documentCode, 'C1234567');
    assert.equal(r.passengers[1].data.birthday, '1992-08-20');
    assert.equal(r.passengers[1].data.documentCode, 'C7654321');
    assert.equal(r.passengers[2].data.birthday, '1991-07-19');
    assert.equal(r.passengers[2].data.documentCode, 'C1112223');

    // Past header date before first passenger must not silently shift DOB/doc
    const pastMsg = [
      'Gửi ngày 28/12/2025',
      'Nguyễn Văn An 15/03/1995 C1234567',
      'Trần Thị Bình 20/08/1992 C7654321',
    ].join('\n');
    const rPast = parsePassengers(pastMsg, OPTS);
    assert.equal(rPast.passengers.length, 2);
    assert.equal(rPast.passengers[0].fields.birthday.value, '1995-03-15');
    assert.equal(rPast.passengers[0].needsReview, true);
    assert.equal(rPast.passengers[1].fields.birthday.value, '1992-08-20');
  });

  it('P0-2: numbered regular lines are never swallowed by GDS parser; GDS extracts passport & flags future DOB', () => {
    const mixed = [
      '1. SMITH/JOHN MR 05MAR1985 E01234567',
      '2. Nguyễn Văn An 15/03/1995 001095123456',
    ].join('\n');
    const r = parsePassengers(mixed, OPTS);
    assert.equal(r.passengers.length, 2);
    assert.equal(r.passengers[0].data.fullName, 'SMITH JOHN');
    assert.equal(r.passengers[0].data.birthday, '1985-03-05');
    assert.equal(r.passengers[0].data.documentCode, 'E01234567');
    assert.equal(r.passengers[1].data.fullName, 'NGUYEN VAN AN');
    assert.equal(r.passengers[1].data.birthday, '1995-03-15');
    assert.equal(r.passengers[1].data.documentCode, '001095123456');

    const future = parsePassengers('1.1NGUYEN/VAN AN MR 15MAR2026', OPTS);
    assert.equal(future.passengers.length, 1);
    assert.equal(future.passengers[0].fields.birthday.status, 'review');
    assert.ok(future.passengers[0].warnings.includes('DOB_OUT_OF_RANGE'));

    const ssrNoExp = parsePassengers('SSR DOCS VN HK1 P/VNM/C1234567/VNM/15MAR95/M//NGUYEN/VAN AN MR', OPTS);
    assert.equal(ssrNoExp.passengers.length, 1);
    assert.equal(ssrNoExp.passengers[0].data.fullName, 'NGUYEN VAN AN');
    assert.equal(ssrNoExp.passengers[0].data.documentCode, 'C1234567');
  });

  it('P0-3: combinatorial Vietnamese names (title, lower accented, lower unaccented, ALL-CAPS prose)', () => {
    const surnames = ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Đặng', 'Bùi', 'Đoàn'];
    const middles = ['Văn', 'Thị', 'Minh', 'Ngọc', 'Phương', 'Bảo'];
    const givens = ['An', 'Bình', 'Hoa', 'Lan', 'Hân', 'Bảy', 'Cáp', 'Sinh', 'Tâm', 'Tuấn'];

    let checked = 0;
    for (const s of surnames) {
      for (const m of middles) {
        for (const g of givens) {
          const expected = foldAscii(`${s} ${m} ${g}`).toUpperCase();
          for (const variant of [
            `${s} ${m} ${g}`,
            `${s} ${m} ${g}`.toLowerCase(),
            foldAscii(`${s} ${m} ${g}`),
          ]) {
            const r = parsePassengers(`${variant} 15/03/1995`, OPTS);
            assert.equal(
              r.passengers[0]?.data.fullName,
              expected,
              `Failed variant "${variant}": got ${JSON.stringify(r.passengers[0]?.data)}`,
            );
            assert.equal(r.passengers[0]?.data.birthday, '1995-03-15', `Lost DOB on "${variant}"`);
            checked++;
          }
        }
      }
    }
    assert.ok(checked >= 1000);

    // ALL-CAPS prose prefix
    const caps = parsePassengers('DAT VE CHO NGUYEN VAN AN 15/03/1995 001095123456', OPTS);
    assert.equal(caps.passengers.length, 1);
    assert.equal(caps.passengers[0].data.fullName, 'NGUYEN VAN AN');

    // Price enquiry zero-passenger
    const enquiry = parsePassengers('Báo giá vé HN-SG thứ hai tuần sau giúp mình', OPTS);
    assert.equal(enquiry.passengers.length, 0);
  });

  it('P0-4: trailing gender nam/nữ after 3-word name is NOT swallowed; 3-word names ending in Nam/Nữ stay intact', () => {
    const r1 = parsePassengers('Nguyễn Thị Lan nữ 20/08/1992', OPTS);
    assert.equal(r1.passengers[0].data.fullName, 'NGUYEN THI LAN');
    assert.equal(r1.passengers[0].data.gender, 'F');

    const r2 = parsePassengers('Lê Minh Tuấn nam 15/03/1995', OPTS);
    assert.equal(r2.passengers[0].data.fullName, 'LE MINH TUAN');
    assert.equal(r2.passengers[0].data.gender, 'M');

    for (const keepName of ['Trần Phương Nam', 'Lê Bảo Nam', 'Nguyễn Nhật Nam', 'Phạm Thanh Nữ']) {
      const r = parsePassengers(`${keepName} 15/03/1995`, OPTS);
      assert.equal(r.passengers[0].data.fullName, foldAscii(keepName).toUpperCase());
    }
  });

  it('P0-5 & table fixes: ragged comma rows, explicit gender col, surname Ông, Cấp ngày, CCCD_DOB_MISMATCH, INVALID_DOB', () => {
    const ragged = [
      'Nguyễn Văn An, Mr, 15/03/1995, 001095123456',
      'Trần Thị Bình, Ms, 20/08/1992, 079192654321',
      'Lê Minh Khang, 10/04/2020, 001220123456',
    ].join('\n');
    const rRag = parsePassengers(ragged, OPTS);
    assert.equal(rRag.passengers.length, 3);
    assert.equal(rRag.passengers[2].data.birthday, '2020-04-10');
    assert.equal(rRag.passengers[2].data.documentCode, '001220123456');

    const tsv = [
      'STT\tHọ tên\tGiới tính\tNgày sinh\tCấp ngày',
      '1\tAnh Thư\tNữ\t15/03/1995\t10/10/2021',
      '2\tÔng Văn Minh\tNam\t20/08/1992\t11/11/2021',
    ].join('\n');
    const rTsv = parsePassengers(tsv, OPTS);
    assert.equal(rTsv.passengers.length, 2);
    assert.equal(rTsv.passengers[0].data.fullName, 'ANH THU');
    assert.equal(rTsv.passengers[0].data.gender, 'F');
    assert.equal(rTsv.passengers[0].data.birthday, '1995-03-15');
    assert.equal(rTsv.passengers[1].data.fullName, 'ONG VAN MINH');
    assert.equal(rTsv.passengers[1].data.gender, 'M');

    const badCccd = 'STT\tHọ tên\tNgày sinh\tCCCD\n1\tNguyễn Văn An\t15/03/1995\t001090123456\n2\tTrần Thị Bình\t20/08/1992\t079192654321';
    const rMismatch = parsePassengers(badCccd, OPTS);
    assert.equal(rMismatch.passengers[0].fields.documentCode.status, 'review');
    assert.equal(rMismatch.passengers[0].fields.birthday.status, 'review');
    assert.ok(rMismatch.passengers[0].fields.birthday.reasons.includes('CCCD_DOB_MISMATCH'));

    const invDob = 'STT\tHọ tên\tNgày sinh\tCCCD\n1\tNguyễn Văn An\t31/02/1995\t001095123456\n2\tTrần Thị Bình\t20/08/1992\t079192654321';
    const rInv = parsePassengers(invDob, OPTS);
    assert.equal(rInv.passengers[0].needsReview, true);
    assert.ok(rInv.passengers[0].warnings.includes('INVALID_DOB'));
  });

  it('ethnic names, Zalo pronoun c/vk, BMV airport code, contact lines, order preservation, pure hybrid entry', () => {
    assert.equal(parsePassengers('Mùa A Sinh 15/03/1995 014095123456', OPTS).passengers[0]?.data.fullName, 'MUA A SINH');
    assert.equal(parsePassengers("k'bình 15/03/1995 068095123456", OPTS).passengers[0]?.data.fullName, 'K BINH');
    assert.equal(parsePassengers('vang a pao 15/03/1995', OPTS).passengers[0]?.data.fullName, 'VANG A PAO');
    assert.equal(parsePassengers('c Trần Thị Lan 20/08/1992 079192654321', OPTS).passengers[0]?.data.fullName, 'TRAN THI LAN');

    // Buôn Ma Thuột IATA BMV must NOT become a passenger
    assert.equal(parsePassengers('HAN-BMV 15/03/2026', OPTS).passengers.length, 0);

    // Contact lines with title dot, phone dots, or newline must not spawn phantoms
    const ct = parsePassengers('Nguyễn Văn An 15/03/1995\nLiên hệ:\nAnh Dũng 0987654321', OPTS);
    assert.equal(ct.passengers.length, 1);
    assert.equal(ct.passengers[0].data.fullName, 'NGUYEN VAN AN');

    const ct2 = parsePassengers('Nguyễn Văn An 15/03/1995\nLiên hệ: Ms. Trần Thị Bình 0987.654.321 C1234567', OPTS);
    assert.equal(ct2.passengers.length, 1);

    // Landline 02438251234 rejected as phone, not CCCD
    const ll = parsePassengers('Nguyễn Văn An 15/03/1995 02438251234', OPTS);
    assert.equal(ll.passengers[0].data.documentCode, undefined);

    // Order preserved when table short row precedes table rows
    const ord = [
      'Nguyễn Hoàng Anh, 15/03/1995',
      'Lê Văn Nam, Nam, 20/08/1992, 001092123456',
      'Phạm Thanh Nữ, Nữ, 10/10/1994, 079194123456',
    ].join('\n');
    const rOrd = parsePassengers(ord, OPTS);
    assert.equal(rOrd.passengers[0].data.fullName, 'NGUYEN HOANG ANH');

    // Pure hybrid entry point works identically without loading CRF weights
    const h = parseHybridOnly('Nguyễn Văn An 15/03/1995 001095123456', OPTS);
    assert.equal(h.engine, 'hybrid');
    assert.equal(h.passengers[0].data.fullName, 'NGUYEN VAN AN');

    // Missing flightDate warns when DOB sits near 12y boundary
    const bnd = parsePassengers('Bé Nguyễn Minh An 01/03/2014', { today: '2026-01-10' });
    assert.equal(bnd.passengers[0].fields.type.status, 'review');
  });

  it('auto-accepts 2-digit birth years < 2000 and flags >= 2000 as TWO_DIGIT_YEAR review', () => {
    const r99 = parsePassengers('Nguyễn Văn An 15/03/99', OPTS);
    assert.equal(r99.passengers[0].fields.birthday.value, '1999-03-15');
    assert.equal(r99.passengers[0].fields.birthday.status, 'accepted');
    assert.ok(!r99.passengers[0].fields.birthday.reasons.includes('TWO_DIGIT_YEAR'));

    const r85 = parsePassengers('Trần Thị Lan 12/08/85', OPTS);
    assert.equal(r85.passengers[0].fields.birthday.value, '1985-08-12');
    assert.equal(r85.passengers[0].fields.birthday.status, 'accepted');

    const r00 = parsePassengers('Lê Văn Bình 01/01/00', OPTS);
    assert.equal(r00.passengers[0].fields.birthday.value, '2000-01-01');
    assert.equal(r00.passengers[0].fields.birthday.status, 'review');
    assert.ok(r00.passengers[0].fields.birthday.reasons.includes('TWO_DIGIT_YEAR'));

    const r10 = parsePassengers('Nguyễn Minh Khang 05/06/10', OPTS);
    assert.equal(r10.passengers[0].fields.birthday.value, '2010-06-05');
    assert.equal(r10.passengers[0].fields.birthday.status, 'review');
    assert.ok(r10.passengers[0].fields.birthday.reasons.includes('TWO_DIGIT_YEAR'));

    // Table parser
    const tbl = parsePassengers('STT\tHọ tên\tNgày sinh\n1\tNguyễn Văn An\t15/03/99\n2\tBé Minh Khang\t05/06/10', OPTS);
    assert.equal(tbl.passengers[0].fields.birthday.status, 'accepted');
    assert.equal(tbl.passengers[1].fields.birthday.status, 'review');
    assert.ok(tbl.passengers[1].fields.birthday.reasons.includes('TWO_DIGIT_YEAR'));

    // GDS parser
    const gds = parsePassengers(
      '1.1NGUYEN/VAN AN MR\nSSR DOCS VN HK1 P/VNM/C1234567/VNM/15MAR95/M/15MAR30/NGUYEN/VAN AN',
      OPTS,
    );
    assert.equal(gds.passengers[0].fields.birthday.value, '1995-03-15');
    assert.equal(gds.passengers[0].fields.birthday.status, 'accepted');
    const gds2010 = parsePassengers(
      '1.1NGUYEN/MINH KHANG MSTR\nSSR DOCS VN HK1 P/VNM/C7654321/VNM/05JUN10/M/15MAR30/NGUYEN/MINH KHANG',
      OPTS,
    );
    assert.equal(gds2010.passengers[0].fields.birthday.value, '2010-06-05');
    assert.equal(gds2010.passengers[0].fields.birthday.status, 'review');
    assert.ok(gds2010.passengers[0].fields.birthday.reasons.includes('TWO_DIGIT_YEAR'));

    // Vietnamese "2k" year shorthand auto-accepted in full dates (`2k`, `2k1`, `2k10`)
    const k0 = parsePassengers('Nguyễn Văn An 15/03/2k', OPTS);
    assert.equal(k0.passengers[0].fields.birthday.value, '2000-03-15');
    assert.equal(k0.passengers[0].fields.birthday.status, 'accepted');
    const k1 = parsePassengers('Trần Thị Lan 12/08/2k1', OPTS);
    assert.equal(k1.passengers[0].fields.birthday.value, '2001-08-12');
    assert.equal(k1.passengers[0].fields.birthday.status, 'accepted');
    const k10 = parsePassengers('Nguyễn Minh Khang 05/06/2K10', OPTS);
    assert.equal(k10.passengers[0].fields.birthday.value, '2010-06-05');
    assert.equal(k10.passengers[0].fields.birthday.status, 'accepted');
    const tbl2k = parsePassengers('STT\tHọ tên\tNgày sinh\n1\tTrần Thị Lan\t12/08/2k1\n2\tBé An\t05/06/2k10', OPTS);
    assert.equal(tbl2k.passengers[0].fields.birthday.status, 'accepted');
    assert.equal(tbl2k.passengers[1].fields.birthday.status, 'accepted');
    // Year-only `sn 2k5` -> INCOMPLETE_DOB_YEAR_ONLY warning (never fabricates 01/01)
    const kYearOnly = parsePassengers('Nguyễn Văn An sn 2k5', OPTS);
    assert.equal(kYearOnly.passengers[0].fields.birthday.value, undefined);
    assert.equal(kYearOnly.passengers[0].needsReview, true);
    assert.ok(kYearOnly.passengers[0].warnings.includes('INCOMPLETE_DOB_YEAR_ONLY'));

    // Vietnamese prose dates with 2-digit & `2k*` years (`Ngày sinh: 12 tháng 9 năm 89` / `2k` / `2k10` / `10`)
    const vn89 = parsePassengers('Nguyễn Văn An\nNgày sinh: 12 tháng 9 năm 89', OPTS);
    assert.equal(vn89.passengers[0].fields.birthday.value, '1989-09-12');
    assert.equal(vn89.passengers[0].fields.birthday.status, 'accepted');
    const vn2k = parsePassengers('Nguyễn Văn An\nNgày sinh: 12 tháng 9 năm 2k', OPTS);
    assert.equal(vn2k.passengers[0].fields.birthday.value, '2000-09-12');
    assert.equal(vn2k.passengers[0].fields.birthday.status, 'accepted');
    const vn2k10 = parsePassengers('Nguyễn Văn An\nNgày sinh: 12 tháng 9 năm 2k10', OPTS);
    assert.equal(vn2k10.passengers[0].fields.birthday.value, '2010-09-12');
    assert.equal(vn2k10.passengers[0].fields.birthday.status, 'accepted');
    const vn10 = parsePassengers('Nguyễn Văn An\nNgày sinh: 12 tháng 9 năm 10', OPTS);
    assert.equal(vn10.passengers[0].fields.birthday.value, '2010-09-12');
    assert.equal(vn10.passengers[0].fields.birthday.status, 'review');
    assert.ok(vn10.passengers[0].fields.birthday.reasons.includes('TWO_DIGIT_YEAR'));

    // Expiry-like 2-digit years (`27..41`) must stay `review` (never auto-accepted as 1927–1941 DOB)
    const expSlash = parsePassengers('NGUYEN VAN AN MR C1234567 15/03/30', OPTS);
    assert.equal(expSlash.passengers[0].fields.birthday.status, 'review');
    assert.ok(expSlash.passengers[0].fields.birthday.reasons.includes('TWO_DIGIT_YEAR'));
    const expGds = parsePassengers('Nguyen Van An 15MAR30', OPTS);
    assert.equal(expGds.passengers[0].fields.birthday.status, 'review');
    assert.ok(expGds.passengers[0].fields.birthday.reasons.includes('TWO_DIGIT_YEAR'));
    const expTable = parsePassengers('STT\tHọ tên\tNgày sinh\n1\tNguyễn Văn An\t15/03/30', OPTS);
    assert.equal(expTable.passengers[0].fields.birthday.status, 'review');
    assert.ok(expTable.passengers[0].fields.birthday.reasons.includes('TWO_DIGIT_YEAR'));
    const expGdsProto = parsePassengers('1.1NGUYEN/VAN AN MR 15MAR30', OPTS);
    assert.equal(expGdsProto.passengers[0].fields.birthday.status, 'review');
    assert.ok(expGdsProto.passengers[0].fields.birthday.reasons.includes('TWO_DIGIT_YEAR'));

    // Table preserves DOB_OUT_OF_RANGE for future 2k year and rejects 3-4 digit day
    const tbl2k30 = parsePassengers('STT\tHọ tên\tNgày sinh\n1\tNguyễn Văn An\t15/03/2k30', OPTS);
    assert.equal(tbl2k30.passengers[0].needsReview, true);
    assert.ok(tbl2k30.passengers[0].warnings.includes('DOB_OUT_OF_RANGE'));
    const tbl0015 = parsePassengers('STT\tHọ tên\tNgày sinh\n1\tNguyễn Văn An\t0015-03-2k5', OPTS);
    assert.equal(tbl0015.passengers[0].fields.birthday.value, undefined);
    assert.ok(tbl0015.passengers[0].warnings.includes('INVALID_DOB'));

    // CCCD_DOB_MISMATCH keeps `type` accepted when both DOB & CCCD year yield the same pax type (`ADT`),
    // and keeps `type` in review when they could differ (`ADT` 2013 vs `CHD` 2015).
    const sameType = parsePassengers(
      'Họ và tên: Đỗ Minh Tuấn\nGiới tính: Nam\nNgày sinh: 12 tháng 9 năm 2k\nSố CCCD: 036089112233',
      OPTS,
    );
    assert.equal(sameType.passengers[0].fields.birthday.status, 'review');
    assert.equal(sameType.passengers[0].fields.documentCode.status, 'review');
    assert.equal(sameType.passengers[0].fields.type.status, 'accepted');
    assert.equal(sameType.passengers[0].fields.type.value, 'ADT');
    const diffType = parsePassengers(
      'Họ và tên: Trần Minh Khang\nGiới tính: Nam\nNgày sinh: 15/03/2013\nSố CCCD: 001215123456',
      OPTS,
    );
    assert.equal(diffType.passengers[0].fields.type.status, 'review');
    assert.ok(diffType.passengers[0].fields.type.reasons.includes('CCCD_DOB_MISMATCH'));
  });
});
