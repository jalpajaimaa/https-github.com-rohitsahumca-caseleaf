import express from 'express';
import path from 'path';
import fs from 'fs';
import { createServer as createViteServer } from 'vite';
import { getRuntimeEnv } from './server/env.ts';
import { createApiRouter } from './server/routes.ts';

async function startServer() {
  const app = express();
  const env = getRuntimeEnv();

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4mb' }));

  // Defensive headers (no X-Frame-Options so AI Studio preview iframe works seamlessly)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use('/api', createApiRouter());

  // Error handler for multer / JSON parse errors
  app.use((err: Error & { status?: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(err.status || 400).json({ error: err.message || 'Request could not be processed.' });
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(env.port, '0.0.0.0', () => {
    console.log(`Caseleaf AI running on http://localhost:${env.port} (${env.mode})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Caseleaf AI server:', err);
  process.exit(1);
});
