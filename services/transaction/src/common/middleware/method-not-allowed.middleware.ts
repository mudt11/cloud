import type { Request, Response, NextFunction } from 'express';
import { randomUUID } from 'node:crypto';

interface RouteRule {
  pattern: RegExp;
  allowedMethods: string[];
}

const TRANSACTION_ROUTES: RouteRule[] = [
  { pattern: /^\/health\/live\/?$/, allowedMethods: ['GET'] },
  { pattern: /^\/health\/ready\/?$/, allowedMethods: ['GET'] },
  { pattern: /^\/api\/v1\/?$/, allowedMethods: ['GET'] },
  { pattern: /^\/api\/v1\/transfers\/?$/, allowedMethods: ['GET', 'POST'] },
  { pattern: /^\/api\/v1\/transfers\/[^/]+\/?$/, allowedMethods: ['GET'] },
  { pattern: /^\/api\/v1\/reports\/summary\/?$/, allowedMethods: ['GET'] },
  { pattern: /^\/api\/v1\/reports\/export\/?$/, allowedMethods: ['GET'] },
];

/**
 * Middleware xử lý 405 METHOD_NOT_ALLOWED + header Allow theo Tài liệu 06 C02.
 */
export function methodNotAllowedMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const method = req.method?.toUpperCase();
  // Cho phép OPTIONS (CORS preflight) và HEAD đi qua
  if (!method || method === 'OPTIONS' || method === 'HEAD') {
    next();
    return;
  }

  const path = req.path || req.url.split('?')[0];
  const matched = TRANSACTION_ROUTES.find((rule) => rule.pattern.test(path));
  if (!matched || matched.allowedMethods.includes(method)) {
    next();
    return;
  }

  const reqIdHeader = req.headers['x-request-id'];
  const requestId =
    typeof reqIdHeader === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      reqIdHeader.trim(),
    )
      ? reqIdHeader.trim().toLowerCase()
      : randomUUID();

  res.setHeader('Allow', matched.allowedMethods.join(', '));
  res.setHeader('X-Request-Id', requestId);
  res.setHeader('Cache-Control', 'no-store');
  res.status(405).json({
    error: {
      code: 'METHOD_NOT_ALLOWED',
      message: 'Phương thức HTTP không được hỗ trợ cho đường dẫn này',
      details: [],
    },
    requestId,
  });
}
