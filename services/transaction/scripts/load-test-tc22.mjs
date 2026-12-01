#!/usr/bin/env node
/**
 * Script kiểm thử tải TC22 theo Tài liệu 05 (Mục 5 & 7):
 *   - 20 người dùng ảo (VUS=20)
 *   - 1 phút warmup (WARMUP_SECONDS=60) + 5 phút đo chính thức (DURATION_SECONDS=300)
 *   - Phân bố request: 60% đọc (T02/T03/T04/A02), 30% chuyển (T01 + poll kết quả), 10% thông báo (N01)
 *   - Tách lỗi nghiệp vụ (4xx do thiếu tiền/validation) khỏi lỗi kỹ thuật (5xx/timeout/mạng)
 *   - Kiểm tra bảo toàn tổng số dư A + B trước & sau chạy tải
 *
 * Biến môi trường:
 *   API_BASE_URL       Mặc định: http://localhost:8080/api/v1
 *   USER_A_EMAIL, USER_A_PASSWORD
 *   USER_B_EMAIL, USER_B_PASSWORD
 *   VUS=20, WARMUP_SECONDS=60, DURATION_SECONDS=300
 *   REPORT_OUT         Đường dẫn lưu JSON kết quả đo
 */

import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const API_BASE_URL = (process.env.API_BASE_URL || 'http://localhost:8080/api/v1').replace(/\/$/, '');
const VUS = Number(process.env.VUS || 20);
const WARMUP_SECONDS = Number(process.env.WARMUP_SECONDS || 60);
const DURATION_SECONDS = Number(process.env.DURATION_SECONDS || 300);
const DRY_RUN = process.argv.includes('--dry-run');
const RUN_ID = `load-${new Date().toISOString().replace(/[:.]/g, '-')}`;

if (process.argv.includes('--help')) {
  console.log(`Usage: node scripts/load-test-tc22.mjs [--dry-run]
Defaults: VUS=20 WARMUP_SECONDS=60 DURATION_SECONDS=300
Distribution: 60% read / 30% transfer / 10% notification`);
  process.exit(0);
}

function percentile(sortedArr, p) {
  if (sortedArr.length === 0) return 0;
  const idx = Math.min(sortedArr.length - 1, Math.ceil((p / 100) * sortedArr.length) - 1);
  return sortedArr[idx];
}

async function timedFetch(method, path, { token, body, headers = {} } = {}) {
  const start = performance.now();
  try {
    const res = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        'X-Request-Id': randomUUID(),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    const data = await res.json().catch(() => null);
    const ms = performance.now() - start;
    return { ok: true, status: res.status, data, ms };
  } catch (err) {
    return { ok: false, status: 0, error: err?.message || 'network_error', ms: performance.now() - start };
  }
}

async function login(email, password) {
  const res = await timedFetch('POST', '/auth/login', { body: { email, password } });
  if (!res.ok || res.status !== 200 || !res.data?.data?.accessToken) {
    throw new Error(`Login failed for ${email}: status=${res.status}`);
  }
  return res.data.data.accessToken;
}

async function getAccount(token) {
  const res = await timedFetch('GET', '/accounts/me', { token });
  if (!res.ok || res.status !== 200 || !res.data?.data?.id) {
    throw new Error(`GET /accounts/me failed: status=${res.status}`);
  }
  return res.data.data;
}

