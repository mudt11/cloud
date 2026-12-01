import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { connect } from 'amqplib';

type AmqpConnection = Awaited<ReturnType<typeof connect>>;
type AmqpConfirmChannel = Awaited<ReturnType<AmqpConnection['createConfirmChannel']>>;

@Injectable()
export class OutboxPublisher implements OnModuleInit,OnModuleDestroy {
  private readonly log=new Logger(OutboxPublisher.name);private conn?:AmqpConnection;private channel?:AmqpConfirmChannel;private timer?:NodeJS.Timeout;private busy=false;
  constructor(private readonly db:DataSource){}
  async onModuleInit(){this.timer=setInterval(()=>void this.drain(),1000);this.timer.unref()}
  async onModuleDestroy(){if(this.timer)clearInterval(this.timer);await this.channel?.close().catch(()=>undefined);await this.conn?.close().catch(()=>undefined)}
  private async ensureChannel(){if(this.channel)return;this.conn=await connect(process.env.RABBITMQ_URL||'amqp://guest:guest@localhost:5672');this.channel=await this.conn.createConfirmChannel();await this.channel.assertExchange('bank.events.v1','topic',{durable:true});this.conn.on('close',()=>{this.channel=undefined;this.conn=undefined});}
  private async drain(){if(this.busy)return;this.busy=true;try{await this.ensureChannel();const rows=await this.db.transaction(async manager=>{const items=await manager.query("SELECT event_id,payload FROM outbox WHERE published_at IS NULL AND (lease_until IS NULL OR lease_until<now()) ORDER BY created_at LIMIT 20 FOR UPDATE SKIP LOCKED");for(const x of items)await manager.query('UPDATE outbox SET lease_until=now()+interval \'30 seconds\',attempt_count=attempt_count+1 WHERE event_id=$1',[x.event_id]);return items});for(const row of rows){try{await new Promise<void>((resolve,reject)=>{this.channel!.publish('bank.events.v1','transfer.posted.v1',Buffer.from(JSON.stringify(row.payload)),{persistent:true,contentType:'application/json',messageId:row.event_id},err=>err?reject(err):resolve())});await this.db.query('UPDATE outbox SET published_at=now(),lease_until=NULL WHERE event_id=$1',[row.event_id])}catch{await this.db.query('UPDATE outbox SET lease_until=NULL WHERE event_id=$1',[row.event_id]);break}}}catch{this.log.warn('Outbox delivery deferred; the publisher will retry');this.channel=undefined;this.conn=undefined}finally{this.busy=false}}
}
