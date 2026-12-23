import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parsePassengers } from '../src/parse.ts';
import { decodeCrf, loadCrfModel } from '../src/crf/viterbi.ts';
import { CRF_WEIGHTS_BASE64 } from '../src/crf/weights.generated.ts';
import { extractSequenceFeatures } from '../src/crf/features.ts';
import { tokenize } from '../src/tokenize.ts';

const OPTS = { flightDate: '2026-06-15', today: '2026-01-10', useCrf: false };

describe('Opus 5.6 code-review P0/P1 regressions', () => {
  it('P0-1: does NOT lose DOB after given name "Hân" (folded "han" != "hạn")', () => {
    const res = parsePassengers('Bùi Thị Ngọc Hân 17/12/1987 CCCD 079187915243', OPTS);
    assert.equal(res.passengers.length, 1);
    assert.equal(res.passengers[0].data.fullName, 'BUI THI NGOC HAN');
    assert.equal(res.passengers[0].data.birthday, '1987-12-17');
    assert.equal(res.passengers[0].data.documentCode, '079187915243');
  });

  it('P0-2: preserves surname "Đoàn" ("Đoàn Văn Hậu")', () => {
    const res = parsePassengers('Đoàn Văn Hậu, Mr, 01/01/1995, 001095123456', OPTS);
    assert.equal(res.passengers.length, 1);
    assert.equal(res.passengers[0].data.fullName, 'DOAN VAN HAU');
    assert.equal(res.passengers[0].data.surname, 'DOAN');
  });

  it('P0-3: preserves lowercase unaccented/accented Vietnamese names ("nguyen van an", "trần thị hoa", "tran thi lan")', () => {
    const cases: Array<[string, string]> = [
      ['nguyen van an 15/03/1995 001095123456', 'NGUYEN VAN AN'],
      ['trần thị hoa 20/08/1992 079192654321', 'TRAN THI HOA'],
      ['tran thi lan 04/05/1993 048193112233', 'TRAN THI LAN'],
    ];
    for (const [text, expected] of cases) {
      const res = parsePassengers(text, OPTS);
      assert.equal(res.passengers.length, 1, text);
      assert.equal(res.passengers[0].data.fullName, expected, text);
    }
  });

  it('P0-4: keeps full name for "Trần Phương Nam", "Lê Bảo Nam", "Nguyễn Nhật Nam", "Nguyễn Văn Sinh"', () => {
    for (const [text, expected] of [
      ['Trần Phương Nam 15/03/1995 001095123456', 'TRAN PHUONG NAM'],
      ['Lê Bảo Nam 15/03/1995 001095123456', 'LE BAO NAM'],
      ['Nguyễn Nhật Nam 15/03/1995 001095123456', 'NGUYEN NHAT NAM'],
      ['Nguyễn Văn Sinh 15/03/1995 001095123456', 'NGUYEN VAN SINH'],
    ] as const) {
      const res = parsePassengers(text, OPTS);
      assert.equal(res.passengers.length, 1, text);
      assert.equal(res.passengers[0].data.fullName, expected, text);
    }
  });

  it('P0-6: table never mistakes "Ngày cấp" column for DOB', () => {
    const input = [
      'STT\tHọ tên\tNgày sinh\tNgày cấp\tCCCD',
      '1\tNguyễn Văn An\t15/03/1995\t10/05/2024\t001095123456',
      '2\tTrần Thị Bình\t20/08/1992\t12/06/2023\t079192654321',
    ].join('\n');
    const res = parsePassengers(input, OPTS);
    assert.equal(res.passengers.length, 2);
    assert.equal(res.passengers[0].data.birthday, '1995-03-15');
    assert.equal(res.passengers[0].data.type, 'ADT');
    assert.equal(res.passengers[1].data.birthday, '1992-08-20');
  });

  it('P0-7: mixed comma-list keeps short row (demo vn_role_names preset returns 4/4)', () => {
    const input = [
      'Nguyễn Hoàng Anh 12/05/1996 048196112233',
      'Lê Văn Nam, Mr, 19/07/1991, 031091334455',
      'Phạm Thanh Nữ, Ms, 14/02/1994, 092194556677',
      'Châu Trọng Lộc, Nam, 18/09/1961, 031061015775',
    ].join('\n');
    const res = parsePassengers(input, OPTS);
    assert.equal(res.passengers.length, 4);
  });

  it('P0-8: mixed GDS NM1 line + normal passenger line keeps both passengers', () => {
    const input = [
      'NM1NGUYEN/VAN AN MR',
      'Trần Thị Bình MS 20/08/1992 079192654321',
    ].join('\n');
    const res = parsePassengers(input, OPTS);
    assert.equal(res.passengers.length, 2);
    assert.equal(res.passengers[0].data.fullName, 'NGUYEN VAN AN');
    assert.equal(res.passengers[1].data.fullName, 'TRAN THI BINH');
  });

  it('P0-9: contact line does NOT leak Bình passport onto An', () => {
    const input = [
      'Nguyễn Văn An 15/03/1995',
      'Liên hệ: Trần Thị Bình C1234567',
    ].join('\n');
    const res = parsePassengers(input, OPTS);
    assert.equal(res.passengers.length, 1);
    assert.equal(res.passengers[0].data.fullName, 'NGUYEN VAN AN');
    assert.equal(res.passengers[0].data.documentCode, undefined);
    assert.ok(res.warnings.includes('UNASSIGNED_TOKENS_DROPPED'));
  });

  it('P1: greeting "chị ơi" and "nhà chị" do NOT flip husband gender to F', () => {
    const r1 = parsePassengers('chị ơi book cho em Nguyễn Văn An 15/03/1995 001095123456', OPTS);
    assert.equal(r1.passengers.length, 1);
    assert.notEqual(r1.passengers[0].data.gender, 'F');

    const r2 = parsePassengers(
      'Em ơi đặt vé cho nhà chị nhé:\n1. Chồng Đặng Minh Tuấn 09/07/1983 CCCD 079083804132',
      OPTS,
    );
    assert.equal(r2.passengers.length, 1);
    assert.notEqual(r2.passengers[0].data.gender, 'F');
  });

  it('P1: CCCD/DOB mismatch flags BOTH document AND birthday as review', () => {
    const res = parsePassengers('Nguyen Van An Mr 15/03/1995 001090123456', OPTS);
    assert.equal(res.passengers[0].fields.documentCode.status, 'review');
    assert.equal(res.passengers[0].fields.birthday.status, 'review');
  });

  it('P1: Forward-Backward BIO-masked marginals stay valid in [0, 1]', () => {
    const model = loadCrfModel(CRF_WEIGHTS_BASE64);
    assert.ok(model);
    const { tokens } = tokenize('Anh Nguyễn Văn An, sinh 15/03/1995, CCCD 001095123456');
    const dec = decodeCrf(model!, extractSequenceFeatures(tokens));
    for (let t = 0; t < dec.labels.length; t++) {
      assert.ok(dec.marginals[t] >= 0 && dec.marginals[t] <= 1);
      if (t === 0) assert.ok(!dec.labels[t].startsWith('I-'));
    }
  });
});