async function main() {
  console.log(`=== TC22 Load Test (${RUN_ID}) ===`);
  console.log(`Config: API=${API_BASE_URL}, VUs=${VUS}, warmup=${WARMUP_SECONDS}s, measure=${DURATION_SECONDS}s`);

  if (DRY_RUN) {
    console.log('Dry run OK — distribution 60% read / 30% transfer / 10% notification ready.');
    return;
  }

  const emailA = process.env.USER_A_EMAIL;
  const passA = process.env.USER_A_PASSWORD;
  const emailB = process.env.USER_B_EMAIL;
  const passB = process.env.USER_B_PASSWORD;
  if (!emailA || !passA || !emailB || !passB) {
    console.error('Missing USER_A_EMAIL, USER_A_PASSWORD, USER_B_EMAIL, or USER_B_PASSWORD.');
    process.exit(2);
  }

  const tokenA = await login(emailA, passA);
  const tokenB = await login(emailB, passB);
  const accA = await getAccount(tokenA);
  const accB = await getAccount(tokenB);
  const initialTotal = BigInt(accA.balance) + BigInt(accB.balance);
  console.log(`Initial Total Balance (A+B): ${initialTotal} VND`);

  const todayVn = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  const startAll = Date.now();
  const warmupEnd = startAll + WARMUP_SECONDS * 1000;
  const testEnd = warmupEnd + DURATION_SECONDS * 1000;

  const stats = {
    httpLatencies: [],
    transferCompletionMs: [],
    counts: { read: 0, transfer: 0, notification: 0 },
    totalRequests: 0,
    business4xx: 0,
    rateLimited429: 0,
    technicalErrors: 0,
  };

  function recordHttp(res, category, inMeasure) {
    if (!inMeasure) return;
    stats.totalRequests++;
    stats.counts[category]++;
    stats.httpLatencies.push(res.ms);

    if (!res.ok || res.status >= 500) {
      stats.technicalErrors++;
    } else if (res.status === 429) {
      stats.rateLimited429++;
    } else if (res.status >= 400) {
      stats.business4xx++;
    }
  }

  async function runVu(vuIndex) {
    // Luân phiên chiều A->B và B->A để tổng số dư luân chuyển liên tục
    const isA = vuIndex % 2 === 0;
    const token = isA ? tokenA : tokenB;
    const fromAccountId = isA ? accA.id : accB.id;
    const toAccountNumber = isA ? accB.accountNumber : accA.accountNumber;

    while (Date.now() < testEnd) {
      const inMeasure = Date.now() >= warmupEnd;
      const roll = Math.random();

      if (roll < 0.6) {
        // 60% đọc (luân phiên T02 / T04 / A02)
        const pick = Math.random();
        if (pick < 0.4) {
          const r = await timedFetch('GET', '/transfers?page=1&pageSize=20', { token });
          recordHttp(r, 'read', inMeasure);
        } else if (pick < 0.7) {
          const r = await timedFetch(
            'GET',
            `/reports/summary?fromDate=${todayVn}&toDate=${todayVn}&scope=ACCOUNT`,
            { token },
          );
          recordHttp(r, 'read', inMeasure);
        } else {
          const r = await timedFetch('GET', '/accounts/me', { token });
          recordHttp(r, 'read', inMeasure);
        }
      } else if (roll < 0.9) {
        // 30% chuyển tiền (T01 + poll nếu PENDING)
        const tStart = performance.now();
        const r = await timedFetch('POST', '/transfers', {
          token,
          headers: { 'Idempotency-Key': randomUUID() },
          body: {
            fromAccountId,
            toAccountNumber,
            amount: '1000',
            description: `Load test VU${vuIndex}`,
          },
        });
        recordHttp(r, 'transfer', inMeasure);

        if (r.ok && [201, 202].includes(r.status) && r.data?.data?.id) {
          let finalStatus = r.data.data.status;
          const transferId = r.data.data.id;
          while (finalStatus === 'PENDING' && Date.now() < testEnd + 10_000) {
            await new Promise((res) => setTimeout(res, 1000));
            const poll = await timedFetch('GET', `/transfers/${transferId}`, { token });
            if (poll.ok && poll.status === 200 && poll.data?.data?.status) {
              finalStatus = poll.data.data.status;
            } else {
              break;
            }
          }
          if (inMeasure && finalStatus !== 'PENDING') {
            stats.transferCompletionMs.push(performance.now() - tStart);
          }
        }
      } else {
        // 10% thông báo (N01)
        const r = await timedFetch('GET', '/notifications?page=1&pageSize=20', { token });
        recordHttp(r, 'notification', inMeasure);
      }

      // Think time nhỏ (200ms–500ms) để mô phỏng 20 VU thực tế, tránh tự chạm rate limit 30 req/60s trên 1 sub nếu dùng chung account
      await new Promise((res) => setTimeout(res, 250 + Math.random() * 250));
    }
  }

  await Promise.all(Array.from({ length: VUS }, (_, i) => runVu(i)));

  // Chờ 5s để các transfer cuối cùng hoàn tất rồi đối chiếu tổng số dư
  await new Promise((res) => setTimeout(res, 5000));
  const accAAfter = await getAccount(tokenA);
  const accBAfter = await getAccount(tokenB);
  const finalTotal = BigInt(accAAfter.balance) + BigInt(accBAfter.balance);

  const sortedHttp = [...stats.httpLatencies].sort((a, b) => a - b);
  const p50Http = percentile(sortedHttp, 50);
  const p95Http = percentile(sortedHttp, 95);
  const p99Http = percentile(sortedHttp, 99);

  const sortedTransfers = [...stats.transferCompletionMs].sort((a, b) => a - b);
  const transfersUnder5s = sortedTransfers.filter((ms) => ms < 5000).length;
  const pctUnder5s = sortedTransfers.length
    ? (transfersUnder5s / sortedTransfers.length) * 100
    : 100;

  const techErrorRate = stats.totalRequests
    ? (stats.technicalErrors / stats.totalRequests) * 100
    : 0;
  const balanceConserved = finalTotal === initialTotal;

  const passed =
    p95Http < 2000 &&
    pctUnder5s >= 95 &&
    techErrorRate < 1 &&
    balanceConserved;

  const report = {
    runId: RUN_ID,
    config: { apiBaseUrl: API_BASE_URL, vus: VUS, warmupSeconds: WARMUP_SECONDS, durationSeconds: DURATION_SECONDS },
    metrics: {
      totalMeasureRequests: stats.totalRequests,
      distribution: stats.counts,
      httpP50Ms: Number(p50Http.toFixed(1)),
      httpP95Ms: Number(p95Http.toFixed(1)),
      httpP99Ms: Number(p99Http.toFixed(1)),
      transfersMeasured: sortedTransfers.length,
      transfersCompletedUnder5sPct: Number(pctUnder5s.toFixed(2)),
      technicalErrors: stats.technicalErrors,
      technicalErrorRatePct: Number(techErrorRate.toFixed(2)),
      business4xx: stats.business4xx,
      rateLimited429: stats.rateLimited429,
      initialTotalBalance: initialTotal.toString(),
      finalTotalBalance: finalTotal.toString(),
      balanceConserved,
    },
    result: passed ? 'PASS' : 'FAIL',
  };

  console.log('\n=== TC22 LOAD TEST REPORT ===');
  console.log(JSON.stringify(report, null, 2));

  if (process.env.REPORT_OUT) {
    writeFileSync(process.env.REPORT_OUT, JSON.stringify(report, null, 2), 'utf8');
  }

  if (!passed) process.exit(1);
}

main().catch((err) => {
  console.error('Load test failed:', err);
  process.exit(1);
});
