import { avatarMaxBytes, editableProfileLimits, preferredNameMaxLength, profileDetailLimits, profileUpdateLimits, requiresProfileVerification } from '../api/contracts';
import type { AccountInformationUpdate, ApiErrorDetail, ApiErrorEnvelope, ApiRequest, ApiSuccess, UserProfileDetails } from '../api/contracts';
import {
  normalizeDisplayName,
  normalizeEmail,
  validateUserField,
} from '../api/user-validation';
import type { UserField, UserOperation } from '../api/user-validation';
import {
  getMockSession,
  getMockUser,
  registerMockUser,
  signInMockUser,
  updateMockDisplayName,
  updateMockPassword,
  updateMockPersonalization,
  updateMockProfileDetails,
  verifyMockPassword,
} from './mock-user';
import { normalizeAccountInformationField, validateAccountInformationField } from '../../features/auth/registration-validation';
import type { AccountInformationField } from '../../features/auth/registration-validation';
import { accountNumberPattern } from '../../features/transfers/transfer-validation';
import { findMockAccountById, findMockAccountByNumber, getMockAccount, listMockAccounts, openMockAccount, setMockAccountStatus } from './mock-account';
import { listMockNotifications, markMockNotificationRead } from './mock-notification';
import {
  createMockTransfer,
  exportMockReport,
  getMockReportSummary,
  getMockTransfer,
  listMockTransfers,
  mockTransferIdPattern,
} from './mock-transfer';

const rateWindows = new Map<string, number[]>();
const windowLength = 60_000;
const loginFields = ['email', 'password'] as const;
const registerFields = ['displayName', ...loginFields] as const;
const profileFields = ['displayName'] as const;
const accountInformationFields = ['email', 'identityNumber', 'currentPassword', 'profileDetails'];

function rateDelay(key: string, limit: number, count = true) {
  const now = Date.now();
  const times = (rateWindows.get(key) ?? []).filter((time) => time > now - windowLength);
  if (times.length >= limit) {
    return Math.max(1, Math.ceil((times[0] + windowLength - now) / 1_000));
  }
  if (count) times.push(now);
  rateWindows.set(key, times);
  return undefined;
}

function validBody<T extends UserField>(
  body: unknown,
  fields: readonly T[],
  operation: UserOperation,
  additionalFields: readonly string[] = [],
): { values: Record<T, string> } | { details: ApiErrorDetail[] } {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return { details: [{ field: 'body', code: 'INVALID_FORMAT', message: 'Nội dung phải là một đối tượng JSON.' }] };
  }

  const input = body as Record<string, unknown>;
  const details: ApiErrorDetail[] = Object.keys(input)
    .filter((key) => !(fields as readonly string[]).includes(key) && !additionalFields.includes(key))
    .map((key) => ({ field: key, code: 'UNKNOWN_FIELD', message: 'Trường này không được hỗ trợ.' }));

  const values = {} as Record<T, string>;
  for (const field of fields) {
    const value = input[field];
    const message = typeof value === 'string'
      ? validateUserField(field, value, operation)
      : 'Vui lòng nhập giá trị hợp lệ.';
    if (message) details.push({ field, code: 'INVALID_FORMAT', message });
    else if (typeof value === 'string') values[field] = value;
  }
  return details.length ? { details } : { values };
}

function validProfileDetails<T extends keyof UserProfileDetails>(
  body: unknown, limits: Record<T, number>,
): { values: Partial<Record<T, string>> } | { details: ApiErrorDetail[] } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { details: [{ field: 'profileDetails', code: 'INVALID_FORMAT', message: 'Thông tin hồ sơ không hợp lệ.' }] };
  }

  const values: Partial<Record<T, string>> = {};
  const details: ApiErrorDetail[] = [];
  for (const [key, value] of Object.entries(body)) {
    const field = key as T;
    if (!Object.hasOwn(limits, field)) {
      details.push({ field, code: 'UNKNOWN_FIELD', message: 'Trường này không được hỗ trợ.' });
      continue;
    }
    if (typeof value !== 'string') {
      details.push({ field, code: 'INVALID_FORMAT', message: 'Vui lòng nhập giá trị hợp lệ.' });
      continue;
    }
    const editField = Object.hasOwn(profileUpdateLimits, field) ? field as AccountInformationField : undefined;
    const normalized = editField ? normalizeAccountInformationField(editField, value) : value.trim();
    const message = normalized.length > limits[field] || (field === 'identityLastFour' && !/^\d{4}$/.test(normalized))
      ? 'Vui lòng nhập giá trị hợp lệ.'
      : editField ? validateAccountInformationField(editField, normalized) : undefined;
    if (message) details.push({ field, code: 'INVALID_FORMAT', message });
    else values[field] = normalized;
  }
  return details.length ? { details } : { values };
}

