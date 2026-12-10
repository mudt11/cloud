import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { json } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module';
import { defaultUserBodyLimit, personalizationBodyLimit, RequestIdMiddleware, sendPayloadTooLarge, userBodyLimit } from './request-id.middleware';
import { ExceptionEnvelopeFilter } from './exception.filter';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  const trustedProxyCidrs = (process.env.TRUSTED_PROXY_CIDRS || '')
    .split(',').map((value) => value.trim()).filter(Boolean);
  if (trustedProxyCidrs.length) {
    app.getHttpAdapter().getInstance().set('trust proxy', trustedProxyCidrs);
  }
  app.use((req: Request, res: Response, next: NextFunction) => new RequestIdMiddleware().use(req, res, next));
  const standardJson = json({ limit: defaultUserBodyLimit });
  const personalizationJson = json({ limit: personalizationBodyLimit });
  app.use((req: Request, res: Response, next: NextFunction) => {
    const parse = userBodyLimit(req) === personalizationBodyLimit ? personalizationJson : standardJson;
    parse(req, res, (error?: { type?: string }) => {
      if (error?.type === 'entity.too.large') sendPayloadTooLarge(req, res);
      else next(error);
    });
  });
  app.useGlobalFilters(new ExceptionEnvelopeFilter());
  app.setGlobalPrefix('api/v1', { exclude: ['health/live', 'health/ready'] });
  app.enableCors({ origin: process.env.PUBLIC_ORIGIN || 'http://localhost:8080', credentials: true, exposedHeaders: ['X-Request-Id'] });
  await app.listen(Number(process.env.PORT || 3001));
}
void bootstrap();
