import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { json } from 'express';
import { AppModule } from './app.module';
import { RequestIdMiddleware } from './request-id.middleware';
import { ExceptionEnvelopeFilter } from './exception.filter';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  app.use((req, res, next) => new RequestIdMiddleware().use(req, res, next));
  app.use(json({ limit: '16kb' }));
  app.useGlobalFilters(new ExceptionEnvelopeFilter());
  app.setGlobalPrefix('api/v1', { exclude: ['health/live', 'health/ready'] });
  app.enableCors({ origin: process.env.PUBLIC_ORIGIN || 'http://localhost:8080', credentials: true, exposedHeaders: ['X-Request-Id'] });
  await app.listen(Number(process.env.PORT || 3001));
}
void bootstrap();
