import assert from 'node:assert/strict';
import test from 'node:test';
import { startApp } from './http.js';

test('anonymous requests are denied Watchlist HTML, page data and private API paths', async (t) => {
  const request = await startApp(t);

  const page = await request('/');
  assert.equal(page.status, 303);
  assert.equal(page.headers.get('location'), '/login');
  assert.equal(page.headers.get('cache-control'), 'no-store');

  for (const path of ['/__data.json', '/api/evaluations']) {
    const response = await request(path);
    assert.equal(response.status, 401, path);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
});
