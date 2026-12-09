import { AccountService } from './account.service';
import { createHash } from 'node:crypto';

const user='11111111-1111-4111-8111-111111111111';
const from='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const to='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const transfer='33333333-3333-4333-8333-333333333333';
const command={transferId:transfer,requesterUserId:user,fromAccountId:from,toAccountId:to,amount:'100',currency:'VND',description:'demo'};
const account=(id:string,owner:string,balance:string)=>({id,user_id:owner,account_number:id===from?'1000000001':'1000000002',account_name:'Member',currency:'VND',status:'ACTIVE',balance});
function harness(rows:(sql:string)=>any[][]){const calls:string[]=[];const runner:any={connect:jest.fn(),startTransaction:jest.fn(),commitTransaction:jest.fn(),rollbackTransaction:jest.fn(),release:jest.fn(),query:jest.fn(async(sql:string)=>{calls.push(sql);return rows(sql)})};const db:any={query:jest.fn(),createQueryRunner:jest.fn(()=>runner)};return {service:new AccountService(db),runner,calls}}

describe('AccountService posting invariants',()=>{
  it('applies one transfer with two balanced ledger rows and a TransferPosted outbox event',async()=>{
    const h=harness(sql=>{if(sql.includes('SELECT payload_hash,receipt'))return [];if(sql.includes('SELECT * FROM accounts WHERE id = ANY'))return [account(from,user,'1000'),account(to,'22222222-2222-4222-8222-222222222222','0')];return []});
    const result=await h.service.post(command);
    expect(result.replayed).toBe(false);expect(result.receipt.status).toBe('APPLIED');expect(result.receipt.amount).toBe('100');
    expect(h.calls.some(s=>s.includes('pg_advisory_xact_lock'))).toBe(true);
    expect(h.calls.some(s=>s.includes('TRANSFER_DEBIT')&&s.includes('TRANSFER_CREDIT'))).toBe(true);
    expect(h.calls.some(s=>s.includes("INSERT INTO outbox"))).toBe(true);
    expect(h.runner.commitTransaction).toHaveBeenCalledTimes(1);
  });
  it('persists an insufficient-funds receipt without changing balances or writing ledger/outbox',async()=>{
    const h=harness(sql=>{if(sql.includes('SELECT payload_hash,receipt'))return [];if(sql.includes('SELECT * FROM accounts WHERE id = ANY'))return [account(from,user,'0'),account(to,'22222222-2222-4222-8222-222222222222','0')];return []});
    const result=await h.service.post(command);
    expect(result.receipt).toMatchObject({status:'REJECTED',reasonCode:'INSUFFICIENT_FUNDS',eventId:null,committedAt:null});
    expect(h.calls.some(s=>s.includes('UPDATE accounts'))).toBe(false);
    expect(h.calls.some(s=>s.includes('ledger_entries'))).toBe(false);
    expect(h.calls.some(s=>s.includes('INSERT INTO outbox'))).toBe(false);
  });
  it('replays an identical durable receipt before rechecking account state',async()=>{
    const canonical={requesterUserId:user,fromAccountId:from,toAccountId:to,amount:'100',currency:'VND',description:'demo'};
    const payloadHash=createHash('sha256').update(JSON.stringify(canonical)).digest('hex'),receipt={transferId:transfer,status:'REJECTED',reasonCode:'INSUFFICIENT_FUNDS'};
    const h=harness(sql=>sql.includes('SELECT payload_hash,receipt')?[{payload_hash:payloadHash,receipt}]:[]);
    const result=await h.service.post(command);
    expect(result).toEqual({receipt,replayed:true});expect(h.calls.some(s=>s.includes('FOR UPDATE'))).toBe(false);
  });
});
