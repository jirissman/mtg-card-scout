import { onTestFinished } from 'vitest';
import { createServer } from 'vite';

export async function startApp() {
  const server = await createServer({
    logLevel: 'silent',
    server: { host: 'localhost', port: 0, hmr: false, ws: false }
  });
  onTestFinished(() => server.close());
  await server.listen();
  const origin = server.resolvedUrls?.local[0];
  if (!origin) throw new Error('Vite dev server did not report a local URL');
  return (path: string, headers?: HeadersInit) => fetch(new URL(path, origin), { redirect: 'manual', headers });
}
