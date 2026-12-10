// Run against the local Vite server, with Playwright installed or PLAYWRIGHT_MODULE
// pointing to an existing Playwright package. All API requests use fixtures.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const baseURL = process.env.WEB_BASE_URL || 'http://127.0.0.1:4177';
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(baseURL).hostname)
  || process.env.ALLOW_REMOTE_FIXTURE_TEST === '1', 'Remote asset checks require explicit opt-in; APIs remain mocked');
const cache = join(dirname(fileURLToPath(import.meta.url)), '..', 'node_modules', '.cache');
mkdirSync(cache, { recursive: true });
const runDirectory = mkdtempSync(join(cache, 'transfer-session-'));
process.env.TMP = process.env.TEMP = runDirectory;

const context = await chromium.launchPersistentContext(join(runDirectory, 'profile'), {
  channel: process.env.TEST_BROWSER_CHANNEL || 'chrome', headless: true,
  downloadsPath: join(runDirectory, 'downloads'), viewport: { width: 1360, height: 900 },
});
const user = {
  id: '11111111-1111-4111-8111-111111111111', email: 'fixture@example.test',
  displayName: 'Fixture Sender', role: 'CUSTOMER', createdAt: '2026-01-01T00:00:00Z',
};
const account = {
  id: '22222222-2222-4222-8222-222222222222', userId: user.id,
  accountNumber: '1234567890', accountName: user.displayName, currency: 'VND',
  balance: '1000000', status: 'ACTIVE', createdAt: user.createdAt, updatedAt: user.createdAt,
};
const recipient = { accountNumber: '0987654321', accountName: 'Fixture Recipient', currency: 'VND' };
const pinReady = { configured: true, locked: false, remainingAttempts: 5 };

function sessionData(sequence) {
  return {
    accessToken: `fixture-access-${sequence}`, refreshToken: `fixture-refresh-${sequence}`,
    sessionId: '33333333-3333-4333-8333-333333333333', expiresIn: 900,
    idleTimeoutSeconds: 3600, idleExpiresAt: new Date(Date.now() + 3600000).toISOString(),
    absoluteExpiresAt: new Date(Date.now() + 86400000).toISOString(), tokenType: 'Bearer', user,
  };
}

async function waitUntil(predicate, message) {
  const until = Date.now() + 8000;
  while (!predicate()) {
    assert.ok(Date.now() < until, message);
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}

async function openTransfer({ pinFails = false } = {}) {
  const page = await context.newPage();
  await page.clock.install();
  const fixture = {
    refreshes: 0, pinRequests: 0, pinPending: 0, writes: 0,
    pinFails, accountFails: false, pinStatus: pinReady, pinGate: undefined,
  };
  await page.route(`${baseURL}/api/**`, async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const success = data => route.fulfill({ json: { data, requestId: 'fixture-request' } });
    const unavailable = () => route.fulfill({ status: 503, json: {
      error: { code: 'SERVICE_UNAVAILABLE', message: 'Fixture service temporarily unavailable' },
      requestId: 'fixture-request',
    } });
    if (path === '/api/v1/auth/login') return success(sessionData(0));
    if (path === '/api/v1/auth/refresh') return success(sessionData(++fixture.refreshes));
    if (path === '/api/v1/auth/logout') return success({ loggedOut: true });
    if (request.method() !== 'GET') {
      fixture.writes++;
      return route.fulfill({ status: 500, json: { error: { code: 'UNEXPECTED_WRITE', message: 'No transfers may be submitted' } } });
    }
    if (path === '/api/v1/users/me/transfer-pin') {
      fixture.pinRequests++;
      fixture.pinPending++;
      try {
        if (fixture.pinGate) await fixture.pinGate;
        return fixture.pinFails ? unavailable() : success(fixture.pinStatus);
      } finally { fixture.pinPending--; }
    }
    if (path === '/api/v1/accounts/me') return fixture.accountFails ? unavailable() : success(account);
    if (path === '/api/v1/accounts/lookup') return success(recipient);
    if (path === '/api/v1/users/me') return success(user);
    if (path === '/api/v1/notifications') return route.fulfill({ json: {
      data: { items: [] }, meta: { page: 1, pageSize: 1, totalItems: 0, totalPages: 0, unreadCount: 0 }, requestId: 'fixture-request',
    } });
    if (path === '/api/v1/transfers') return route.fulfill({ json: {
      data: { items: [] }, meta: { page: 1, pageSize: 10, totalItems: 0, totalPages: 0 }, requestId: 'fixture-request',
    } });
    return success({ items: [] });
  });
  await page.goto(`${baseURL}/dang-nhap`);
  await page.locator('input[name="email"]').fill(user.email);
  await page.locator('input[name="password"]').fill('FixturePassword123!');
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  try {
    await page.getByRole('link', { name: 'Chuyển tiền', exact: true }).first().click({ timeout: 8000 });
  } catch (error) {
    console.error('Fixture page:', page.url(), (await page.locator('body').innerText()).slice(0, 1000));
    throw error;
  }
  return { page, fixture };
}

