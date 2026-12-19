import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createHandler } from '../../server/app.mjs';
import { openStore } from '../../server/store.mjs';

const origin = 'https://deppies.github.io';
const server = 'https://hustly-judge-api.onrender.com';

test('Pages uses an isolated session and preflight, while the server keeps its own cookie session', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'hustly-pages-test-'));
  const store = openStore(directory);
  try {
    const handle = createHandler(store, { clientOrigin: origin });
    function request(path, { source = origin, method = 'GET', token, cookie, body } = {}) {
      const headers = new Headers();
      if (source) headers.set('Origin', source);
      if (token) headers.set('Authorization', `Bearer ${token}`);
      if (cookie) headers.set('Cookie', cookie);
      if (body) headers.set('Content-Type', 'application/json');
      return handle(new Request(`${server}${path}`, { headers, method, ...(body && { body: JSON.stringify(body) }) }));
    }

    const preflight = await request('/api/actor', { method: 'OPTIONS' });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), origin);
    assert.match(preflight.headers.get('Access-Control-Allow-Headers'), /Authorization/);

    const native = await request('/api/session', { source: null });
    const cookie = native.headers.get('Set-Cookie').split(';')[0];
    assert.match(cookie, /^hustly_judge=[0-9a-f]{64}$/);
    const client = await request('/api/session', { cookie });
    assert.equal(client.status, 200);
    assert.equal(client.headers.get('Set-Cookie'), null);
    const token = client.headers.get('X-Judge-Session');
    assert.match(token, /^[0-9a-f]{64}$/);
    assert.notEqual(cookie.split('=')[1], token);

    const actor = { role: 'organizer' };
    assert.equal((await request('/api/actor', { method: 'POST', body: actor, token })).status, 200);
    assert.equal((await request('/api/actor', { method: 'POST', body: actor, cookie })).status, 409);
    const rejected = await request('/api/actor', { source: 'https://unrelated.example', method: 'POST', body: actor, token });
    assert.equal(rejected.status, 403);
    assert.equal(rejected.headers.get('Access-Control-Allow-Origin'), null);
    assert.equal(rejected.headers.get('Vary'), 'Origin');
    const restored = await request('/api/session', { token });
    assert.equal((await restored.json()).data.actor.role, 'organizer');
    const nativeRestored = await request('/api/session', { source: null, cookie });
    assert.equal((await nativeRestored.json()).data.actor.role, 'team');

    const fixture = await request('/api/fixtures/booklet');
    assert.equal(fixture.status, 200);
    assert.match(fixture.headers.get('Content-Disposition'), /attachment/);
    assert.match(fixture.headers.get('Access-Control-Expose-Headers'), /Content-Disposition/i);
  } finally {
    store.close();
    await rm(directory, { recursive: true, force: true });
  }
});
