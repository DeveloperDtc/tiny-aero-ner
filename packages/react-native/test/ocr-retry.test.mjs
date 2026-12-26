import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const dimsCalled = [];
let responder = () => JSON.stringify({ error: 'unset' });

const mockNitroUrl = 'data:text/javascript,' + encodeURIComponent(`
  export function getTinyAeroNerOcrHybridObject() {
    return {
      getOcrStatus: async () => JSON.stringify({ platform: 'ios', engine: 'apple-vision', ready: true }),
      scanImageRaw: async (uri, dim) => globalThis.__mockOcrScan(uri, dim),
      openDocumentScanner: async (pages) => globalThis.__mockScanner(pages),
    };
  }
`);

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier === '../nitro' &&
      context.parentURL?.endsWith('/lib/module/ocr/index.js')
    ) {
      return { url: mockNitroUrl, shortCircuit: true };
    }
    if (
      specifier === '../id-doc' &&
      context.parentURL?.endsWith('/lib/module/ocr/index.js')
    ) {
      return nextResolve('../id-doc/index.js', context);
    }
    return nextResolve(specifier, context);
  },
});

globalThis.__mockOcrScan = (uri, dim) => {
  dimsCalled.push(dim);
  return responder(uri, dim);
};

const { openDocumentScanner, scanDocument } = await import('../lib/module/ocr/index.js');

const OPTS = { flightDate: '2026-08-20', today: '2026-01-10' };

test('P1-1: retries at 3200px when 2048px downscaled photo fell back to ocr-text', async () => {
  dimsCalled.length = 0;
  responder = (_uri, dim) => {
    if (dim === 2048) {
      return JSON.stringify({
        width: 2048,
        height: 1536,
        qrPayloads: [],
        textLines: [
          'CĂN CƯỚC CÔNG DÂN',
          'Số / No.: 001095123456',
          'Họ và tên / Full name: NGUYỄN VĂN AN',
          'Ngày sinh / Date of birth: 15/03/1995',
          'Giới tính / Sex: Nam',
        ],
      });
    }
    return JSON.stringify({
      width: 3200,
      height: 2400,
      qrPayloads: ['001095123456||Nguyễn Văn An|15031995|Nam|Hà Nội|10052021'],
      textLines: [],
    });
  };

  const res = await scanDocument('file:///tmp/front.heic', OPTS);
  assert.deepEqual(dimsCalled, [2048, 3200]);
  assert.equal(res.source, 'qr');
  assert.equal(res.status, 'accepted');
});

test('P1-1: keeps full ocr-text front when 3200px retry downgrades to back-metadata-only', async () => {
  dimsCalled.length = 0;
  responder = (_uri, dim) => {
    if (dim === 2048) {
      return JSON.stringify({
        width: 2048,
        height: 1536,
        qrPayloads: [],
        textLines: [
          'CĂN CƯỚC CÔNG DÂN',
          'Số / No.: 001095123456',
          'Họ và tên / Full name: NGUYỄN VĂN AN',
          'Ngày sinh / Date of birth: 15/03/1995',
          'Giới tính / Sex: Nam',
        ],
      });
    }
    return JSON.stringify({
      width: 3200,
      height: 2400,
      qrPayloads: [],
      textLines: ['Ngày cấp / Date of issue: 10/05/2021', 'Nơi cấp: Bộ Công an'],
    });
  };

  const res = await scanDocument('file:///tmp/front2.heic', OPTS);
  assert.deepEqual(dimsCalled, [2048, 3200]);
  assert.equal(res.source, 'ocr-text');
  assert.equal(res.passenger?.documentCode, '001095123456');
});

const PASSPORT_MRZ = [
  'P<VNMNGUYEN<<VAN<AN<<<<<<<<<<<<<<<<<<<<<<<<<',
  'C1234567<0VNM9503157M3205105<<<<<<<<<<<<<<<2',
];
const PASSPORT_PRINT = ['Họ và tên', 'NGUYEN VAN AN', 'C1234567'];
const scanOnce = (raw) => {
  responder = () =>
    JSON.stringify({ width: 1200, height: 900, qrPayloads: [], ...raw });
  return scanDocument('file:///tmp/passport.jpg', OPTS);
};

