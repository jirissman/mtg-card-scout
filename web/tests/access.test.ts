import { expect, test } from 'vitest';
import { startApp } from './http.ts';

test('anonymous requests are denied Watchlist HTML, page data and private API paths', async () => {
  const request = await startApp();

  const page = await request('/');
  expect(page.status).toBe(303);
  expect(page.headers.get('location')).toBe('/login');
  expect(page.headers.get('cache-control')).toBe('no-store');

  for (const path of ['/__data.json', '/api/evaluations']) {
    const response = await request(path);
    expect(response.status, path).toBe(401);
    expect(response.headers.get('cache-control')).toBe('no-store');
  }
});
