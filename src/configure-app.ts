import { ValidationPipe } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';

export function configureApp(app: INestApplication) {
  app.setGlobalPrefix('api/v1');

  const isProduction = process.env.NODE_ENV === 'production';

  const configuredOrigins = (
    process.env.FRONTEND_ORIGIN ??
    (isProduction ? '' : 'http://localhost:5173,http://localhost:8081')
  )
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  const publicAppUrl = process.env.PUBLIC_APP_URL?.trim().replace(/\/+$/, '');

  const allowedOrigins = Array.from(
    new Set<string>([
      ...configuredOrigins,
      ...(publicAppUrl ? [publicAppUrl] : []),
      ...(!isProduction
        ? [
            'http://localhost:5173',
            'http://127.0.0.1:5173',
            'http://localhost:8081',
          ]
        : []),
    ]),
  );

  app.enableCors({
    origin: allowedOrigins.length === 1 ? allowedOrigins[0] : allowedOrigins,
    credentials: true,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
}
