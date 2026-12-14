import { ValidationPipe } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';

export function configureApp(app: INestApplication) {
  app.setGlobalPrefix('api/v1');

  const configuredOrigins = (
    process.env.FRONTEND_ORIGIN ?? 'http://localhost:5173,http://localhost:8081'
  )
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  const publicAppUrl = process.env.PUBLIC_APP_URL?.trim().replace(/\/+$/, '');

  const allowedOrigins = new Set<string>([
    ...configuredOrigins,
    ...(publicAppUrl ? [publicAppUrl] : []),
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:8081',
  ]);

  const allowedPatterns = [
    /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/i,
    /^https:\/\/[a-z0-9-]+\.vercel\.app$/i,
    /^https:\/\/[a-z0-9-]+\.onrender\.com$/i,
    /^https:\/\/[a-z0-9-]+\.netlify\.app$/i,
    /^https:\/\/[a-z0-9.-]+\.devtunnels\.ms$/i,
    /^https:\/\/[a-z0-9.-]+\.lhr\.life$/i,
  ];

  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      if (!origin) {
        callback(null, true);
        return;
      }
      const clean = origin.replace(/\/+$/, '');
      if (allowedOrigins.has(clean) || allowedPatterns.some((re) => re.test(clean))) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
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
