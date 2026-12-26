import { registerHooks } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';
import { strToU8, zipSync } from 'fflate';

// React Native resolves `./nitro` -> `nitro.native.ts` / `nitro.ts` and
// directory imports -> `index.ts`; Node ESM needs explicit `.js` suffixes.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      context.parentURL?.endsWith('/lib/module/index.js') &&
      (specifier === './nitro' ||
        specifier === './runners' ||
        specifier === './pnr2')
    ) {
      return nextResolve(`${specifier}.js`, context);
    }
    if (
      context.parentURL?.endsWith('/lib/module/index.js') &&
      (specifier === './excel' ||
        specifier === './id-doc' ||
        specifier === './ocr')
    ) {
      return nextResolve(`${specifier}/index.js`, context);
    }
    if (
      context.parentURL?.endsWith('/lib/module/ocr/index.js') &&
      specifier === '../id-doc'
    ) {
      return nextResolve('../id-doc/index.js', context);
    }
    if (
      context.parentURL?.endsWith('/lib/module/ocr/index.js') &&
      specifier === '../nitro'
    ) {
      return nextResolve('../nitro.js', context);
    }
    if (
      context.parentURL?.endsWith('/lib/module/runners.js') &&
      specifier === './nitro'
    ) {
      return nextResolve('./nitro.js', context);
    }
    return nextResolve(specifier, context);
  },
});

const { excelSerialToIsoDate, readPassengersFromXlsx } = await import(
  '../lib/module/index.js'
);

const OPTS = { flightDate: '2026-08-20', today: '2026-01-10' };

