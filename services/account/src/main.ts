import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { json } from 'express';
import { requestMiddleware } from './request.middleware';
import { ExceptionEnvelopeFilter } from './exception.filter';
import { RequestMethod } from '@nestjs/common';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  app.use(requestMiddleware);
  app.use(json({ limit: '16kb' }));
  app.setGlobalPrefix('api/v1', { exclude: [{ path:'health/live',method:RequestMethod.ALL },{ path:'health/ready',method:RequestMethod.ALL },{ path:'internal/v1/{*path}',method:RequestMethod.ALL }] });
  app.useGlobalFilters(new ExceptionEnvelopeFilter());
  app.enableCors({ origin: process.env.PUBLIC_ORIGIN || 'http://localhost:8080', credentials: true, exposedHeaders:['X-Request-Id','Idempotency-Replayed','Location','Retry-After'] });
  await app.listen(Number(process.env.PORT || 3002));
}
void bootstrap();
