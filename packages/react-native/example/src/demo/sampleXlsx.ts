/* eslint-disable no-bitwise */
/**
 * Minimal pure-TS uncompressed (STORE) ZIP + OOXML `.xlsx` builder for the
 * example app so users can test `readPassengersFromXlsx` from
 * `@datacomvn/tiny-aero-ner` without extra dependencies.
 */

export interface SampleSheetSpec {
  readonly name: string;
  readonly rows: readonly (readonly (
    | string
    | number
    | null
    | { readonly s: number }
    | { readonly dateSerial: number }
  )[])[];
  readonly hidden?: boolean;
}

export interface SampleXlsxSpec {
  readonly sharedStrings?: readonly string[];
  readonly sheets: readonly SampleSheetSpec[];
  readonly use1904?: boolean;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function encodeUtf8(str: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < str.length; i += 1) {
    let code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        i += 1;
      }
    }
    if (code < 0x80) {
      out.push(code);
    } else if (code < 0x800) {
      out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      out.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
    } else {
      out.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
    }
  }
  return new Uint8Array(out);
}

function writeU16(buf: Uint8Array, off: number, val: number): void {
  buf[off] = val & 0xff;
  buf[off + 1] = (val >>> 8) & 0xff;
}

function writeU32(buf: Uint8Array, off: number, val: number): void {
  buf[off] = val & 0xff;
  buf[off + 1] = (val >>> 8) & 0xff;
  buf[off + 2] = (val >>> 16) & 0xff;
  buf[off + 3] = (val >>> 24) & 0xff;
}

function buildStoreZip(entries: Record<string, Uint8Array>): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  const names = Object.keys(entries);
  for (const name of names) {
    const nameBytes = encodeUtf8(name);
    const data = entries[name];
    const sum = crc32(data);

    const local = new Uint8Array(30 + nameBytes.length);
    writeU32(local, 0, 0x04034b50);
    writeU16(local, 4, 20);
    writeU16(local, 6, 0x0800); // UTF-8
    writeU16(local, 8, 0); // STORE
    writeU32(local, 14, sum);
    writeU32(local, 18, data.length);
    writeU32(local, 22, data.length);
    writeU16(local, 26, nameBytes.length);
    local.set(nameBytes, 30);

    const central = new Uint8Array(46 + nameBytes.length);
    writeU32(central, 0, 0x02014b50);
    writeU16(central, 4, 20);
    writeU16(central, 6, 20);
    writeU16(central, 8, 0x0800); // UTF-8
    writeU16(central, 10, 0); // STORE
    writeU32(central, 16, sum);
    writeU32(central, 20, data.length);
    writeU32(central, 24, data.length);
    writeU16(central, 28, nameBytes.length);
    writeU32(central, 42, offset);
    central.set(nameBytes, 46);

    localParts.push(local, data);
    centralParts.push(central);
    offset += local.length + data.length;
  }

  let centralSize = 0;
  for (const p of centralParts) centralSize += p.length;

  const end = new Uint8Array(22);
  writeU32(end, 0, 0x06054b50);
  writeU16(end, 8, names.length);
  writeU16(end, 10, names.length);
  writeU32(end, 12, centralSize);
  writeU32(end, 16, offset);

  const total = offset + centralSize + end.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of localParts) {
    out.set(p, pos);
    pos += p.length;
  }
  for (const p of centralParts) {
    out.set(p, pos);
    pos += p.length;
  }
  out.set(end, pos);
  return out;
}

function colLetter(colIdx: number): string {
  let n = colIdx + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildSampleXlsx(spec: SampleXlsxSpec): Uint8Array {
  const entries: Record<string, Uint8Array> = {};
  const wbSheetsXml = spec.sheets
    .map(
      (s, i) =>
        `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"${s.hidden ? ' state="hidden"' : ''}/>`
    )
    .join('');

  entries['xl/workbook.xml'] = encodeUtf8(
    `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr date1904="${spec.use1904 ? '1' : '0'}"/><sheets>${wbSheetsXml}</sheets></workbook>`
  );

  const relsXml = spec.sheets
    .map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
    )
    .join('');
  entries['xl/_rels/workbook.xml.rels'] = encodeUtf8(
    `<?xml version="1.0" encoding="UTF-8"?><Relationships>${relsXml}</Relationships>`
  );

  entries['xl/styles.xml'] = encodeUtf8(
    '<?xml version="1.0" encoding="UTF-8"?><styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>'
  );

  const sharedStrings = spec.sharedStrings ?? [];
  if (sharedStrings.length > 0) {
    const siXml = sharedStrings
      .map((t) => `<si><t>${escapeXml(t)}</t></si>`)
      .join('');
    entries['xl/sharedStrings.xml'] = encodeUtf8(
      `<?xml version="1.0" encoding="UTF-8"?><sst>${siXml}</sst>`
    );
  }

  spec.sheets.forEach((sheet, i) => {
    const rowsXml = sheet.rows
      .map((row, rIdx) => {
        const cellsXml = row
          .map((cell, cIdx) => {
            if (cell === null) return '';
            const ref = `${colLetter(cIdx)}${rIdx + 1}`;
            if (typeof cell === 'object' && 's' in cell) {
              return `<c r="${ref}" t="s"><v>${cell.s}</v></c>`;
            }
            if (typeof cell === 'object' && 'dateSerial' in cell) {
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
    entries[`xl/worksheets/sheet${i + 1}.xml`] = encodeUtf8(
      `<?xml version="1.0" encoding="UTF-8"?><worksheet><sheetData>${rowsXml}</sheetData></worksheet>`
    );
  });

  return buildStoreZip(entries);
}