async function fillDraft(page) {
  await page.getByLabel('Số tài khoản nhận', { exact: true }).fill(recipient.accountNumber);
  await page.getByText('Đã xác minh:', { exact: false }).waitFor();
  await page.getByLabel('Số tiền chuyển (VND)', { exact: true }).fill('10000');
  await page.locator('textarea[name="description"]').fill('Keep this draft during refresh');
}

async function assertDraft(page) {
  assert.equal(await page.getByLabel('Số tài khoản nhận', { exact: true }).inputValue(), recipient.accountNumber);
  assert.equal(await page.getByLabel('Số tiền chuyển (VND)', { exact: true }).inputValue(), '10.000');
  assert.equal(await page.locator('textarea[name="description"]').inputValue(), 'Keep this draft during refresh');
}

async function refresh(page, fixture, whilePending) {
  const before = fixture.refreshes;
  let release;
  fixture.pinGate = new Promise(resolve => { release = resolve; });
  try {
    await page.clock.fastForward(1000);
    await page.keyboard.press('Shift');
    await page.clock.fastForward(31000);
    await waitUntil(() => fixture.refreshes > before && fixture.pinPending > 0, 'Refresh must trigger a PIN status request');
    await whilePending?.();
  } finally {
    fixture.pinGate = undefined;
    release();
  }
  await waitUntil(() => fixture.pinPending === 0, 'PIN status request must complete');
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

try {
  const { page, fixture } = await openTransfer();
  await fillDraft(page);
  let documentLoads = 0;
  page.on('request', request => { if (request.isNavigationRequest()) documentLoads++; });
  for (let round = 0; round < 2; round++) {
    await refresh(page, fixture, async () => {
      assert.equal(await page.getByLabel('Số tài khoản nhận', { exact: true }).count(), 1, 'Pending PIN revalidation must not unmount the draft form');
      await assertDraft(page);
      assert.equal(await page.locator('textarea[name="description"]').evaluate(element => element === document.activeElement), true, 'Typing focus must survive token refresh');
    });
    await assertDraft(page);
  }
  console.log('PASS: draft and focus survive two token refreshes, including delayed PIN responses');

  fixture.pinFails = fixture.accountFails = true;
  await refresh(page, fixture, () => assertDraft(page));
  await assertDraft(page);
  fixture.pinFails = fixture.accountFails = false;
  await refresh(page, fixture, () => assertDraft(page));
  await assertDraft(page);
  console.log('PASS: temporary PIN/account errors and subsequent recovery preserve draft');

  await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
  await page.getByLabel('PIN chuyển tiền', { exact: true }).fill('123456');
  await refresh(page, fixture, async () => {
    assert.equal(await page.getByLabel('PIN chuyển tiền', { exact: true }).inputValue(), '123456');
  });
  assert.equal(await page.getByLabel('PIN chuyển tiền', { exact: true }).inputValue(), '123456');
  fixture.pinStatus = { configured: true, locked: true, remainingAttempts: 0 };
  await refresh(page, fixture);
  await page.getByRole('heading', { name: 'Chuyển tiền đã bị khóa', exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Xác nhận chuyển tiền', exact: true }).count(), 0);
  assert.equal(fixture.writes, 0);
  assert.equal(documentLoads, 0);
  console.log('PASS: review survives refresh, a confirmed PIN lock still blocks transfer, no transfer submitted');

  const initialFailure = await openTransfer({ pinFails: true });
  await initialFailure.page.getByRole('heading', { name: 'Chưa kiểm tra được PIN', exact: true }).waitFor();
  assert.equal(await initialFailure.page.getByLabel('Số tài khoản nhận', { exact: true }).count(), 0);
  assert.equal(initialFailure.fixture.writes, 0);
  console.log('PASS: initial PIN failure keeps the transfer form blocked');
} finally {
  await context.close();
}