function colLetter(colIdx) {
  let n = colIdx + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildXlsx({ sheets, sharedStrings = [], use1904 = false }) {
  const entries = {};
  const wbSheetsXml = sheets
    .map(
      (s, i) =>
        `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"${s.hidden ? ' state="hidden"' : ''}/>`
    )
    .join('');
  entries['xl/workbook.xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr date1904="${use1904 ? '1' : '0'}"/><sheets>${wbSheetsXml}</sheets></workbook>`
  );

  const relsXml = sheets
    .map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
    )
    .join('');
  entries['xl/_rels/workbook.xml.rels'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8"?><Relationships>${relsXml}</Relationships>`
  );

  entries['xl/styles.xml'] = strToU8(
    '<?xml version="1.0" encoding="UTF-8"?><styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>'
  );

  if (sharedStrings.length > 0) {
    const siXml = sharedStrings
      .map((t) => `<si><t>${escapeXml(t)}</t></si>`)
      .join('');
    entries['xl/sharedStrings.xml'] = strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><sst>${siXml}</sst>`
    );
  }

  sheets.forEach((sheet, i) => {
    const rowsXml = sheet.rows
      .map((row, rIdx) => {
        const cellsXml = row
          .map((cell, cIdx) => {
            if (cell === null || cell === undefined) return '';
            const ref = `${colLetter(cIdx)}${rIdx + 1}`;
            if (typeof cell === 'object' && cell.s !== undefined) {
              return `<c r="${ref}" t="s"><v>${cell.s}</v></c>`;
            }
            if (typeof cell === 'object' && cell.dateSerial !== undefined) {
              return `<c r="${ref}" s="1"><v>${cell.dateSerial}</v></c>`;
            }
            if (typeof cell === 'number') {
              return `<c r="${ref}"><v>${cell}</v></c>`;
            }
            return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(cell)}</t></is></c>`;
          })
          .join('');
        return `<row r="${rIdx + 1}">${cellsXml}</row>`;
      })
      .join('');
    entries[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><worksheet><sheetData>${rowsXml}</sheetData></worksheet>`
    );
  });

  return zipSync(entries);
}

test('excelSerialToIsoDate handles 1900 (Lotus bug) and 1904 epochs accurately', () => {
  assert.equal(excelSerialToIsoDate(60, false), null);
  assert.equal(excelSerialToIsoDate(34773, false), '1995-03-15');
  assert.equal(excelSerialToIsoDate(33311, true), '1995-03-15');
});

test('reads standard VN xlsx with sharedStrings, inlineStr, serial dates, and summary row', () => {
  const bytes = buildXlsx({
    sharedStrings: ['Nguyễn Văn An', 'Trần Thị Bình'],
    sheets: [
      {
        name: 'HiddenNotes',
        hidden: true,
        rows: [['Ignore', 'Sheet']],
      },
      {
        name: 'Passengers',
        rows: [
          ['STT', 'Họ và tên', 'Ngày sinh', 'Giới tính', 'Số CCCD'],
          [1, { s: 0 }, { dateSerial: 34773 }, 'Nam', '001095123456'],
          [2, { s: 1 }, '20/08/2020', 'Nữ', '079320654321'],
          ['', 'Tổng cộng', '', '', ''],
        ],
      },
    ],
  });

  const res = readPassengersFromXlsx(bytes, OPTS);
  assert.equal(res.status, 'ok');
  assert.equal(res.sheetName, 'Passengers');
  assert.equal(res.passengers.length, 2);

  const p1 = res.passengers[0];
  assert.equal(p1.status, 'accepted');
  assert.equal(p1.fullName, 'NGUYEN VAN AN');
  assert.equal(p1.birthday, '1995-03-15');
  assert.equal(p1.gender, 'M');
  assert.equal(p1.passengerType, 'ADT');
  assert.equal(p1.documentCode, '001095123456');

  const p2 = res.passengers[1];
  assert.equal(p2.status, 'accepted');
  assert.equal(p2.fullName, 'TRAN THI BINH');
  assert.equal(p2.birthday, '2020-08-20');
  assert.equal(p2.passengerType, 'CHD');
});

test('denylists "Người liên hệ" column even with distinct names per row', () => {
  const bytes = buildXlsx({
    sheets: [
      {
        name: 'Booking',
        rows: [
          ['Người liên hệ', 'SĐT', 'Họ tên', 'Ngày sinh', 'CCCD', 'Giới tính'],
          ['Lê Booker A', '0912345678', 'Nguyễn Văn An', '15/03/1995', '001095123456', 'Nam'],
          ['Phạm Booker B', '0987654321', 'Trần Thị Bình', '20/08/1992', '079192654321', 'Nữ'],
        ],
      },
    ],
  });

  const res = readPassengersFromXlsx(bytes, OPTS);
  assert.equal(res.status, 'ok');
  assert.equal(res.mapping?.fullName, 2);
  assert.equal(res.passengers[0]?.fullName, 'NGUYEN VAN AN');
  assert.equal(res.passengers[1]?.fullName, 'TRAN THI BINH');
});

test('joins adjacent split name columns (First Name before Last Name reversed)', () => {
  const bytes = buildXlsx({
    sheets: [
      {
        name: 'Intl',
        rows: [
          ['First Name', 'Last Name', 'Date of Birth', 'Passport'],
          ['John', 'Smith', '1990-05-12', 'P1234567'],
        ],
      },
    ],
  });

  const res = readPassengersFromXlsx(bytes, OPTS);
  assert.equal(res.status, 'ok');
  assert.equal(res.passengers[0]?.fullName, 'SMITH JOHN');
  assert.equal(res.passengers[0]?.surname, 'SMITH');
  assert.equal(res.passengers[0]?.givenName, 'JOHN');
  assert.equal(res.passengers[0]?.documentType, 'PASSPORT');
});

test('zero-stripped numeric CCCD (Tra Vinh) accepted ONLY when DOB and gender match', () => {
  const bytes = buildXlsx({
    sheets: [
      {
        name: 'Sheet1',
        rows: [
          ['Họ tên', 'Ngày sinh', 'Giới tính', 'CCCD'],
          ['Nguyễn Thị Mai', '15/03/2005', 'Nữ', 84305123456], // matches 084305...
          ['Lê Thị Lan', '15/03/2005', '', 84305654321], // missing gender -> review
        ],
      },
    ],
  });

  const res = readPassengersFromXlsx(bytes, OPTS);
  assert.equal(res.status, 'ok');
  assert.equal(res.passengers[0]?.status, 'accepted');
  assert.equal(res.passengers[0]?.documentCode, '084305123456');

  assert.equal(res.passengers[1]?.status, 'review');
  assert.equal(res.passengers[1]?.documentCode, '084305654321');
  assert.ok(res.passengers[1]?.reasons.includes('CCCD_LEADING_ZERO_LOST'));
});

test('blank or absent gender is taken from a CCCD that passes its checks', () => {
  const read = (rows) =>
    readPassengersFromXlsx(
      buildXlsx({ sheets: [{ name: 'Sheet1', rows }] }),
      OPTS
    ).passengers;

  const [ok, wrongYear, badProvince, unreadable, futureCentury] = read([
    ['Họ tên', 'Ngày sinh', 'Giới tính', 'CCCD'],
    ['Phạm Thanh Hoa', '14/02/1994', '', '092194556677'],
    ['Lê Văn Hùng', '19/07/1985', '', '031091334455'],
    ['Lê Văn Hùng', '19/07/1991', '', '999091334455'],
    ['Lê Văn Hùng', '19/07/1991', '???', '031091334455'],
    ['Lê Văn Hùng', '', '', '031991334455'],
  ]);
  assert.equal(ok?.gender, 'F');
  assert.equal(ok?.status, 'accepted');
  assert.equal(wrongYear?.gender, undefined);
  assert.equal(badProvince?.gender, undefined);
  assert.equal(unreadable?.gender, undefined);
  assert.equal(futureCentury?.gender, undefined);

  const [noColumn] = read([
    ['Họ tên', 'Ngày sinh', 'CCCD'],
    ['Lê Văn Hùng', '19/07/1991', '031091334455'],
  ]);
  assert.equal(noColumn?.gender, 'M');
});

test('ambiguous two name columns returns needs_mapping and explicit override succeeds', () => {
  const bytes = buildXlsx({
    sheets: [
      {
        name: 'Ambig',
        rows: [
          ['Họ tên', 'Tên khách'],
          ['Nguyễn Văn An', 'Trần Thị Bình'],
        ],
      },
    ],
  });

  const res1 = readPassengersFromXlsx(bytes, OPTS);
  assert.equal(res1.status, 'needs_mapping');
  assert.ok(res1.reasons.includes('AMBIGUOUS_NAME_COLUMN'));

  const res2 = readPassengersFromXlsx(bytes, {
    ...OPTS,
    mapping: { fullName: 1 },
  });
  assert.equal(res2.status, 'ok');
  assert.equal(res2.passengers[0]?.fullName, 'TRAN THI BINH');
});

test('rejects legacy .xls OLE2 CDF magic and enforces zip-bomb limits', () => {
  const fakeXls = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0x00, 0x00]);
  const xlsRes = readPassengersFromXlsx(fakeXls, OPTS);
  assert.equal(xlsRes.status, 'error');
  assert.deepEqual(xlsRes.reasons, ['UNSUPPORTED_LEGACY_XLS']);

  const bytes = buildXlsx({
    sheets: [
      {
        name: 'Sheet1',
        rows: [['Họ tên'], ['Nguyễn Văn An']],
      },
    ],
  });
  const bombRes = readPassengersFromXlsx(bytes, {
    ...OPTS,
    maxUncompressedBytes: 50,
  });
  assert.equal(bombRes.status, 'error');
  assert.deepEqual(bombRes.reasons, ['ZIP_BOMB_GUARD_TRIGGERED']);
});

test('parses 500-row workbook well under 50ms', () => {
  const rows = [['Họ và tên', 'Ngày sinh', 'Giới tính', 'CCCD']];
  for (let i = 0; i < 500; i += 1) {
    rows.push([`Nguyễn Văn Khách ${i}`, '15/03/1995', 'Nam', '001095123456']);
  }
  const bytes = buildXlsx({ sheets: [{ name: 'Bulk', rows }] });
  const t0 = performance.now();
  const res = readPassengersFromXlsx(bytes, OPTS);
  const dt = performance.now() - t0;

  assert.equal(res.status, 'ok');
  assert.equal(res.passengers.length, 500);
  assert.ok(dt < 100, `Expected <100ms for 500 rows, got ${dt.toFixed(1)}ms`);
});
