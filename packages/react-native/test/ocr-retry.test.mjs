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

const { scanDocument } = await import('../lib/module/ocr/index.js');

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
