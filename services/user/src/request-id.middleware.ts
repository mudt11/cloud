import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const defaultUserBodyLimit = 16 * 1024;
export const personalizationBodyLimit = 700 * 1024;

export function userBodyLimit(req: Pick<Request, 'method' | 'path'>) {
  // Base64 expands the 512 KiB image, so leave space for the JSON fields as well.
  return req.method === 'PATCH' && /^\/api\/v1\/users\/me\/personalization\/?$/i.test(req.path)
    ? personalizationBodyLimit
    : defaultUserBodyLimit;
}

export function sendPayloadTooLarge(req: Request, res: Response) {
  const limitKiB = userBodyLimit(req) / 1024;
  res.status(413).json({
    error: { code: 'PAYLOAD_TOO_LARGE', message: `Kích thước dữ liệu vượt quá giới hạn ${limitKiB} KiB`, details: [] },
    requestId: res.getHeader('X-Request-Id'),
  });
}

export class RequestIdMiddleware {
  use(req: Request, res: Response, next: NextFunction) {
    const supplied = req.header('X-Request-Id');
    if (supplied && !uuid.test(supplied)) {
      const id = randomUUID();
      res.setHeader('X-Request-Id', id);
      res.setHeader('Cache-Control', 'no-store');
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'X-Request-Id phải là UUID hợp lệ', details: [{ field: 'x-request-id', code: 'INVALID_FORMAT', message: 'X-Request-Id phải là UUID hợp lệ' }] }, requestId: id });
      return;
    }
    const id = supplied ? supplied.toLowerCase() : randomUUID();
    (req as Request & { requestId?: string }).requestId = id;
    res.setHeader('X-Request-Id', id);
    res.setHeader('Cache-Control', 'no-store');
    const started=Date.now();
    res.once('finish',()=>{if(process.env.NODE_ENV==='test'||process.env.JEST_WORKER_ID)return;const entry:any={level:'info',timestamp:new Date().toISOString(),service:'user',version:process.env.APP_VERSION||'dev',requestId:id,method:req.method,path:req.path,statusCode:res.statusCode,duration:Date.now()-started};if((req as any).errorCode)entry.errorCode=(req as any).errorCode;console.log(JSON.stringify(entry))});
    if (['POST', 'PUT', 'PATCH'].includes(req.method.toUpperCase())) {
      const length = Number(req.headers['content-length'] || 0);
      const hasBody = length > 0 || Boolean(req.headers['transfer-encoding']);
      if (hasBody && !String(req.headers['content-type'] || '').toLowerCase().includes('application/json')) {
        res.status(415).json({ error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Content-Type phải là application/json', details: [] }, requestId: id });
        return;
      }
      if (length > userBodyLimit(req)) {
        sendPayloadTooLarge(req, res);
        return;
      }
    }
    next();
  }
}
