import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const idPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const methods:[RegExp,string[]][]=[[/^\/api\/v1\/accounts$/,['POST']],[/^\/api\/v1\/accounts\/(me|lookup)$/,['GET']],[/^\/api\/v1\/admin\/accounts$/,['GET']],[/^\/api\/v1\/admin\/accounts\/[0-9a-f-]+$/i,['GET']],[/^\/api\/v1\/admin\/accounts\/[0-9a-f-]+\/status$/i,['PATCH']],[/^\/internal\/v1\/transfer-context$/,['POST']],[/^\/internal\/v1\/postings$/,['GET','POST']],[/^\/internal\/v1\/postings\/[0-9a-f-]+$/i,['GET']],[/^\/health\/(live|ready)$/,['GET']]];
export function requestMiddleware(req:Request,res:Response,next:NextFunction){
  const raw=req.header('X-Request-Id');
  if(raw&&!idPattern.test(raw)){const id=randomUUID();res.setHeader('X-Request-Id',id);res.setHeader('Cache-Control','no-store');res.status(400).json({error:{code:'VALIDATION_ERROR',message:'X-Request-Id phải là UUID hợp lệ',details:[{field:'x-request-id',code:'INVALID_FORMAT',message:'X-Request-Id phải là UUID hợp lệ'}]},requestId:id});return}
  const id=raw?raw.toLowerCase():randomUUID();(req as any).requestId=id;res.setHeader('X-Request-Id',id);res.setHeader('Cache-Control','no-store');
  const started=Date.now();res.once('finish',()=>{if(process.env.NODE_ENV==='test'||process.env.JEST_WORKER_ID)return;const entry:any={level:'info',timestamp:new Date().toISOString(),service:'account',version:process.env.APP_VERSION||'dev',requestId:id,method:req.method,path:req.path,statusCode:res.statusCode,duration:Date.now()-started};if((req as any).transferId)entry.transferId=(req as any).transferId;else if(/^[0-9a-f-]{36}$/i.test(String((req as any).body?.transferId||'')))entry.transferId=(req as any).body.transferId;if((req as any).errorCode)entry.errorCode=(req as any).errorCode;console.log(JSON.stringify(entry))});
  const allowed=methods.find(([pattern])=>pattern.test(req.path))?.[1];
  if(allowed&&!allowed.includes(req.method.toUpperCase())){res.setHeader('Allow',allowed.join(', '));res.status(405).json({error:{code:'METHOD_NOT_ALLOWED',message:'Phương thức HTTP không được hỗ trợ',details:[]},requestId:id});return}
  if(['POST','PUT','PATCH'].includes(req.method.toUpperCase())){
    const length=Number(req.headers['content-length']||0),hasBody=length>0||Boolean(req.headers['transfer-encoding']);
    if(hasBody&&!String(req.headers['content-type']||'').toLowerCase().includes('application/json')){res.status(415).json({error:{code:'UNSUPPORTED_MEDIA_TYPE',message:'Content-Type phải là application/json',details:[]},requestId:id});return}
    if(length>16_384){res.status(413).json({error:{code:'PAYLOAD_TOO_LARGE',message:'Kích thước dữ liệu vượt quá giới hạn 16 KiB',details:[]},requestId:id});return}
  }
  next();
}
