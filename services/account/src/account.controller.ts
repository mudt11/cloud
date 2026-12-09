import { BadRequestException, Body, Controller, Get, HttpException, Param, Patch, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AccountService } from './account.service';
import { AuthGuard, MachineGuard, requireRole } from './auth.guard';

const id=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const fail=(field:string)=>new BadRequestException({code:'VALIDATION_ERROR',message:'Dữ liệu yêu cầu không hợp lệ',details:[{field,code:'INVALID_FORMAT',message:'Giá trị trường không hợp lệ'}]});
const noQuery=(req:any)=>{const key=Object.keys(req.query||{})[0];if(key)throw new BadRequestException({code:'VALIDATION_ERROR',message:'Endpoint không nhận query',details:[{field:`query.${key}`,code:'UNKNOWN_FIELD',message:'Query không được hỗ trợ'}]})};
const exact=(b:any,keys:string[])=>{if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).length!==keys.length||Object.keys(b).some(k=>!keys.includes(k)))throw fail('body')};
const uuidField=(v:any,k:string)=>{if(typeof v!=='string'||!id.test(v))throw fail(k)};
const lookupCounts=new Map<string,{start:number,count:number}>();
type AdminRequest = Request & { user: { sub: string }; requestId: string };

@Controller()
export class AccountController {
  private static readonly counters=new Map<string,{start:number,count:number}>();
  constructor(private readonly svc:AccountService){}
  private rate(userId:string){const now=Date.now(),entry=AccountController.counters.get(userId);if(!entry||now-entry.start>=60_000){AccountController.counters.set(userId,{start:now,count:1});return}if(entry.count>=120)throw new HttpException({code:'RATE_LIMITED',message:'Vượt quá giới hạn tần suất yêu cầu'},429);entry.count++}
  @Post('accounts') @UseGuards(AuthGuard) async open(@Body() b:any,@Req() req:any,@Res({passthrough:true}) res:Response){requireRole(req,'CUSTOMER');this.rate(req.user.sub);noQuery(req);exact(b,[]);const out=await this.svc.open(req.user);res.status(out.status);if(out.status===201)res.setHeader('Location','/api/v1/accounts/me');return {data:out.data,requestId:req.requestId}}
  @Get('accounts/me') @UseGuards(AuthGuard) async mine(@Req() req:any){requireRole(req,'CUSTOMER');this.rate(req.user.sub);noQuery(req);return {data:await this.svc.mine(req.user.sub),requestId:req.requestId}}
  @Get('accounts/lookup') @UseGuards(AuthGuard) async lookup(@Query() q:any,@Req() req:any){requireRole(req,'CUSTOMER');if(Object.keys(q).length!==1||!/^\d{10}$/.test(q.number||''))throw fail('number');const key=req.user.sub,now=Date.now(),e=lookupCounts.get(key);if(!e||now-e.start>=60000)lookupCounts.set(key,{start:now,count:1});else if(e.count>=30)throw new HttpException({code:'RATE_LIMITED',message:'Vượt quá giới hạn tần suất yêu cầu'},429);else e.count++;return {data:await this.svc.lookup(q.number),requestId:req.requestId}}
  @Get('admin/accounts') @UseGuards(AuthGuard) async list(@Query() q:any,@Req() req:any){requireRole(req,'ADMIN');this.rate(req.user.sub);if(Object.keys(q).some(k=>!['page','pageSize','accountNumber','userId','status'].includes(k)))throw fail('query');try{const out=await this.svc.list(q);return {data:{items:out.items},meta:out.meta,requestId:req.requestId}}catch(e){if(e instanceof TypeError)throw fail(e.message);throw e}}
  @Get('admin/accounts/:id') @UseGuards(AuthGuard) async get(@Param('id') id:string,@Req() req:any){requireRole(req,'ADMIN');this.rate(req.user.sub);noQuery(req);uuidField(id,'accountId');try{return {data:await this.svc.get(id),requestId:req.requestId}}catch(e){if(e instanceof TypeError)throw fail(e.message);throw e}}

  @Get('admin/accounts/:id/audit')
  @UseGuards(AuthGuard)
  async audit(@Param('id') id: string, @Query() query: Record<string, unknown>, @Req() req: AdminRequest) {
    requireRole(req, 'ADMIN');
    this.rate(req.user.sub);
    uuidField(id, 'accountId');
    if (Object.keys(query).some((key) => key !== 'page')) throw fail('query');

    const rawPage = query.page ?? '1';
    if (typeof rawPage !== 'string' || !/^[1-9][0-9]*$/.test(rawPage)) throw fail('page');
    const page = Number(rawPage);
    if (!Number.isSafeInteger(page)) throw fail('page');

    const { items, meta } = await this.svc.listStatusHistory(id, page);
    return { data: { items }, meta, requestId: req.requestId };
  }

  @Patch('admin/accounts/:id/status') @UseGuards(AuthGuard) async status(@Param('id') id:string,@Body() b:any,@Req() req:any){requireRole(req,'ADMIN');this.rate(req.user.sub);noQuery(req);uuidField(id,'accountId');try{return {data:await this.svc.setStatus(id,req.user,b,req.requestId),requestId:req.requestId}}catch(e){if(e instanceof TypeError)throw fail(e.message);throw e}}
}

@Controller()
@UseGuards(MachineGuard)
export class InternalAccountController {
  constructor(private readonly svc:AccountService){}
  @Post('internal/v1/transfer-context') async context(@Body() b:any,@Req() req:any){noQuery(req);exact(b,['requesterUserId','fromAccountId','toAccountNumber']);uuidField(b.requesterUserId,'requesterUserId');uuidField(b.fromAccountId,'fromAccountId');if(!/^\d{10}$/.test(b.toAccountNumber))throw fail('toAccountNumber');try{return {data:await this.svc.context(b),requestId:req.requestId}}catch(e:any){if(e?.response?.code==='SAME_ACCOUNT')throw new BadRequestException(e.response);throw e}}
  @Post('internal/v1/postings') async post(@Body() b:any,@Req() req:any,@Res({passthrough:true}) res:Response){noQuery(req);exact(b,['transferId','requesterUserId','fromAccountId','toAccountId','amount','currency','description']);for(const k of ['transferId','requesterUserId','fromAccountId','toAccountId'])uuidField(b[k],k);if(typeof b.amount!=='string'||!/^([1-9][0-9]*)$/.test(b.amount)||BigInt(b.amount)>1000000000n)throw fail('amount');if(b.currency!=='VND'||typeof b.description!=='string'||[...b.description.normalize('NFC').trim()].length>140)throw fail('currency');b.description=b.description.normalize('NFC').trim();const result=await this.svc.post(b);res.status(result.replayed?200:201);res.setHeader('Idempotency-Replayed',String(result.replayed));return {data:result.receipt,requestId:req.requestId}}
  @Get('internal/v1/postings/:id') async get(@Param('id') id:string,@Req() req:any){noQuery(req);uuidField(id,'transferId');return {data:await this.svc.getPosting(id),requestId:req.requestId}}
  @Get('internal/v1/postings') async list(@Query() q:any,@Req() req:any){if(Object.keys(q).some(k=>!['limit','cursor'].includes(k))||typeof q.cursor==='string'&&q.cursor.length>1024)throw fail('query');const limit=q.limit===undefined?100:Number(q.limit);try{return {...await this.svc.listPostings(limit,q.cursor),requestId:req.requestId}}catch(e){if(e instanceof TypeError)throw fail(e.message);throw e}}
}
