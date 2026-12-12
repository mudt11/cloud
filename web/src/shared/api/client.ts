import type { ApiErrorDetail, ApiErrorEnvelope, ApiRequest, ApiSuccess } from './contracts';
import { currentAccessToken, replacementAccessToken, SessionExpiredError, sessionEvents } from '../session/session-manager';
import { browserSessionFetch } from '../session/browser-session';

export { sessionEvents };

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: ApiErrorDetail[] = [],
    readonly retryAfterSeconds?: number,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

interface RequestOptions {
  body?: unknown;
  accessToken?: string;
  idempotencyKey?: string;
}

export async function apiRequest<T>(
  method: ApiRequest['method'],
  path: ApiRequest['path'],
  options?: RequestOptions,
): Promise<T> {
  const payload = await apiRequestEnvelope<ApiSuccess<T>>(method, path, options);
  return payload.data;
}

export async function apiRequestEnvelope<T extends ApiSuccess<unknown>>(
  method: ApiRequest['method'],
  path: ApiRequest['path'],
  options: RequestOptions = {},
): Promise<T> {
  const { response, accessToken } = await sendRequest(method, path, options, 'application/json');
  const payload = await readPayload<T>(response);
  if (response.ok && payload && 'data' in payload) return payload;

  throw responseError(response, payload, accessToken);
}

export async function apiRequestCsv(path: ApiRequest['path'], options: RequestOptions) {
  const { response, accessToken } = await sendRequest('GET', path, options, 'text/csv');
  const mediaType = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  if (response.ok && mediaType === 'text/csv') return response;

  throw responseError(response, await readPayload(response), accessToken);
}

async function sendRequest(
  method: ApiRequest['method'],
  path: ApiRequest['path'],
  { body, accessToken, idempotencyKey }: RequestOptions,
  accept: string,
) {
  let usedToken: string | undefined;
  try {
    usedToken = accessToken ? await currentAccessToken(accessToken) : undefined;
  } catch (error) {
    if (error instanceof SessionExpiredError) throw new ApiError(401, 'UNAUTHENTICATED', error.message);
    throw error;
  }
  const headers = new Headers({ Accept: accept });
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  if (usedToken) headers.set('Authorization', 'Bearer ' + usedToken);
  if (idempotencyKey) headers.set('Idempotency-Key', idempotencyKey);

  const request = {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  };
  let response = path.startsWith('/api/v1/auth/browser/')
    ? await browserSessionFetch(path, body) : await fetch(path, request);
  const replacement = usedToken && response.status === 401 ? replacementAccessToken(usedToken) : undefined;
  if (replacement) {
    usedToken = await currentAccessToken(replacement);
    headers.set('Authorization', 'Bearer ' + usedToken);
    // Reuse the exact body and idempotency key for a request whose token changed in flight.
    response = await fetch(path, request);
  }
  return { response, accessToken: usedToken };
}

async function readPayload<T extends ApiSuccess<unknown>>(response: Response) {
  const payload: unknown = await response.json().catch(() => undefined);
  return payload && typeof payload === 'object' ? payload as T | ApiErrorEnvelope : undefined;
}

function responseError(response: Response, payload?: ApiSuccess<unknown> | ApiErrorEnvelope, accessToken?: string) {
  const retryAfterValue = response.headers.get('Retry-After');
  const retryAfterSeconds = retryAfterValue && /^[1-9][0-9]*$/.test(retryAfterValue)
    ? Number(retryAfterValue)
    : undefined;
  const apiError = payload && 'error' in payload && typeof payload.error?.code === 'string'
      && typeof payload.error.message === 'string'
    ? new ApiError(
        response.status,
        payload.error.code,
        payload.error.message,
        Array.isArray(payload.error.details) ? payload.error.details : [],
        retryAfterSeconds,
        payload.requestId,
      )
    : new ApiError(response.status, 'INVALID_RESPONSE', 'MiniBank nhận được phản hồi không hợp lệ.');

  if (accessToken && apiError.status === 401 && apiError.code === 'UNAUTHENTICATED') {
    sessionEvents.dispatchEvent(new CustomEvent('expired', { detail: accessToken }));
  }

  return apiError;
}
