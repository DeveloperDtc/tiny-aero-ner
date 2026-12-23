/**
 * Latency and artifact-size benchmark (works in Node JIT and `node --jitless` as Hermes proxy).
 */

import { performance } from 'node:perf_hooks';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { parsePassengers } from '../src/parse.ts';
import { CRF_MODEL_META, CRF_WEIGHTS_BASE64 } from '../src/crf/weights.generated.ts';

const SAMPLE_10_PAX = [
  '1. Nguyễn Văn An, Mr, 15/03/1995, 001095123456',
  '2. Trần Thị Phương, Ms, 20/08/1992, C1234567',
  '3. Phạm Văn Phúc, Mr, 01/01/1988, 079088654321',
  '4. Lê Hoàng Anh, Chị, 12.05.1996, 048196112233',
  '5. Bé Nguyễn Minh Khang, Mstr, 10/04/2020',
  '6. Em bé Trần Ngọc Vy, Miss, 02/09/2025',
  '7. SMITH/JOHN MR 05MAR1985 E01234567',
  '8. KIM MIN JUN, male, 1990-11-22, M99887766',
  '9. Đỗ Quốc Nam, nam, sinh ngày 19 tháng 7 năm 1991, 031091334455',
  '10. Bùi Thị Nữ, nữ, 14-02-1994, 092194556677',
].join('\n');

function bench(label: string, useCrf: boolean, iters = 200): void {
  // Warmup + sanity check that all 10 passengers and DOBs parse cleanly
  const sample = parsePassengers(SAMPLE_10_PAX, { flightDate: '2026-06-15', today: '2026-01-10', useCrf });
  const dobCount = sample.passengers.filter(p => p.fields.birthday.value).length;
  for (let i = 0; i < 19; i++) parsePassengers(SAMPLE_10_PAX, { flightDate: '2026-06-15', today: '2026-01-10', useCrf });

  const times: number[] = [];
  for (let i = 0; i < iters; i++) {
    const t0 = performance.now();
    parsePassengers(SAMPLE_10_PAX, { flightDate: '2026-06-15', today: '2026-01-10', useCrf });
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  const p50 = times[Math.floor(times.length * 0.5)];
  const p95 = times[Math.floor(times.length * 0.95)];
  const p99 = times[Math.floor(times.length * 0.99)];
  console.log(
    `${label.padEnd(16)} | 10-pax batch p50=${p50.toFixed(2)}ms p95=${p95.toFixed(2)}ms p99=${p99.toFixed(2)}ms | per-pax p95=${(p95 / 10).toFixed(2)}ms | sanity=${sample.passengers.length} pax, ${dobCount} DOBs`,
  );
}

console.log(`Runtime: Node ${process.version} (${process.arch}), execArgv=${JSON.stringify(process.execArgv)}`);
console.log(`CRF model meta: entries=${CRF_MODEL_META.entryCount}, rawBytes=${CRF_MODEL_META.rawBytes} (${(CRF_MODEL_META.rawBytes / 1024).toFixed(1)} KB), base64Len=${CRF_WEIGHTS_BASE64.length}`);
try {
  const weightsFile = statSync(join(process.cwd(), 'src', 'crf', 'weights.generated.ts'));
  console.log(`weights.generated.ts size: ${(weightsFile.size / 1024).toFixed(1)} KB`);
} catch {
  // ignore
}

bench('hybrid', false);
if (CRF_WEIGHTS_BASE64.length > 0) {
  bench('hybrid+crf', true);
}