test('MRZ model rows replace misread OCR rows; printed text still has to agree', async () => {
  const misread = ['P<VNMNGUYEN<<VANKAN<<<<<', '<<<<', 'C1234567<OVNM950315'];
  const base = { textLines: [...PASSPORT_PRINT, ...misread] };
  assert.equal((await scanOnce(base)).status, 'rejected');

  const ok = await scanOnce({ ...base, mrzLines: PASSPORT_MRZ });
  assert.equal(ok.status, 'accepted');
  assert.equal(ok.passenger?.documentCode, 'C1234567');
  assert.equal(ok.passenger?.fullName, 'NGUYEN VAN AN');

  // The model alone is never enough: no printed name and number -> review.
  const alone = await scanOnce({ textLines: misread, mrzLines: PASSPORT_MRZ });
  assert.equal(alone.status, 'review');

  // A wrong character from the model fails the check digit -> review.
  const wrong = await scanOnce({
    ...base,
    mrzLines: [PASSPORT_MRZ[0], PASSPORT_MRZ[1].replace('950315', '950215')],
  });
  assert.notEqual(wrong.status, 'accepted');
});

test('straightened text is used only when it reads better', async () => {
  const good = [...PASSPORT_PRINT, ...PASSPORT_MRZ];
  const poor = ['NGUYEN VAN', 'C1234567', ...PASSPORT_MRZ];
  for (const raw of [
    { textLines: poor, flatTextLines: good },
    { textLines: good, flatTextLines: poor },
    { textLines: good, flatTextLines: [] },
  ]) {
    assert.equal((await scanOnce(raw)).status, 'accepted');
  }
  // An old CMND keeps its own message when the second reading finds nothing.
  const cmnd = await scanOnce({
    textLines: ['CHỨNG MINH NHÂN DÂN'],
    flatTextLines: ['abc'],
  });
  assert.deepEqual(cmnd.reasons, ['CMND_NO_LONGER_VALID']);
});

test('openDocumentScanner passes the page limit and never throws', async () => {
  const pages = [];
  globalThis.__mockScanner = (n) => {
    pages.push(n);
    return JSON.stringify({ status: 'ok', uris: ['file:///a.jpg'] });
  };
  assert.deepEqual(await openDocumentScanner(), {
    status: 'ok',
    uris: ['file:///a.jpg'],
  });
  await openDocumentScanner({ pageLimit: 5 });
  assert.deepEqual(pages, [2, 5]);

  globalThis.__mockScanner = () => {
    throw new Error('no activity');
  };
  assert.deepEqual(await openDocumentScanner(), {
    status: 'unavailable',
    uris: [],
  });
});

test('on a tie the MRZ model wins, unless its name row has digits', async () => {
  // Back of a CCCD: always review, so both readings tie.
  const rows = [
    'IDVNM1916649781031191664978<<1',
    '9104118F3503155VNM<<<<<<<<<<<6',
  ];
  const scan = (ocrName, modelName) =>
    scanOnce({
      textLines: ['Date, month, year: 10/05/2021', ...rows, ocrName],
      mrzLines: [...rows, modelName],
    });
  const clean = 'DANG<<QUOC<HUONG<<<<<<<<<<<<<<';

  const model = await scan('DANG<<QUOC<HUONG<<<<<<<<<<<RK<', clean);
  assert.equal(model.status, 'review');
  assert.equal(model.passenger?.fullName, 'DANG QUOC HUONG');

  const ocr = await scan(clean, 'PANG<<QUOC<HUXNG<<<<<<<<<2<222');
  assert.equal(ocr.passenger?.fullName, 'DANG QUOC HUONG');
});
