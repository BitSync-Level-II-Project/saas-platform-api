import 'reflect-metadata';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp } from './configure-app.js';

type HttpHandler = (req: IncomingMessage, res: ServerResponse) => void;

let cachedHandler: Promise<HttpHandler> | null = null;

async function createHandler(): Promise<HttpHandler> {
  // Vercel forces NODE_ENV=production; allow explicit opt-in demo endpoints.
  if (process.env.ENABLE_DEMO_MODE === 'true') {
    process.env.NODE_ENV = 'development';
  }
  const app = await NestFactory.create(AppModule);
  configureApp(app);
  await app.init();
  return app.getHttpAdapter().getInstance() as HttpHandler;
}

function restoreRewrittenUrl(req: IncomingMessage): void {
  const vercelReq = req as IncomingMessage & { query?: Record<string, unknown> };
  if (vercelReq.query && typeof vercelReq.query === 'object') {
    delete vercelReq.query.__path;
  }
  try {
    delete vercelReq.query;
  } catch {
    // Keep going if runtime marks query non-configurable.
  }

  const parsed = new URL(req.url ?? '/', 'http://localhost');
  const rewrittenPath = parsed.searchParams.get('__path');
  if (rewrittenPath === null) return;

  parsed.searchParams.delete('__path');
  const qs = parsed.searchParams.toString();
  const normalized = rewrittenPath.startsWith('/')
    ? rewrittenPath
    : `/${rewrittenPath}`;
  req.url = qs ? `${normalized}?${qs}` : normalized;
}

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
) {
  restoreRewrittenUrl(req);
  cachedHandler ??= createHandler().catch((err: unknown) => {
    cachedHandler = null;
    throw err;
  });
  const appHandler = await cachedHandler;
  return appHandler(req, res);
}
