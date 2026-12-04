import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const publicFile = (name) => readFileSync(new URL(`../public/${name}`, import.meta.url));

test('install manifest references real PNG icons at the declared sizes', () => {
  const manifest = JSON.parse(publicFile('manifest.webmanifest'));
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.scope, '/');
  assert.ok(manifest.start_url.startsWith(manifest.scope));
  assert.ok(manifest.icons.some((icon) => icon.sizes === '192x192' && icon.purpose === 'any'));
  assert.ok(manifest.icons.some((icon) => icon.sizes === '512x512' && icon.purpose === 'any'));
  assert.ok(manifest.icons.some((icon) => icon.purpose === 'maskable'));
  for (const icon of manifest.icons) {
    const png = publicFile(icon.src.slice(1));
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, icon.sizes);
  }
  const apple = publicFile('icons/apple-touch-icon.png');
  assert.equal(apple.readUInt32BE(16), 180);
});

function worker(fetch = async () => new Response('online')) {
  const handlers = {};
  const added = [];
  const removed = [];
  const matched = [];
  const fallback = new Response('offline');
  runInNewContext(publicFile('sw.js').toString(), {
    URL, Response, fetch,
    Request: class extends Request {
      constructor(url, options) { super(new URL(url, 'https://dietnow.test'), options); }
    },
    self: {
      location: { origin: 'https://dietnow.test' },
      addEventListener: (name, handler) => { handlers[name] = handler; },
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
    },
    caches: {
      open: async () => ({
        add: async (request) => { added.push(request.url); },
        match: async (url) => { matched.push(url); return fallback; },
      }),
      keys: async () => ['other-app-cache', 'dietnow-offline-v0', 'dietnow-offline-v1'],
      delete: async (name) => { removed.push(name); },
    },
  });
  return { handlers, added, removed, matched, fallback };
}

test('installation caches only the public offline page', async () => {
  const { handlers, added } = worker();
  let completed;
  handlers.install({ waitUntil: (promise) => { completed = promise; } });
  await completed;
  assert.deepEqual(added, ['https://dietnow.test/offline.html']);
});

test('private API requests, mutations, assets and other origins bypass the worker', () => {
  const { handlers } = worker();
  for (const [path, mode, method] of [
    ['/api/auth/me', 'cors', 'GET'], ['/api/meals', 'navigate', 'GET'],
    ['/api', 'navigate', 'GET'], ['/tracker', 'navigate', 'POST'],
    ['/assets/app.js', 'cors', 'GET'], ['https://other.test/', 'navigate', 'GET'],
  ]) {
    handlers.fetch({
      request: { url: new URL(path, 'https://dietnow.test').href, mode, method },
      respondWith: () => assert.fail(`Worker intercepted ${path}`),
    });
  }
});

test('online navigation uses the network without consulting cached account pages', async () => {
  const { handlers, matched } = worker();
  let response;
  handlers.fetch({
    request: { url: 'https://dietnow.test/tracker', mode: 'navigate', method: 'GET' },
    respondWith: (promise) => { response = promise; },
  });
  assert.equal(await (await response).text(), 'online');
  assert.deepEqual(matched, []);
});

test('failed navigation returns only the generic offline page', async () => {
  const { handlers, matched, fallback } = worker(async () => { throw new TypeError('offline'); });
  let response;
  handlers.fetch({
    request: { url: 'https://dietnow.test/tracker', mode: 'navigate', method: 'GET' },
    respondWith: (promise) => { response = promise; },
  });
  assert.equal(await response, fallback);
  assert.deepEqual(matched, ['/offline.html']);
});

test('activation removes only obsolete DietNow offline caches', async () => {
  const { handlers, removed } = worker();
  let completed;
  handlers.activate({ waitUntil: (promise) => { completed = promise; } });
  await completed;
  assert.deepEqual(removed, ['dietnow-offline-v0']);
});
