import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parsePassengers } from '../src/parse.ts';

const OPTS = { flightDate: '2026-06-15', today: '2026-01-10', useCrf: false };

describe('Special names: ethnic minorities, foreigners, Nam/Nữ', () => {
  it('handles short ethnic minority names including lowercase unaccented "a su"', () => {
    const r1 = parsePassengers('A Sủ Mr 15/03/1995 014095123456', OPTS);
    assert.equal(r1.passengers.length, 1);
    assert.equal(r1.passengers[0].data.fullName, 'A SU');
    assert.equal(r1.passengers[0].data.gender, 'M');

    const r2 = parsePassengers('a su 15/03/1995 014095123456', OPTS);
    assert.equal(r2.passengers.length, 1);
    assert.equal(r2.passengers[0].data.fullName, 'A SU');
    assert.equal(r2.passengers[0].data.birthday, '1995-03-15');
    assert.equal(r2.passengers[0].data.documentCode, '014095123456');

    const r3 = parsePassengers('Em ơi đặt vé cho A Sủ sinh 15/03/1995 CCCD 014095123456', OPTS);
    assert.equal(r3.passengers.length, 1);
    assert.equal(r3.passengers[0].data.fullName, 'A SU');
  });

  it('handles Central Highlands & Northern ethnic names (apostrophe, multi-word, A infix)', () => {
    const cases: Array<[string, string, 'M' | 'F' | undefined]> = [
      ["H'Hen Niê Ms 15/05/1992 066192123456", 'H HEN NIE', 'F'],
      ["K'Bình Mr 12/08/1988 068088123456", 'K BINH', 'M'],
      ['Sùng A Phủ Nam 10/10/1990 011090123456', 'SUNG A PHU', 'M'],
      ['Giàng A Páo, Mr, 05/04/1985, 010085123456', 'GIANG A PAO', 'M'],
      ["Rơ Chăm H'Yến, Nữ, 22/07/1997, 064197123456", 'RO CHAM H YEN', 'F'],
      ['Y Bling Êban, Nam, 03/02/1993, 066093123456', 'Y BLING EBAN', 'M'],
      ['Lò Văn Pọm 14/09/1986 014086123456', 'LO VAN POM', undefined],
    ];
    for (const [text, expectedName, expectedGender] of cases) {
      const res = parsePassengers(text, OPTS);
      assert.equal(res.passengers.length, 1, `count mismatch on: ${text}`);
      assert.equal(res.passengers[0].fields.fullName.value, expectedName, `name mismatch on: ${text}`);
      if (expectedGender) {
        assert.equal(res.passengers[0].data.gender, expectedGender, `gender mismatch on: ${text}`);
      }
    }
  });

  it('preserves gender cue on inline Zalo message with "anh A Sủ" and "chị H\'Hen Niê"', () => {
    const res = parsePassengers(
      "Đặt giúp em 2 vé: anh A Sủ 15/03/1995 và chị H'Hen Niê 15/05/1992",
      OPTS,
    );
    assert.equal(res.passengers.length, 2);
    assert.equal(res.passengers[0].data.fullName, 'A SU');
    assert.equal(res.passengers[0].data.gender, 'M');
    assert.equal(res.passengers[1].data.fullName, 'H HEN NIE');
    assert.equal(res.passengers[1].data.gender, 'F');
  });

  it('handles Vietnamese names containing Nam, Nữ, Anh without stripping the name', () => {
    const cases: Array<[string, string, 'M' | 'F' | undefined]> = [
      ['Lê Văn Nam, Nam, 19/07/1991, 031091334455', 'LE VAN NAM', 'M'],
      ['Nguyễn Nam Mr 01/01/1990 001090123456', 'NGUYEN NAM', 'M'],
      ['Phạm Thanh Nữ, Nữ, 14/02/1994, 092194556677', 'PHAM THANH NU', 'F'],
      ['Trần Thị Nữ 08/03/1996 079196123456', 'TRAN THI NU', undefined],
      ['Nguyễn Nam Anh, Nam, 15/05/2000, 001200123456', 'NGUYEN NAM ANH', 'M'],
    ];
    for (const [text, expectedName, expectedGender] of cases) {
      const res = parsePassengers(text, OPTS);
      assert.equal(res.passengers.length, 1, `count mismatch on: ${text}`);
      assert.equal(res.passengers[0].data.fullName, expectedName, `name mismatch on: ${text}`);
      if (expectedGender) {
        assert.equal(res.passengers[0].data.gender, expectedGender, `gender mismatch on: ${text}`);
      }
    }
  });

  it('handles diverse foreign travelers (Arabic, Malaysian, Thai, Western, East Asian)', () => {
    const cases: Array<[string, string, string]> = [
      ['Mohamed Al-Mansoor Mr 12/03/1984 HC: P12345678', 'MOHAMED AL MANSOOR', 'P12345678'],
      ['Rizal Bin Ahmad Male 20/06/1991 A98765432', 'RIZAL BIN AHMAD', 'A98765432'],
      ['Somchai Prasert Mr 09/11/1987 AA1234567', 'SOMCHAI PRASERT', 'AA1234567'],
      ["O'Connor Jean-Luc Mr 1988-11-22 AB1234567", 'O CONNOR JEAN LUC', 'AB1234567'],
      ['KIM MIN JUN, male, 22/11/1990, M99887766', 'KIM MIN JUN', 'M99887766'],
    ];
    for (const [text, expectedName, expectedDoc] of cases) {
      const res = parsePassengers(text, OPTS);
      assert.equal(res.passengers.length, 1, `count mismatch on: ${text}`);
      assert.equal(res.passengers[0].data.fullName, expectedName, `name mismatch on: ${text}`);
      assert.equal(res.passengers[0].data.documentCode, expectedDoc, `doc mismatch on: ${text}`);
    }
  });
});