function validAvatar(value: string) {
  if (value.length > Math.ceil(avatarMaxBytes / 3) * 4 + 32
    || !/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) return false;

  try {
    return atob(value.slice(value.indexOf(',') + 1)).length <= avatarMaxBytes;
  } catch {
    return false;
  }
}

export async function mockTransport(request: ApiRequest): Promise<Response> {
  await new Promise((resolve) => setTimeout(resolve, 180));

  const requestId = crypto.randomUUID();
  const responseHeaders = new Headers({ 'Cache-Control': 'no-store', 'X-Request-Id': requestId });

  function success<T>(data: T, status = 200) {
    const payload: ApiSuccess<T> = { data, requestId };
    return Response.json(payload, { status, headers: responseHeaders });
  }

  function error(status: number, code: string, message: string, details: ApiErrorDetail[] = []) {
    const payload: ApiErrorEnvelope = { error: { code, message, details }, requestId };
    return Response.json(payload, { status, headers: responseHeaders });
  }

  function limited(seconds: number) {
    responseHeaders.set('Retry-After', String(seconds));
    return error(429, 'RATE_LIMITED', 'Có quá nhiều yêu cầu. Vui lòng chờ rồi thử lại.');
  }

  function unauthenticated() {
    responseHeaders.set('WWW-Authenticate', 'Bearer');
    return error(401, 'UNAUTHENTICATED', 'Phiên đăng nhập đã hết hạn.');
  }

  function verifyCurrentPassword(userId: string, password: unknown) {
    const failureKey = 'reauth:' + userId;
    const delay = rateDelay(failureKey, 5, false);
    if (delay) return limited(delay);

    const message = typeof password === 'string' ? validateUserField('password', password, 'login') : 'Nhập mật khẩu hiện tại.';
    if (message) {
      return error(400, 'VALIDATION_ERROR', message, [{ field: 'currentPassword', code: 'INVALID_FORMAT', message }]);
    }
    if (typeof password === 'string' && verifyMockPassword(userId, password)) return undefined;

    rateDelay(failureKey, 5);
    const incorrect = 'Mật khẩu hiện tại không đúng.';
    return error(400, 'INCORRECT_PASSWORD', incorrect, [{ field: 'currentPassword', code: 'INCORRECT_PASSWORD', message: incorrect }]);
  }

  const url = new URL(request.path, 'https://minibank.mock');

  if (request.method === 'POST' && request.path === '/api/v1/auth/register') {
    const delay = rateDelay('register', 10);
    if (delay) return limited(delay);

    const body = validBody(request.body, registerFields, 'register', ['profileDetails']);
    if ('details' in body) return error(400, 'VALIDATION_ERROR', 'Dữ liệu yêu cầu không hợp lệ.', body.details);

    const { email, password, displayName } = body.values;
    const { profileDetails } = request.body as { profileDetails?: unknown };
    const profile = profileDetails === undefined ? undefined : validProfileDetails(profileDetails, profileDetailLimits);
    if (profile && 'details' in profile) return error(400, 'VALIDATION_ERROR', 'Dữ liệu yêu cầu không hợp lệ.', profile.details);

    const user = registerMockUser(normalizeEmail(email), password, normalizeDisplayName(displayName), profile?.values);
    return user
      ? success(user, 201)
      : error(409, 'EMAIL_ALREADY_EXISTS', 'Email này đã được đăng ký.');
  }

  if (request.method === 'POST' && request.path === '/api/v1/auth/login') {
    const requestDelay = rateDelay('login', 30);
    if (requestDelay) return limited(requestDelay);

    const body = validBody(request.body, loginFields, 'login');
    if ('details' in body) return error(400, 'VALIDATION_ERROR', 'Dữ liệu yêu cầu không hợp lệ.', body.details);

    const email = normalizeEmail(body.values.email);
    const failureKey = 'login:' + email;
    const failedDelay = rateDelay(failureKey, 5, false);
    if (failedDelay) return limited(failedDelay);

    const session = signInMockUser(email, body.values.password);
    if (session) return success(session);

    rateDelay(failureKey, 5);
    return error(401, 'INVALID_CREDENTIALS', 'Email hoặc mật khẩu không đúng.');
  }

  if (request.method === 'PATCH' && request.path === '/api/v1/users/me/password') {
    const session = getMockSession(request.headers.get('Authorization'));
    if (!session) return unauthenticated();

    const input = request.body;
    if (!input || typeof input !== 'object' || Array.isArray(input)
      || Object.keys(input).some((key) => key !== 'currentPassword' && key !== 'newPassword')) {
      return error(400, 'VALIDATION_ERROR', 'Dữ liệu đổi mật khẩu không hợp lệ.');
    }
    const { currentPassword, newPassword } = input as Record<string, unknown>;
    const invalidPassword = typeof newPassword === 'string' ? validateUserField('password', newPassword, 'register') : 'Nhập mật khẩu mới.';
    const message = invalidPassword ?? (newPassword === currentPassword ? 'Mật khẩu mới phải khác mật khẩu hiện tại.' : undefined);
    if (message || typeof newPassword !== 'string') {
      return error(400, 'VALIDATION_ERROR', 'Mật khẩu mới không hợp lệ.', [
        { field: 'newPassword', code: 'INVALID_FORMAT', message: message ?? 'Nhập mật khẩu mới.' },
      ]);
    }

    const failure = verifyCurrentPassword(session.userId, currentPassword);
    if (failure) return failure;
    updateMockPassword(session.userId, newPassword);
    return success({ updated: true });
  }

  if (request.method === 'PATCH' && request.path === '/api/v1/users/me/personalization') {
    const session = getMockSession(request.headers.get('Authorization'));
    if (!session) return unauthenticated();

    const body = validBody(request.body, profileFields, 'profile', ['preferredName', 'avatarDataUrl']);
    if ('details' in body) return error(400, 'VALIDATION_ERROR', 'Hồ sơ cá nhân không hợp lệ.', body.details);
    const { preferredName, avatarDataUrl } = request.body as Record<string, unknown>;
    const name = typeof preferredName === 'string' ? normalizeDisplayName(preferredName) : undefined;
    if (name === undefined || Array.from(name).length > preferredNameMaxLength) {
      return error(400, 'VALIDATION_ERROR', 'Tên gọi ưu tiên không hợp lệ.', [
        { field: 'preferredName', code: 'INVALID_FORMAT', message: 'Tên gọi ưu tiên tối đa 60 ký tự.' },
      ]);
    }
    if (avatarDataUrl !== null && (typeof avatarDataUrl !== 'string' || !validAvatar(avatarDataUrl))) {
      return error(400, 'VALIDATION_ERROR', 'Ảnh đại diện không hợp lệ.', [
        { field: 'avatarDataUrl', code: 'INVALID_FORMAT', message: 'Chọn ảnh JPG, PNG hoặc WebP tối đa 512 KB.' },
      ]);
    }

    return success(updateMockPersonalization(session.userId, {
      displayName: normalizeDisplayName(body.values.displayName), preferredName: name, avatarDataUrl,
    }));
  }

  if (request.method === 'PATCH' && request.path === '/api/v1/users/me/account-information') {
    const session = getMockSession(request.headers.get('Authorization'));
    if (!session) return unauthenticated();

    const input = request.body;
    if (!input || typeof input !== 'object' || Array.isArray(input)
      || Object.keys(input).some((key) => !accountInformationFields.includes(key))) {
      return error(400, 'VALIDATION_ERROR', 'Yêu cầu cập nhật thông tin không hợp lệ.');
    }

    const { email, identityNumber, currentPassword, profileDetails } = input as Record<string, unknown>;
    const changes: AccountInformationUpdate = {};
    const details: ApiErrorDetail[] = [];
    for (const [field, value] of [['email', email], ['identityNumber', identityNumber]] as const) {
      if (value === undefined) continue;
      if (typeof value !== 'string') {
        details.push({ field, code: 'INVALID_FORMAT', message: 'Vui lòng nhập giá trị hợp lệ.' });
        continue;
      }
      const normalized = normalizeAccountInformationField(field, value);
      const message = validateAccountInformationField(field, normalized);
      if (message) details.push({ field, code: 'INVALID_FORMAT', message });
      else changes[field] = normalized;
    }
    if (profileDetails !== undefined) {
      const profile = validProfileDetails(profileDetails, profileUpdateLimits);
      if ('details' in profile) details.push(...profile.details);
      else changes.profileDetails = profile.values;
    }
    if (details.length) return error(400, 'VALIDATION_ERROR', 'Thông tin cập nhật không hợp lệ.', details);
    if (!changes.email && !changes.identityNumber && !Object.keys(changes.profileDetails ?? {}).length) {
      return error(400, 'VALIDATION_ERROR', 'Chưa có thông tin thay đổi.');
    }

    if (requiresProfileVerification(changes)) {
      const failure = verifyCurrentPassword(session.userId, currentPassword);
      if (failure) return failure;
    }

    const updated = updateMockProfileDetails(session.userId, {
      ...changes.profileDetails,
      ...(changes.identityNumber && { identityLastFour: changes.identityNumber.slice(-4) }),
    }, changes.email);
    if (updated) return success(updated);

    const message = 'Email này đã được đăng ký.';
    return error(409, 'EMAIL_ALREADY_EXISTS', message, [{ field: 'email', code: 'EMAIL_ALREADY_EXISTS', message }]);
  }

  if (request.path === '/api/v1/users/me') {
    const session = getMockSession(request.headers.get('Authorization'));
    if (!session) return unauthenticated();
    const user = getMockUser(session.userId);
    if (!user) return error(404, 'RESOURCE_NOT_FOUND', 'Không tìm thấy hồ sơ.');

    if (request.method === 'GET') return success(user);

    if (request.method === 'PATCH') {
      const input = request.body;
      if (input && typeof input === 'object' && Object.hasOwn(input, 'profileDetails') && 'profileDetails' in input) {
        const profile = validProfileDetails(input.profileDetails, editableProfileLimits);
        if (Object.keys(input).length !== 1 || 'details' in profile) {
          return error(400, 'VALIDATION_ERROR', 'Dữ liệu yêu cầu không hợp lệ.', 'details' in profile ? profile.details : []);
        }
        return success(updateMockProfileDetails(user.id, profile.values));
      }

      const body = validBody(request.body, profileFields, 'profile');
      if ('details' in body) return error(400, 'VALIDATION_ERROR', 'Dữ liệu yêu cầu không hợp lệ.', body.details);

      return success(updateMockDisplayName(user.id, normalizeDisplayName(body.values.displayName)));
    }

    responseHeaders.set('Allow', 'GET, PATCH');
    return error(405, 'METHOD_NOT_ALLOWED', 'Thao tác này không được hỗ trợ.');
  }

  const adminAccount = /^\/api\/v1\/admin\/accounts(?:\/([^/]+)(\/status)?)?$/.exec(url.pathname);
  if (adminAccount) {
    const session = getMockSession(request.headers.get('Authorization'));
    if (!session) return unauthenticated();
    if (session.role !== 'ADMIN') return error(403, 'FORBIDDEN', 'Chức năng này dành cho quản trị viên.');
    const [, rawId, statusPath] = adminAccount;
    if (request.method !== (statusPath ? 'PATCH' : 'GET')) {
      responseHeaders.set('Allow', statusPath ? 'PATCH' : 'GET');
      return error(405, 'METHOD_NOT_ALLOWED', 'Phương thức không hợp lệ.');
    }
    if (!rawId) {
      const result = listMockAccounts(url.searchParams);
      if (result.error) return error(400, 'VALIDATION_ERROR', result.error);
      return Response.json({ data: result.data, meta: result.meta, requestId }, { headers: responseHeaders });
    }
    if (!mockTransferIdPattern.test(rawId.toLowerCase()) || url.search) {
      return error(400, 'VALIDATION_ERROR', 'Yêu cầu tra cứu tài khoản không hợp lệ.');
    }
    const account = findMockAccountById(rawId);
    if (!account) return error(404, 'ACCOUNT_NOT_FOUND', 'Không tìm thấy tài khoản.');
    if (!statusPath) return success(account);
    const body = request.body;
    if (!body || typeof body !== 'object' || !('reason' in body) || typeof body.reason !== 'string'
        || !('status' in body) || (body.status !== 'ACTIVE' && body.status !== 'FROZEN')
        || Object.keys(body).some((key) => key !== 'reason' && key !== 'status')) {
      return error(400, 'VALIDATION_ERROR', 'Cần trạng thái và lý do hợp lệ.');
    }
    const reason = body.reason.normalize('NFC').trim();
    if ([...reason].length < 5 || [...reason].length > 500) {
      return error(400, 'VALIDATION_ERROR', 'Nhập lý do từ 5 đến 500 ký tự.');
    }
    return success(setMockAccountStatus(account, { status: body.status, reason }, session.userId, requestId));
  }

  if (url.pathname === '/api/v1/accounts/lookup' && request.method === 'GET') {
    const session = getMockSession(request.headers.get('Authorization'));
    if (!session) return unauthenticated();
    if (session.role !== 'CUSTOMER') return error(403, 'FORBIDDEN', 'Chức năng này dành cho khách hàng.');

    const delay = rateDelay('recipient:' + session.userId, 30);
    if (delay) return limited(delay);

    const number = url.searchParams.get('number');
    if (!number || !accountNumberPattern.test(number) || url.searchParams.size !== 1) {
      return error(400, 'VALIDATION_ERROR', 'Số tài khoản phải gồm đúng 10 chữ số.', [
        { field: 'number', code: 'INVALID_FORMAT', message: 'Nhập đúng 10 chữ số của tài khoản nhận.' },
      ]);
    }
    const recipient = findMockAccountByNumber(number);
    if (!recipient) return error(404, 'RECIPIENT_NOT_FOUND', 'Không tìm thấy số tài khoản này.');

    const { accountNumber, accountName, currency } = recipient;
    return success({ accountNumber, accountName, currency });
  }

  if (request.path === '/api/v1/transfers' && request.method === 'POST') {
    const session = getMockSession(request.headers.get('Authorization'));
    if (!session) return unauthenticated();
    if (session.role !== 'CUSTOMER') return error(403, 'FORBIDDEN', 'Chức năng này dành cho khách hàng.');

    const delay = rateDelay('transfer:' + session.userId, 30);
    if (delay) return limited(delay);

    const result = createMockTransfer(session.userId, request.headers.get('Idempotency-Key'), request.body);
    if ('code' in result) {
      if (result.status === 503) responseHeaders.set('Retry-After', '5');
      return error(result.status, result.code, result.message, result.details);
    }

    responseHeaders.set('Location', '/api/v1/transfers/' + result.transfer.id);
    responseHeaders.set('Idempotency-Replayed', String(result.replayed));
    if (result.transfer.status === 'PENDING') {
      responseHeaders.set('Retry-After', '2');
      return success(result.transfer, 202);
    }
    return success(result.transfer, result.replayed ? 200 : 201);
  }

  if (url.pathname === '/api/v1/transfers' && request.method === 'GET') {
    const session = getMockSession(request.headers.get('Authorization'));
    if (!session) return unauthenticated();

    const result = listMockTransfers(url.searchParams, session.userId, session.role === 'ADMIN');
    if ('code' in result) return error(result.status, result.code, result.message, result.details);
    return Response.json({ ...result, requestId }, { headers: responseHeaders });
  }

  if (url.pathname === '/api/v1/reports/summary' && request.method === 'GET') {
    const session = getMockSession(request.headers.get('Authorization'));
    if (!session) return unauthenticated();

    const result = getMockReportSummary(url.searchParams, session.userId, session.role === 'ADMIN');
    if ('code' in result) return error(result.status, result.code, result.message, result.details);
    return success(result);
  }

  if (url.pathname === '/api/v1/reports/export' && request.method === 'GET') {
    const session = getMockSession(request.headers.get('Authorization'));
    if (!session) return unauthenticated();

    const delay = rateDelay('report-export:' + session.userId, 5);
    if (delay) return limited(delay);

    const result = exportMockReport(url.searchParams, session.userId, session.role === 'ADMIN');
    if ('code' in result) return error(result.status, result.code, result.message, result.details);

    responseHeaders.set('Content-Type', 'text/csv; charset=utf-8');
    responseHeaders.set('Content-Disposition', `attachment; filename="${result.filename}"`);
    return new Response(result.csv, { headers: responseHeaders });
  }

  if (url.pathname === '/api/v1/notifications' && request.method === 'GET') {
    const session = getMockSession(request.headers.get('Authorization'));
    if (!session) return unauthenticated();

    const result = listMockNotifications(url.searchParams, session.userId);
    if ('code' in result) return error(400, result.code, result.message, result.details);
    return Response.json({ ...result, requestId }, { headers: responseHeaders });
  }

  const notificationRead = /^\/api\/v1\/notifications\/([^/]+)\/read$/.exec(url.pathname);
  if (notificationRead && request.method === 'PATCH') {
    const session = getMockSession(request.headers.get('Authorization'));
    if (!session) return unauthenticated();

    let notificationId: string;
    try {
      notificationId = decodeURIComponent(notificationRead[1]).trim().toLowerCase();
    } catch {
      notificationId = '';
    }
    if (!mockTransferIdPattern.test(notificationId)) {
      return error(400, 'VALIDATION_ERROR', 'Mã thông báo phải là UUID hợp lệ.', [
        { field: 'notificationId', code: 'INVALID_FORMAT', message: 'Mã thông báo không hợp lệ.' },
      ]);
    }
    if (url.searchParams.size) {
      return error(400, 'VALIDATION_ERROR', 'Yêu cầu đánh dấu đã đọc không hỗ trợ tham số query.',
        Array.from(url.searchParams.keys(), (key) => ({
          field: `query.${key}`, code: 'UNKNOWN_FIELD', message: 'Tham số này không được hỗ trợ.',
        })));
    }

    const body = request.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return error(400, 'VALIDATION_ERROR', 'Nội dung đánh dấu đã đọc phải là đối tượng rỗng.', [
        { field: 'body', code: 'INVALID_FORMAT', message: 'Gửi một đối tượng JSON rỗng.' },
      ]);
    }
    const fields = Object.keys(body);
    if (fields.length) {
      return error(400, 'VALIDATION_ERROR', 'Nội dung đánh dấu đã đọc phải là đối tượng rỗng.',
        fields.map((field) => ({ field, code: 'UNKNOWN_FIELD', message: 'Trường này không được hỗ trợ.' })));
    }

    const notification = markMockNotificationRead(session.userId, notificationId);
    if (!notification) return error(404, 'RESOURCE_NOT_FOUND', 'Không tìm thấy thông báo.');
    return success(notification);
  }

  const transferDetail = /^\/api\/v1\/transfers\/([^/]+)$/.exec(url.pathname);
  if (transferDetail && request.method === 'GET') {
    const session = getMockSession(request.headers.get('Authorization'));
    if (!session) return unauthenticated();

    const [, transferId] = transferDetail;
    if (url.search || !mockTransferIdPattern.test(transferId)) {
      return error(400, 'VALIDATION_ERROR', 'Mã giao dịch không hợp lệ.');
    }
    const transfer = getMockTransfer(transferId, session.userId, session.role === 'ADMIN');
    if (!transfer) return error(404, 'RESOURCE_NOT_FOUND', 'Không tìm thấy giao dịch.');
    if (transfer.status === 'PENDING') responseHeaders.set('Retry-After', '2');
    return success(transfer);
  }

  if (request.path === '/api/v1/accounts' || request.path === '/api/v1/accounts/me') {
    const session = getMockSession(request.headers.get('Authorization'));
    if (!session) return unauthenticated();
    if (session.role !== 'CUSTOMER') {
      return error(403, 'FORBIDDEN', 'Chức năng này dành cho khách hàng.');
    }

    if (request.path === '/api/v1/accounts/me' && request.method === 'GET') {
      const account = getMockAccount(session.userId);
      return account
        ? success(account)
        : error(404, 'ACCOUNT_NOT_FOUND', 'Bạn chưa mở tài khoản VND.');
    }

    if (request.path === '/api/v1/accounts' && request.method === 'POST') {
      const body = request.body;
      if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length) {
        return error(400, 'VALIDATION_ERROR', 'Nội dung mở tài khoản phải là đối tượng rỗng.', [
          { field: 'body', code: 'INVALID_FORMAT', message: 'Gửi một đối tượng JSON rỗng.' },
        ]);
      }

      const { account, created } = openMockAccount(session.userId, session.nameAtSignIn);
      if (created) responseHeaders.set('Location', '/api/v1/accounts/me');
      return success(account, created ? 201 : 200);
    }

    responseHeaders.set('Allow', request.path === '/api/v1/accounts/me' ? 'GET' : 'POST');
    return error(405, 'METHOD_NOT_ALLOWED', 'Thao tác này không được hỗ trợ.');
  }

  return error(404, 'RESOURCE_NOT_FOUND', 'Không tìm thấy tài nguyên.');
}
