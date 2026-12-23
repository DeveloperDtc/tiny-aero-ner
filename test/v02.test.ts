import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parsePassengers } from '../src/parse.ts';

const OPTS = { flightDate: '2026-06-15', today: '2026-01-10', useCrf: false };

describe('v0.2 structural parsers & fixes', () => {
  it('parses GDS NM1 / 1.1 lines with glued titles and SSR DOCS without phantom pax', () => {
    const input = [
      'NM1NGUYEN/VAN ANMR',
      'SSR DOCS VN HK1 P/VNM/C1234567/VNM/15MAR95/M/15MAR30/NGUYEN/VAN AN',
      '1.1TRAN/THI BINH MS',
    ].join('\n');
    const res = parsePassengers(input, OPTS);
    assert.equal(res.passengers.length, 2);
    assert.equal(res.passengers[0].fields.fullName.value, 'NGUYEN VAN AN');
    assert.equal(res.passengers[0].data.gender, 'M');
    assert.equal(res.passengers[0].data.documentCode, 'C1234567');
    assert.equal(res.passengers[0].data.documentType, 'PASSPORT');
    assert.equal(res.passengers[0].fields.birthday.value, '1995-03-15');
    assert.equal(res.passengers[1].data.fullName, 'TRAN THI BINH');
    assert.equal(res.passengers[1].data.gender, 'F');
  });

  it('parses Excel TSV with header row and M/F gender column', () => {
    const input = [
      'STT\tHọ tên\tGiới tính\tNgày sinh\tCCCD',
      '1\tNguyễn Văn An\tM\t15/03/1995\t001095123456',
      '2\tTrần Thị Bình\tF\t20/08/1992\t079192654321',
    ].join('\n');
    const res = parsePassengers(input, OPTS);
    assert.equal(res.passengers.length, 2);
    assert.equal(res.passengers[0].data.fullName, 'NGUYEN VAN AN');
    assert.equal(res.passengers[0].data.gender, 'M');
    assert.equal(res.passengers[0].data.documentCode, '001095123456');
    assert.equal(res.passengers[1].data.gender, 'F');
  });

  it('parses pipe table with isolated Vietnamese role word (| chị |)', () => {
    const input = [
      '1 | Tạ Diệu Ngân | chị | 28-07-1956 | 031156123456',
      '2 | Lâm Tiến Vinh | anh | 10-05-1990 | 001090654321',
    ].join('\n');
    const res = parsePassengers(input, OPTS);
    assert.equal(res.passengers.length, 2);
    assert.equal(res.passengers[0].data.gender, 'F');
    assert.equal(res.passengers[1].data.gender, 'M');
  });

  it('parses CSV table with split Họ / Tên columns', () => {
    const input = [
      'STT,Họ,Tên,Giới tính,Ngày sinh,CCCD',
      '1,Lê,Minh Tuấn,Nam,12/09/1989,036089112233',
      '2,Phạm,Thị Lan,Nữ,04/05/1993,048193445566',
    ].join('\n');
    const res = parsePassengers(input, OPTS);
    assert.equal(res.passengers.length, 2);
    assert.equal(res.passengers[0].data.fullName, 'LE MINH TUAN');
    assert.equal(res.passengers[0].data.surname, 'LE');
    assert.equal(res.passengers[0].data.givenName, 'MINH TUAN');
  });

  it('handles DOB-before-name column paste without swapping pax 1 & pax 2', () => {
    const input = [
      '15/03/1995',
      '20/08/1992',
      'Nguyễn Văn An',
      'Trần Thị Bình',
    ].join('\n');
    const res = parsePassengers(input, OPTS);
    assert.equal(res.passengers.length, 2);
    assert.equal(res.passengers[0].fields.fullName.value, 'NGUYEN VAN AN');
    assert.equal(res.passengers[0].fields.birthday.value, '1995-03-15');
    assert.equal(res.passengers[0].needsReview, true);
    assert.equal(res.passengers[1].fields.birthday.value, '1992-08-20');
  });

  it('always flags column paste as COLUMN_PASTE_REVIEW (even when CCCD birth-years match)', () => {
    const input = [
      'Nguyễn Văn An',
      'Trần Thị Bình',
      '15/03/1995',
      '20/08/1992',
      '001095123456',
      '079192654321',
    ].join('\n');
    const res = parsePassengers(input, OPTS);
    assert.equal(res.passengers.length, 2);
    assert.equal(res.passengers[0].fields.fullName.value, 'NGUYEN VAN AN');
    assert.equal(res.passengers[0].fields.birthday.value, '1995-03-15');
    assert.equal(res.passengers[0].fields.documentCode.value, '001095123456');
    assert.equal(res.passengers[0].needsReview, true);
    assert.ok(res.warnings.includes('COLUMN_PASTE_REVIEW'));
  });

  it('flags OCR-repaired DOB (O1/03/1995 and 15//03/1995) as review', () => {
    const r1 = parsePassengers('Nguyen Van An Mr O1/03/1995', OPTS);
    assert.equal(r1.passengers[0].fields.birthday.value, '1995-03-01');
    assert.equal(r1.passengers[0].fields.birthday.status, 'review');

    const r2 = parsePassengers('Nguyen Van An Mr 15//03/1995', OPTS);
    assert.equal(r2.passengers[0].fields.birthday.value, '1995-03-15');
    assert.equal(r2.passengers[0].fields.birthday.status, 'review');
  });

  it('rejects pure chat/price-quote messages with zero passengers', () => {
    const r = parsePassengers('Check giúp em vé SG HN ngày 25/06 có rẻ không ạ?', OPTS);
    assert.equal(r.passengers.length, 0);
  });

  it('strips kinship prefixes (Bố / Mẹ / Vợ / Chồng / Con) cleanly', () => {
    const input = [
      'Bố: Nguyễn Văn Hùng, 01/01/1965',
      'Mẹ: Trần Thị Mai, 02/02/1968',
      'Con: Nguyễn Minh Khang, 10/04/2020',
    ].join('\n');
    const res = parsePassengers(input, OPTS);
    assert.equal(res.passengers.length, 3);
    assert.equal(res.passengers[0].data.fullName, 'NGUYEN VAN HUNG');
    assert.equal(res.passengers[1].data.fullName, 'TRAN THI MAI');
    assert.equal(res.passengers[2].data.fullName, 'NGUYEN MINH KHANG');
  });
});
