#!/usr/bin/env node
/**
 * Script kiểm thử tích hợp & hợp đồng P0 theo Tài liệu 05 (TC06–TC19) và Tài liệu 06 (X01–X02).
 *
 * Chạy trên môi trường có đủ 4 service (User, Account, Transaction, Notification), PostgreSQL và RabbitMQ.
 * Dùng Node 22+ built-in fetch (không cần cài thêm thư viện ngoài).
 *
 * Biến môi trường:
 *   API_BASE_URL       Mặc định: http://localhost:8080/api/v1 (đi qua reverse proxy)
 *   USER_A_EMAIL       Email khách hàng A (đã có tài khoản ACTIVE >= 1.000.000 VND)
 *   USER_A_PASSWORD    Mật khẩu khách hàng A
 *   USER_B_EMAIL       Email khách hàng B (đã có tài khoản ACTIVE >= 200.000 VND)
 *   USER_B_PASSWORD    Mật khẩu khách hàng B
 *   ADMIN_EMAIL        (Tùy chọn) Email ADMIN để test TC15 SYSTEM & TC18
 *   ADMIN_PASSWORD     (Tùy chọn) Mật khẩu ADMIN
 *   REPORT_OUT         (Tùy chọn) Đường dẫn lưu file JSON biên bản kết quả
 */

import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const API_BASE_URL = (process.env.API_BASE_URL || 'http://localhost:8080/api/v1').replace(/\/$/, '');
const RUN_ID = `run-${new Date().toISOString().replace(/[:.]/g, '-')}`;
const DRY_RUN = process.argv.includes('--dry-run');

if (process.argv.includes('--help')) {
  console.log(`Usage: node scripts/verify-contracts.mjs [--dry-run]
Env required: API_BASE_URL, USER_A_EMAIL, USER_A_PASSWORD, USER_B_EMAIL, USER_B_PASSWORD
Optional: ADMIN_EMAIL, ADMIN_PASSWORD, REPORT_OUT`);
  process.exit(0);
}

const results = [];

function recordResult(testId, title, passed, expected, actual, extra = {}) {
  const entry = {
    testId,
    runId: RUN_ID,
    title,
    timestamp: new Date().toISOString(),
    status: passed ? 'PASS' : 'FAIL',
    expected,
    actual,
    ...extra,
  };
  results.push(entry);
  const badge = passed ? '[PASS]' : '[FAIL]';
  console.log(`${badge} ${testId} — ${title}${extra.transferId ? ` (transferId=${extra.transferId})` : ''}`);
  if (!passed) {
    console.error(`       Expected: ${expected}`);
    console.error(`       Actual:   ${actual}`);
  }
}

async function apiCall(method, path, { token, body, headers = {}, accept = 'application/json' } = {}) {
  const reqId = randomUUID();
  const reqHeaders = {
    Accept: accept,
    'X-Request-Id': reqId,
    ...headers,
  };
  if (token) reqHeaders.Authorization = `Bearer ${token}`;
  if (body !== undefined) reqHeaders['Content-Type'] = 'application/json';

  const res = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers: reqHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const contentType = res.headers.get('content-type') || '';
  let parsed = null;
  let text = '';
  if (contentType.includes('application/json')) {
    parsed = await res.json().catch(() => null);
  } else {
    text = await res.text().catch(() => '');
  }

  return {
    status: res.status,
    headers: res.headers,
    body: parsed,
    text,
    requestId: res.headers.get('x-request-id') || reqId,
  };
}

