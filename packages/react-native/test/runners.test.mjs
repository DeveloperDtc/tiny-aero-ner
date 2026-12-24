import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

// React Native resolves `./nitro` -> `nitro.native.ts` / `nitro.ts`;
// Node ESM needs the `.js` extension mapped for the compiled `lib/module/runners.js`.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === './nitro' && context.parentURL?.endsWith('/lib/module/runners.js')) {
      return nextResolve('./nitro.js', context);
    }
    return nextResolve(specifier, context);
  },
});

const { NitroRunner, PureTsRunner } = await import('../lib/module/runners.js');

function createMockHybrid(overrides = {}) {
  const calls = [];
  const base = {
    name: 'TinyAeroNer',
    equals: () => false,
    dispose: () => {},
    toString: () => 'TinyAeroNer',
    calls,
    getEngineInfo: () => {
      calls.push('getEngineInfo');
      return JSON.stringify({
        engine: 'nitro-cpp',
        version: '2.0.0',
        modelFormat: 'PNR2',
        modelLoaded: true,
        rawBytes: 529188,
        kernelStatus: 'ready',
      });
    },
    loadModel: () => true,
    isModelLoaded: () => true,
    parse: (rawText, flightDate, today) => {
      calls.push(`parse:${rawText}|${flightDate ?? ''}|${today ?? ''}`);
      return JSON.stringify({
        passengers: [
          {
            fields: {
              fullName: { status: 'accepted', value: 'NGUYEN VAN AN' },
              surname: { status: 'accepted', value: 'NGUYEN' },
              givenName: { status: 'accepted', value: 'VAN AN' },
              gender: { status: 'review', value: 'M' },
              type: { status: 'accepted', value: 'ADT' },
              birthday: { status: 'accepted', value: '1995-03-15' },
              documentType: { status: 'accepted', value: 'CCCD' },
              documentCode: { status: 'accepted', value: '001095123456' },
            },
            data: {
              fullName: 'NGUYEN VAN AN',
              surname: 'NGUYEN',
              givenName: 'VAN AN',
              type: 'ADT',
              birthday: '1995-03-15',
              documentType: 'CCCD',
              documentCode: '001095123456',
            },
            needsReview: true,
          },
        ],
        warnings: [],
        engine: 'neural',
        nativeMs: 1.5,
      });
    },
    parseAsync: async (rawText, flightDate, today) => {
      calls.push(`parseAsync:${rawText}|${flightDate ?? ''}|${today ?? ''}`);
      return base.parse(rawText, flightDate, today);
    },
    inferJson: () => {
      calls.push('inferJson');
      throw new Error('infer() must not call inferJson({text})');
    },
    ...overrides,
  };
  return base;
}

test('NitroRunner.infer routes through parse() and never leaks review values into data', () => {
  const mock = createMockHybrid();
  const runner = new NitroRunner(mock);

  const res = runner.infer({
    text: 'NGUYEN VAN AN 15/03/1995 CCCD 001095123456',
    referenceDate: '2026-08-20',
  });

  assert.equal(res.status, 'ok');
  assert.equal(res.engine, 'nitro-cpp');
  assert.equal(res.modelLoaded, true);
  assert.equal(res.passengers.length, 1);

  const pax = res.passengers[0];
  assert.equal(pax.fullName, 'NGUYEN VAN AN');
  assert.equal(pax.surname, 'NGUYEN');
  assert.equal(pax.givenName, 'VAN AN');
  assert.equal(pax.passengerType, 'ADT');
  assert.equal(pax.dateOfBirth, '1995-03-15');
  assert.equal(pax.documentCode, '001095123456');
  // Gender was `review`, so it must NOT leak into accepted `gender` property
  assert.equal(pax.gender, undefined);
  assert.equal(pax.fieldStatus?.gender, 'review');
  assert.equal(pax.fieldStatus?.fullName, 'accepted');

  assert.ok(
    mock.calls.some((c) => c.startsWith('parse:')),
    'Expected parse() to be invoked'
  );
  assert.ok(
    !mock.calls.includes('inferJson'),
    'Must not invoke low-level inferJson()'
  );
});

test('NitroRunner.infer surfaces native error JSON cleanly', () => {
  const mock = createMockHybrid({
    parse: () => JSON.stringify({ error: 'Model not loaded' }),
  });
  const runner = new NitroRunner(mock);
  const res = runner.infer({ text: 'hello' });

  assert.equal(res.status, 'error');
  assert.equal(res.passengers.length, 0);
  assert.equal(res.message, 'Model not loaded');
});

test('NitroRunner.parseAsync delegates to hybrid parseAsync()', async () => {
  const mock = createMockHybrid();
  const runner = new NitroRunner(mock);
  const raw = await runner.parseAsync('NGUYEN VAN AN', '2026-08-20', '2026-01-10');
  const parsed = JSON.parse(raw);
  assert.equal(parsed.passengers.length, 1);
  assert.ok(mock.calls.some((c) => c.startsWith('parseAsync:')));
});

test('PureTsRunner reports 2.0.0 version', () => {
  const runner = new PureTsRunner();
  assert.equal(runner.getEngineInfo().version, '2.0.0');
});
