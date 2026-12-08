import type { ApiErrorDetail, ApiErrorEnvelope, ApiRequest, ApiSuccess } from './contracts';

export const sessionEvents = new EventTarget();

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
  const response = await sendRequest(method, path, options, 'application/json');
  const payload = await readPayload<T>(response);
  if (response.ok && payload && 'data' in payload) return payload;

  throw responseError(response, payload, options.accessToken);
}

export async function apiRequestCsv(path: ApiRequest['path'], options: RequestOptions) {
  const response = await sendRequest('GET', path, options, 'text/csv');
  const mediaType = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  if (response.ok && mediaType === 'text/csv') return response;

  throw responseError(response, await readPayload(response), options.accessToken);
}

function sendRequest(
  method: ApiRequest['method'],
  path: ApiRequest['path'],
  { body, accessToken, idempotencyKey }: RequestOptions,
  accept: string,
) {
  const headers = new Headers({ Accept: accept });
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  if (accessToken) headers.set('Authorization', 'Bearer ' + accessToken);
  if (idempotencyKey) headers.set('Idempotency-Key', idempotencyKey);

  return fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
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
