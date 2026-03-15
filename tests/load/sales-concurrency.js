/**
 * FuelBunk Pro load check: concurrent sale writes.
 *
 * Usage (PowerShell):
 *   $env:BASE_URL="http://localhost:3000"
 *   $env:TENANT_ID="stn_001"
 *   $env:TOTAL_REQUESTS="400"
 *   $env:CONCURRENCY="400"
 *   node tests/load/sales-concurrency.js
 */

const { performance } = require('perf_hooks');
const crypto = require('crypto');

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const TENANT_ID = process.env.TENANT_ID || 'stn_001';
const TOTAL_REQUESTS = Number.parseInt(process.env.TOTAL_REQUESTS || '400', 10);
const CONCURRENCY = Number.parseInt(process.env.CONCURRENCY || '400', 10);
const REQUEST_TIMEOUT_MS = Number.parseInt(process.env.REQUEST_TIMEOUT_MS || '15000', 10);

function computePercentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function makePayload(i) {
  return {
    date: new Date().toISOString().slice(0, 10),
    time: new Date().toISOString().slice(11, 19),
    fuelType: i % 2 === 0 ? 'Petrol' : 'Diesel',
    liters: 1.5,
    amount: 150,
    mode: i % 3 === 0 ? 'upi' : 'cash',
    pump: `P${(i % 8) + 1}`,
    nozzle: i % 2 === 0 ? 'A' : 'B',
    shift: 'load-test',
    customer: '',
    employeeId: 0,
    employeeName: 'load-test',
    idempotencyKey: `load-${Date.now()}-${i}-${crypto.randomUUID()}`,
  };
}

async function postSale(i) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`${BASE_URL}/api/public/sales/${encodeURIComponent(TENANT_ID)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(makePayload(i)),
      signal: controller.signal,
    });

    const text = await response.text();
    return {
      ok: response.ok,
      status: response.status,
      body: text.slice(0, 240),
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      body: err && err.message ? err.message : String(err),
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function main() {
  if (!Number.isFinite(TOTAL_REQUESTS) || TOTAL_REQUESTS <= 0) {
    throw new Error('TOTAL_REQUESTS must be a positive integer');
  }
  if (!Number.isFinite(CONCURRENCY) || CONCURRENCY <= 0) {
    throw new Error('CONCURRENCY must be a positive integer');
  }

  console.log('--- FuelStationPro Sales Load Check ---');
  console.log(`BASE_URL=${BASE_URL}`);
  console.log(`TENANT_ID=${TENANT_ID}`);
  console.log(`TOTAL_REQUESTS=${TOTAL_REQUESTS}`);
  console.log(`CONCURRENCY=${CONCURRENCY}`);
  console.log(`REQUEST_TIMEOUT_MS=${REQUEST_TIMEOUT_MS}`);

  const healthStart = performance.now();
  const health = await fetch(`${BASE_URL}/api/health`).catch(() => null);
  const healthMs = performance.now() - healthStart;
  if (!health || !health.ok) {
    console.warn('Health check failed before load run. Continuing anyway.');
  } else {
    console.log(`Health check OK (${health.status}) in ${healthMs.toFixed(2)} ms`);
  }

  let nextIndex = 0;
  let success = 0;
  let failure = 0;
  const latencies = [];
  const errorSamples = [];

  async function worker() {
    while (true) {
      const i = nextIndex;
      nextIndex += 1;
      if (i >= TOTAL_REQUESTS) return;

      const started = performance.now();
      const result = await postSale(i);
      const ms = performance.now() - started;
      latencies.push(ms);

      if (result.ok) {
        success += 1;
      } else {
        failure += 1;
        if (errorSamples.length < 8) {
          errorSamples.push(result);
        }
      }
    }
  }

  const startedAt = performance.now();
  const workers = Array.from({ length: Math.min(CONCURRENCY, TOTAL_REQUESTS) }, () => worker());
  await Promise.all(workers);
  const totalMs = performance.now() - startedAt;

  const sorted = [...latencies].sort((a, b) => a - b);
  const p50 = computePercentile(sorted, 50);
  const p95 = computePercentile(sorted, 95);
  const p99 = computePercentile(sorted, 99);
  const avg = sorted.length ? sorted.reduce((a, b) => a + b, 0) / sorted.length : 0;
  const rps = totalMs > 0 ? (TOTAL_REQUESTS / totalMs) * 1000 : 0;

  console.log('');
  console.log('--- Summary ---');
  console.log(`Succeeded: ${success}`);
  console.log(`Failed:    ${failure}`);
  console.log(`Total ms:  ${totalMs.toFixed(2)}`);
  console.log(`RPS:       ${rps.toFixed(2)}`);
  console.log(`Avg ms:    ${avg.toFixed(2)}`);
  console.log(`P50 ms:    ${p50.toFixed(2)}`);
  console.log(`P95 ms:    ${p95.toFixed(2)}`);
  console.log(`P99 ms:    ${p99.toFixed(2)}`);

  if (errorSamples.length) {
    console.log('');
    console.log('--- Failure Samples ---');
    for (const sample of errorSamples) {
      console.log(JSON.stringify(sample));
    }
  }

  process.exitCode = failure > 0 ? 1 : 0;
}

main().catch((err) => {
  console.error('Load check failed:', err && err.stack ? err.stack : err);
  process.exit(1);
});
