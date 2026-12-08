import { ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { createHash, randomUUID, randomInt } from 'node:crypto';

type Claims = { sub: string; role: string; name?: string };
type AccountStatus = 'ACTIVE' | 'FROZEN';
type AuditRow = {
  audit_id: string;
  actor_id: string;
  old_status: AccountStatus;
  new_status: AccountStatus;
  reason: string;
  created_at: Date | string;
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const vnd = /^[1-9][0-9]*$/;
const iso = (d: Date | string) => new Date(d).toISOString();
const accountDto = (r: any) => ({ id:r.id, userId:r.user_id, accountNumber:String(r.account_number).trim(), accountName:r.account_name, currency:r.currency, balance:String(r.balance), status:r.status, createdAt:iso(r.created_at), updatedAt:iso(r.updated_at) });

@Injectable()
export class AccountService {
  constructor(private readonly db: DataSource) {}
  private async rows<T=any>(sql:string, params:any[]=[]): Promise<T[]> { return this.db.query(sql,params); }
  async open(user:Claims) {
    for (let i=0;i<8;i++) {
      const number = String(randomInt(0,10_000_000_000)).padStart(10,'0');
      try {
        const found=await this.rows('SELECT * FROM accounts WHERE user_id=$1 AND currency=$2',[user.sub,'VND']);
        if(found[0]) return { data:accountDto(found[0]), status:200 };
        const created=await this.rows('INSERT INTO accounts(account_number,user_id,account_name,currency,balance,status) VALUES($1,$2,$3,\'VND\',0,\'ACTIVE\') ON CONFLICT(user_id,currency) DO NOTHING RETURNING *',[number,user.sub,(user.name||'').normalize('NFC').trim().slice(0,100)]);
        if(created[0]) return { data:accountDto(created[0]), status:201 };
      } catch(e:any) { if(e?.code==='23505') continue; throw e; }
    }
    throw new ServiceUnavailableException('Không thể cấp số tài khoản duy nhất');
  }
  async mine(userId:string) { const r=(await this.rows('SELECT * FROM accounts WHERE user_id=$1 AND currency=\'VND\'',[userId]))[0]; if(!r) throw new NotFoundException({code:'ACCOUNT_NOT_FOUND',message:'Không tìm thấy tài khoản'}); return accountDto(r); }
  async lookup(number:string) { const r=(await this.rows('SELECT account_number,account_name,currency FROM accounts WHERE account_number=$1',[number]))[0]; if(!r) throw new NotFoundException({code:'RECIPIENT_NOT_FOUND',message:'Không tìm thấy người nhận'}); return {accountNumber:String(r.account_number).trim(),accountName:r.account_name,currency:r.currency}; }
  async list(query:any) {
    const page=Number(query.page||1), size=Number(query.pageSize||20); if(!Number.isInteger(page)||page<1||!Number.isInteger(size)||size<1||size>100) throw new TypeError('page');
    const where:string[]=[], p:any[]=[]; const add=(col:string,val:any)=>{p.push(val);where.push(`${col}=$${p.length}`);};
    if(query.accountNumber!==undefined){if(!/^\d{10}$/.test(query.accountNumber))throw new TypeError('accountNumber');add('account_number',query.accountNumber)}
    if(query.userId!==undefined){if(!uuid.test(query.userId))throw new TypeError('userId');add('user_id',query.userId)}
    if(query.status!==undefined){if(!['ACTIVE','FROZEN'].includes(query.status))throw new TypeError('status');add('status',query.status)}
    const clause=where.length?` WHERE ${where.join(' AND ')}`:''; const count=(await this.rows(`SELECT count(*)::int AS n FROM accounts${clause}`,p))[0].n;
    p.push(size,(page-1)*size);const rows=await this.rows(`SELECT * FROM accounts${clause} ORDER BY created_at DESC,id DESC LIMIT $${p.length-1} OFFSET $${p.length}`,p);
    return {items:rows.map(accountDto),meta:{page,pageSize:size,totalItems:count,totalPages:count?Math.ceil(count/size):0}};
  }
  async get(id:string){ if(!uuid.test(id))throw new TypeError('accountId');const r=(await this.rows('SELECT * FROM accounts WHERE id=$1',[id]))[0];if(!r)throw new NotFoundException({code:'ACCOUNT_NOT_FOUND',message:'Không tìm thấy tài khoản'});return accountDto(r); }

  async listStatusHistory(id: string, page: number) {
    await this.get(id);
    const pageSize = 20;
    const [{ total_items: totalItems }] = await this.rows<{ total_items: number }>(
      'SELECT count(*)::int AS total_items FROM account_audit WHERE account_id=$1',
      [id],
    );
    const totalPages = Math.ceil(totalItems / pageSize);
    const rows = page > totalPages ? [] : await this.rows<AuditRow>(
      `SELECT audit_id, actor_id, old_status, new_status, reason, created_at
        FROM account_audit WHERE account_id=$1
        ORDER BY created_at DESC, audit_id DESC LIMIT $2 OFFSET $3`,
      [id, pageSize, (page - 1) * pageSize],
    );
    const items = rows.map((row) => ({
      id: row.audit_id,
      actorId: row.actor_id,
      oldStatus: row.old_status,
      newStatus: row.new_status,
      reason: row.reason,
      createdAt: iso(row.created_at),
    }));
    return { items, meta: { page, pageSize, totalItems, totalPages } };
  }

  async setStatus(id: string, actor: Claims, body: any, requestId: string) {
    const status = body?.status;
    const reason = typeof body?.reason === 'string' ? body.reason.normalize('NFC').trim() : '';
    if (Object.keys(body || {}).some((key) => !['status', 'reason'].includes(key))
        || !['ACTIVE', 'FROZEN'].includes(status) || [...reason].length < 5 || [...reason].length > 500) {
      throw new TypeError('status');
    }

    const runner = this.db.createQueryRunner();
    try {
      await runner.connect();
      await runner.startTransaction();
      const [account] = await runner.query('SELECT * FROM accounts WHERE id=$1 FOR UPDATE', [id]);
      if (!account) throw new NotFoundException({ code: 'ACCOUNT_NOT_FOUND', message: 'Không tìm thấy tài khoản' });

      let result = account;
      if (account.status !== status) {
        const update = await runner.query(
          'UPDATE accounts SET status=$2,updated_at=now() WHERE id=$1 RETURNING *',
          [id, status],
          true,
        );
        [result] = update.records;
        const [{ audit_id: eventId, created_at: changedAt }] = await runner.query(
          `INSERT INTO account_audit(actor_id,account_id,old_status,new_status,reason,request_id)
            VALUES($1,$2,$3,$4,$5,$6) RETURNING audit_id, created_at`,
          [actor.sub, id, account.status, status, reason, requestId],
        );
        const event = {
          eventId,
          eventType: 'AccountStatusChanged',
          schemaVersion: 1,
          occurredAt: iso(changedAt),
          producer: 'account',
          correlationId: requestId,
          payload: {
            accountId: id,
            recipientUserId: account.user_id,
            accountNumberLastFour: String(account.account_number).trim().slice(-4),
            oldStatus: account.status,
            newStatus: status,
            reason,
          },
        };
        await runner.query('INSERT INTO outbox(event_id,type,version,payload) VALUES($1,$2,1,$3)',
          [eventId, event.eventType, event]);
      }
      const updated = accountDto(result);
      await runner.commitTransaction();
      return updated;
    } catch (error) {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      throw error;
    } finally {
      await runner.release();
    }
  }
  async context(body:any) {
    const [from,to]=await Promise.all([this.rows('SELECT * FROM accounts WHERE id=$1',[body.fromAccountId]),this.rows('SELECT * FROM accounts WHERE account_number=$1',[body.toAccountNumber])]);
    if(!from[0]||from[0].user_id!==body.requesterUserId)throw new NotFoundException({code:'ACCOUNT_NOT_FOUND',message:'Không tìm thấy tài khoản nguồn'});
    if(!to[0])throw new NotFoundException({code:'RECIPIENT_NOT_FOUND',message:'Không tìm thấy người nhận'});
    if(from[0].id===to[0].id)throw new ConflictException({code:'SAME_ACCOUNT',message:'Không thể chuyển tới cùng tài khoản'});
    const ref=(a:any)=>({id:a.id,userId:a.user_id,accountNumber:String(a.account_number).trim(),accountName:a.account_name,currency:a.currency,status:a.status});
    return {from:ref(from[0]),to:ref(to[0])};
  }
  async post(b:any) {
    const amount=BigInt(b.amount); const normalized={requesterUserId:b.requesterUserId,fromAccountId:b.fromAccountId,toAccountId:b.toAccountId,amount:b.amount,currency:b.currency,description:b.description};
    const hash=createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
    const runner=this.db.createQueryRunner();await runner.connect();await runner.startTransaction();
    try {
      const prior=async()=> (await runner.query('SELECT payload_hash,receipt FROM posting_requests WHERE transfer_id=$1',[b.transferId]))[0];
      await runner.query('SELECT pg_advisory_xact_lock(hashtext($1))',[b.transferId]);
      let old=await prior();if(old){if(old.payload_hash!==hash)throw new ConflictException({code:'POSTING_CONFLICT',message:'transferId đã được dùng với nội dung khác'});await runner.commitTransaction();return {receipt:old.receipt,replayed:true};}
      const ids=[b.fromAccountId,b.toAccountId].sort((a:string,b:string)=>a.localeCompare(b));
      const accounts=await runner.query('SELECT * FROM accounts WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE',[ids]);
      old=await prior();if(old){if(old.payload_hash!==hash)throw new ConflictException({code:'POSTING_CONFLICT',message:'transferId đã được dùng với nội dung khác'});await runner.commitTransaction();return {receipt:old.receipt,replayed:true};}
      const from=accounts.find((a:any)=>a.id===b.fromAccountId),to=accounts.find((a:any)=>a.id===b.toAccountId);let reason:string|null=null;
      if(!from||!to)reason='ACCOUNT_NOT_FOUND';else if(from.id===to.id)reason='SAME_ACCOUNT';else if(from.user_id!==b.requesterUserId)reason='OWNER_MISMATCH';else if(from.currency!==b.currency||to.currency!==b.currency)reason='CURRENCY_MISMATCH';else if(from.status!=='ACTIVE'||to.status!=='ACTIVE')reason='ACCOUNT_FROZEN';else if(BigInt(from.balance)<amount)reason='INSUFFICIENT_FUNDS';
      const now=new Date().toISOString(), eventId=reason?null:randomUUID();
      const receipt={transferId:b.transferId,requesterUserId:b.requesterUserId,fromAccountId:b.fromAccountId,toAccountId:b.toAccountId,fromUserId:from?.user_id??null,toUserId:to?.user_id??null,fromAccountNumber:from?String(from.account_number).trim():null,toAccountNumber:to?String(to.account_number).trim():null,amount:b.amount,currency:b.currency,description:b.description,status:reason?'REJECTED':'APPLIED',reasonCode:reason,decidedAt:now,committedAt:reason?null:now,eventId};
      if(!reason){
        await runner.query('UPDATE accounts SET balance=balance-$2::bigint,updated_at=$3 WHERE id=$1',[from.id,b.amount,now]);await runner.query('UPDATE accounts SET balance=balance+$2::bigint,updated_at=$3 WHERE id=$1',[to.id,b.amount,now]);
        await runner.query('INSERT INTO ledger_entries(operation_id,account_id,signed_amount,kind) VALUES($1,$2,-$3::bigint,\'TRANSFER_DEBIT\'),($1,$4,$3::bigint,\'TRANSFER_CREDIT\')',[b.transferId,from.id,b.amount,to.id]);
      }
      await runner.query('INSERT INTO posting_requests(transfer_id,payload_hash,requester_user_id,from_account_id,to_account_id,amount,currency,description,status,reason_code,decided_at,committed_at,event_id,receipt) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)',[b.transferId,hash,b.requesterUserId,b.fromAccountId,b.toAccountId,b.amount,b.currency,b.description,receipt.status,reason,now,receipt.committedAt,eventId,receipt]);
      if(!reason){const payload={eventId,eventType:'TransferPosted',schemaVersion:1,occurredAt:now,producer:'account',correlationId:b.transferId,payload:{transferId:b.transferId,requesterUserId:b.requesterUserId,fromAccountId:b.fromAccountId,toAccountId:b.toAccountId,fromUserId:from.user_id,toUserId:to.user_id,fromAccountNumber:String(from.account_number).trim(),toAccountNumber:String(to.account_number).trim(),amount:b.amount,currency:b.currency,description:b.description,committedAt:now}};await runner.query('INSERT INTO outbox(event_id,type,version,payload) VALUES($1,\'TransferPosted\',1,$2)',[eventId,payload]);}
      await runner.commitTransaction();return {receipt,replayed:false};
    }catch(e:any){await runner.rollbackTransaction();if(['40P01','55P03','40001','08000','08003','08006'].includes(e?.code))throw new ServiceUnavailableException({code:'SERVICE_UNAVAILABLE',message:'Account DB đang tạm thời không khả dụng'});throw e}finally{await runner.release()}
  }
  async getPosting(id:string){const r=(await this.rows('SELECT receipt FROM posting_requests WHERE transfer_id=$1',[id]))[0];if(!r)throw new NotFoundException({code:'POSTING_NOT_FOUND',message:'Chưa có kết quả ghi tiền đã xác nhận'});return r.receipt;}
  async listPostings(limit:number,cursor?:string){if(!Number.isInteger(limit)||limit<1||limit>500)throw new TypeError('limit');let after='00000000-0000-0000-0000-000000000000';if(cursor){try{const raw=Buffer.from(cursor,'base64url').toString();const o=JSON.parse(raw);if(o.version!==1||!uuid.test(o.afterTransferId))throw 0;after=o.afterTransferId}catch{throw new TypeError('cursor')}}const rows=await this.rows('SELECT transfer_id,receipt FROM posting_requests WHERE transfer_id>$1 ORDER BY transfer_id ASC LIMIT $2',[after,limit+1]);const hasMore=rows.length>limit,items=rows.slice(0,limit).map((r:any)=>r.receipt);return {items,meta:{limit,hasMore,nextCursor:hasMore?Buffer.from(JSON.stringify({version:1,afterTransferId:rows[limit-1].transfer_id})).toString('base64url'):null}};}
  async seed(b:any){const amount=BigInt(b.amount),hash=createHash('sha256').update(JSON.stringify({accountId:b.accountId,amount:b.amount,actorId:b.actorId})).digest('hex');const r=this.db.createQueryRunner();await r.connect();await r.startTransaction();try{let old=(await r.query('SELECT * FROM demo_fundings WHERE funding_id=$1',[b.fundingId]))[0];if(old){if(old.payload_hash!==hash)throw new ConflictException('fundingId conflict');await r.commitTransaction();return {fundingId:old.funding_id,accountId:old.account_id,amount:String(old.amount),balanceAfter:String(old.balance_after),appliedAt:iso(old.applied_at),replayed:true}}const a=(await r.query('SELECT * FROM accounts WHERE id=$1 FOR UPDATE',[b.accountId]))[0];if(!a)throw new NotFoundException('ACCOUNT_NOT_FOUND');const now=new Date();const after=BigInt(a.balance)+amount;await r.query('UPDATE accounts SET balance=$2,updated_at=$3 WHERE id=$1',[b.accountId,String(after),now]);await r.query('INSERT INTO demo_fundings(funding_id,run_id,account_id,amount,payload_hash,actor_id,balance_after,applied_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[b.fundingId,b.runId,b.accountId,b.amount,hash,b.actorId,String(after),now]);await r.query('INSERT INTO ledger_entries(operation_id,account_id,signed_amount,kind) VALUES($1,$2,$3,\'DEMO_SEED\')',[b.fundingId,b.accountId,b.amount]);await r.commitTransaction();return {fundingId:b.fundingId,accountId:b.accountId,amount:b.amount,balanceAfter:String(after),appliedAt:now.toISOString(),replayed:false}}catch(e){await r.rollbackTransaction();throw e}finally{await r.release()}}
}