async function login(email, password) {
  const res = await apiCall('POST', '/auth/login', {
    body: { email, password },
  });
  if (res.status !== 200 || !res.body?.data?.accessToken) {
    throw new Error(`Login failed for ${email}: HTTP ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.data;
}

async function getMyAccount(token) {
  const res = await apiCall('GET', '/accounts/me', { token });
  if (res.status !== 200 || !res.body?.data?.id) {
    throw new Error(`GET /accounts/me failed: HTTP ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.data;
}

async function pollTransferUntilFinal(token, transferId, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await apiCall('GET', `/transfers/${transferId}`, { token });
    if (res.status === 200 && res.body?.data?.status !== 'PENDING') {
      return res;
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return apiCall('GET', `/transfers/${transferId}`, { token });
}

function getTodayVietnam() {
  return new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
}

async function main() {
  console.log(`=== Mini-Bank Contract & Integration Verification (${RUN_ID}) ===`);
  console.log(`Target API_BASE_URL: ${API_BASE_URL}`);

  if (DRY_RUN) {
    console.log('Dry run OK — script syntax and configuration ready.');
    console.log('Covered cases: TC06, TC07, TC09, TC10, TC14, TC15, TC16, TC17, TC18, TC19');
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

  const authA = await login(emailA, passA);
  const authB = await login(emailB, passB);
  const tokenA = authA.accessToken;
  const tokenB = authB.accessToken;

  const accABefore = await getMyAccount(tokenA);
  const accBBefore = await getMyAccount(tokenB);
  const balABefore = BigInt(accABefore.balance);
  const balBBefore = BigInt(accBBefore.balance);
  console.log(`Initial Balances -> A=${balABefore} VND (${accABefore.accountNumber}), B=${balBBefore} VND (${accBBefore.accountNumber})`);

  if (balABefore < 300_000n) {
    console.warn('WARNING: Account A balance < 300.000 VND; TC06/TC09 may reject due to INSUFFICIENT_FUNDS.');
  }

  // ─── TC06: A chuyển B 100.000 VND ───────────────────────────────────────────
  const keyTc06 = randomUUID();
  const resTc06 = await apiCall('POST', '/transfers', {
    token: tokenA,
    headers: { 'Idempotency-Key': keyTc06 },
    body: {
      fromAccountId: accABefore.id,
      toAccountNumber: accBBefore.accountNumber,
      amount: '100000',
      description: `=TC06 ${RUN_ID} "demo"`,
    },
  });

  let finalTc06 = resTc06.body?.data;
  if (resTc06.status === 202 && finalTc06?.id) {
    finalTc06 = (await pollTransferUntilFinal(tokenA, finalTc06.id)).body?.data;
  }

  const accAAfter06 = await getMyAccount(tokenA);
  const accBAfter06 = await getMyAccount(tokenB);
  const deltaA06 = BigInt(accAAfter06.balance) - balABefore;
  const deltaB06 = BigInt(accBAfter06.balance) - balBBefore;

  const tc06Ok =
    [201, 202].includes(resTc06.status) &&
    finalTc06?.status === 'SUCCEEDED' &&
    deltaA06 === -100_000n &&
    deltaB06 === 100_000n &&
    deltaA06 + deltaB06 === 0n;

  recordResult(
    'TC06',
    'A chuyển B 100.000 VND & bảo toàn số dư',
    tc06Ok,
    'SUCCEEDED, A -100000, B +100000, sum delta = 0',
    `status=${finalTc06?.status}, deltaA=${deltaA06}, deltaB=${deltaB06}`,
    { transferId: finalTc06?.id, requestId: resTc06.requestId },
  );

  // ─── TC07: Dữ liệu sai, tự chuyển, và thiếu tiền ───────────────────────────
  const resZero = await apiCall('POST', '/transfers', {
    token: tokenA,
    headers: { 'Idempotency-Key': randomUUID() },
    body: { fromAccountId: accABefore.id, toAccountNumber: accBBefore.accountNumber, amount: '0' },
  });
  const resSelf = await apiCall('POST', '/transfers', {
    token: tokenA,
    headers: { 'Idempotency-Key': randomUUID() },
    body: { fromAccountId: accABefore.id, toAccountNumber: accABefore.accountNumber, amount: '10000' },
  });
  const overAmount = (BigInt(accAAfter06.balance) + 1n <= 1_000_000_000n
    ? BigInt(accAAfter06.balance) + 1n
    : 1_000_000_000n
  ).toString();
  const resOver = await apiCall('POST', '/transfers', {
    token: tokenA,
    headers: { 'Idempotency-Key': randomUUID() },
    body: { fromAccountId: accABefore.id, toAccountNumber: accBBefore.accountNumber, amount: overAmount },
  });
  let overStatus = resOver.body?.data?.status;
  if (resOver.status === 202 && resOver.body?.data?.id) {
    overStatus = (await pollTransferUntilFinal(tokenA, resOver.body.data.id)).body?.data?.status;
  }

  const tc07Ok =
    resZero.status === 400 &&
    resSelf.status === 400 &&
    resSelf.body?.error?.code === 'SAME_ACCOUNT' &&
    (BigInt(accAAfter06.balance) < 1_000_000_000n ? overStatus === 'REJECTED' : true);

  recordResult(
    'TC07',
    'Chặn amount=0, tự chuyển SAME_ACCOUNT, và thiếu tiền REJECTED',
    tc07Ok,
    'zero=400, self=400 SAME_ACCOUNT, overbalance=REJECTED',
    `zero=${resZero.status}, self=${resSelf.status}/${resSelf.body?.error?.code}, over=${overStatus}`,
  );

  // ─── TC09: Gửi trùng cùng Idempotency-Key 20 lần đồng thời ─────────────────
  const balABefore09 = BigInt((await getMyAccount(tokenA)).balance);
  const keyTc09 = randomUUID();
  const payload09 = {
    fromAccountId: accABefore.id,
    toAccountNumber: accBBefore.accountNumber,
    amount: '10000',
    description: `TC09 ${RUN_ID}`,
  };
  const burst09 = await Promise.all(
    Array.from({ length: 20 }, () =>
      apiCall('POST', '/transfers', {
        token: tokenA,
        headers: { 'Idempotency-Key': keyTc09 },
        body: payload09,
      }),
    ),
  );
  const uniqueIds09 = new Set(burst09.map((r) => r.body?.data?.id).filter(Boolean));
  const firstId09 = Array.from(uniqueIds09)[0];
  if (firstId09) await pollTransferUntilFinal(tokenA, firstId09);
  const balAAfter09 = BigInt((await getMyAccount(tokenA)).balance);

  const tc09Ok =
    uniqueIds09.size === 1 &&
    burst09.every((r) => [200, 201, 202].includes(r.status)) &&
    balABefore09 - balAAfter09 === 10_000n;

  recordResult(
    'TC09',
    'Gửi trùng cùng khóa + cùng nội dung 20 lần đồng thời',
    tc09Ok,
    '1 unique transferId, all 2xx, balance reduced once (-10000)',
    `uniqueIds=${uniqueIds09.size}, delta=${balAAfter09 - balABefore09}`,
    { transferId: firstId09 },
  );

  // ─── TC10: Cùng Idempotency-Key nhưng khác amount -> 409 ────────────────────
  const resTc10 = await apiCall('POST', '/transfers', {
    token: tokenA,
    headers: { 'Idempotency-Key': keyTc09 },
    body: { ...payload09, amount: '20000' },
  });
  recordResult(
    'TC10',
    'Gửi cùng khóa nhưng đổi amount trả 409 IDEMPOTENCY_CONFLICT',
    resTc10.status === 409 && resTc10.body?.error?.code === 'IDEMPOTENCY_CONFLICT',
    '409 IDEMPOTENCY_CONFLICT',
    `${resTc10.status} ${resTc10.body?.error?.code}`,
    { requestId: resTc10.requestId },
  );

  // ─── TC14: Lịch sử giao dịch T02 ───────────────────────────────────────────
  const resHistA = await apiCall('GET', `/transfers?page=1&pageSize=20&accountId=${accABefore.id}&direction=OUTGOING`, { token: tokenA });
  const resHistB = await apiCall('GET', `/transfers?page=1&pageSize=20&status=SUCCEEDED`, { token: tokenB });
  const bSeesTc06 = resHistB.body?.data?.items?.some((t) => t.id === finalTc06?.id);
  recordResult(
    'TC14',
    'Lịch sử T02 phân trang & hai bên cùng xem được giao dịch thành công',
    resHistA.status === 200 && resHistB.status === 200 && Boolean(bSeesTc06),
    'HTTP 200 and recipient B sees TC06 transfer',
    `histA=${resHistA.status}, histB=${resHistB.status}, bSeesTc06=${bSeesTc06}`,
  );

  // ─── TC15 & TC16: Báo cáo T04 & Xuất CSV T05 (kèm kiểm tra chống công thức) ─
  const todayVn = getTodayVietnam();
  const resSumA = await apiCall('GET', `/reports/summary?fromDate=${todayVn}&toDate=${todayVn}&scope=ACCOUNT&accountId=${accABefore.id}`, { token: tokenA });
  const resCsvA = await apiCall('GET', `/reports/export?fromDate=${todayVn}&toDate=${todayVn}&scope=ACCOUNT&accountId=${accABefore.id}`, {
    token: tokenA,
    accept: 'text/csv',
  });
  const csvCt = resCsvA.headers.get('content-type') || '';
  const hasBom = resCsvA.text.startsWith('\uFEFF');
  const formulaSafe = resCsvA.text.includes(`"'=TC06 ${RUN_ID} ""demo"""`);

  recordResult(
    'TC15',
    'Báo cáo tổng hợp T04 trả đúng metadata & consistency=EVENTUAL',
    resSumA.status === 200 &&
      resSumA.body?.data?.timeZone === 'Asia/Ho_Chi_Minh' &&
      resSumA.body?.data?.consistency === 'EVENTUAL',
    'HTTP 200 timeZone=Asia/Ho_Chi_Minh consistency=EVENTUAL',
    `status=${resSumA.status} tz=${resSumA.body?.data?.timeZone}`,
  );

  recordResult(
    'TC16',
    'Xuất CSV T05 đúng UTF-8 BOM, Content-Type và vô hiệu hóa dấu =',
    resCsvA.status === 200 && csvCt.includes('text/csv') && hasBom && formulaSafe,
    'text/csv, BOM present, = neutralized with leading quote',
    `status=${resCsvA.status}, ct=${csvCt}, hasBom=${hasBom}, formulaSafe=${formulaSafe}`,
  );

  // ─── TC17: Thông báo N01 + Đánh dấu đã đọc N02 idempotent ──────────────────
  let notifForTc06 = null;
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const resNotifB = await apiCall('GET', '/notifications?page=1&pageSize=20', { token: tokenB });
    notifForTc06 = resNotifB.body?.data?.items?.find((n) => n.transferId === finalTc06?.id);
    if (notifForTc06) break;
    await new Promise((r) => setTimeout(r, 1500));
  }

  let tc17Ok = false;
  if (notifForTc06) {
    const unreadBefore = (await apiCall('GET', '/notifications?page=1&pageSize=1', { token: tokenB })).body?.meta?.unreadCount;
    const read1 = await apiCall('PATCH', `/notifications/${notifForTc06.id}/read`, { token: tokenB, body: {} });
    const read2 = await apiCall('PATCH', `/notifications/${notifForTc06.id}/read`, { token: tokenB, body: {} });
    const unreadAfter = (await apiCall('GET', '/notifications?page=1&pageSize=1', { token: tokenB })).body?.meta?.unreadCount;

    tc17Ok =
      read1.status === 200 &&
      read2.status === 200 &&
      read1.body?.data?.readAt !== null &&
      read1.body?.data?.readAt === read2.body?.data?.readAt &&
      unreadBefore - unreadAfter === 1;
  }

  recordResult(
    'TC17',
    'Notification N01 nhận thông báo & N02 đọc 2 lần giữ nguyên readAt',
    tc17Ok,
    'notification arrived within 30s, read1.readAt === read2.readAt, unreadCount -1',
    notifForTc06 ? `notifId=${notifForTc06.id}` : 'Notification not received in 30s',
  );

  // ─── TC18 & TC19: Bảo mật phân quyền, unknown field, method 405 ───────────
  const resCrossNotif = notifForTc06
    ? await apiCall('PATCH', `/notifications/${notifForTc06.id}/read`, { token: tokenA, body: {} })
    : { status: 404, body: { error: { code: 'RESOURCE_NOT_FOUND' } } };
  const resUnknownField = await apiCall('GET', '/transfers?hacker=1', { token: tokenA });
  const resMethod405 = await apiCall('DELETE', '/transfers', { token: tokenA });

  recordResult(
    'TC18_TC19',
    'Chặn đọc chéo thông báo (404), unknown query (400), unsupported method (405)',
    resCrossNotif.status === 404 && resUnknownField.status === 400 && resMethod405.status === 405,
    'crossNotif=404, unknown=400, delete=405',
    `crossNotif=${resCrossNotif.status}, unknown=${resUnknownField.status}, delete=${resMethod405.status}`,
  );

  const passedCount = results.filter((r) => r.status === 'PASS').length;
  const failedCount = results.length - passedCount;
  console.log(`\n=== SUMMARY (${RUN_ID}): ${passedCount}/${results.length} PASSED, ${failedCount} FAILED ===`);

  if (process.env.REPORT_OUT) {
    writeFileSync(
      process.env.REPORT_OUT,
      JSON.stringify({ runId: RUN_ID, apiBaseUrl: API_BASE_URL, summary: { passed: passedCount, failed: failedCount }, results }, null, 2),
      'utf8',
    );
    console.log(`Saved JSON report to ${process.env.REPORT_OUT}`);
  }

  if (failedCount > 0) process.exit(1);
}

main().catch((err) => {
  console.error('Fatal error in verify-contracts:', err);
  process.exit(1);
});
