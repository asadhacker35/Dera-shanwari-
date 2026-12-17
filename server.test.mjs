import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { createApp, hasFileExtension, isBlockedPath } from './server.js';

test('isBlockedPath blocks dotfiles, config/rules, server source, and traversal', () => {
  assert.equal(isBlockedPath('/.env'), true);
  assert.equal(isBlockedPath('/.env.example'), true);
  assert.equal(isBlockedPath('/package.json'), true);
  assert.equal(isBlockedPath('/server.js'), true);
  assert.equal(isBlockedPath('/firestore.rules'), true);
  assert.equal(isBlockedPath('/firestore.indexes.json'), true);
  assert.equal(isBlockedPath('/firebase-applet-config.json'), true);
  assert.equal(isBlockedPath('/CNAME'), true);
  assert.equal(isBlockedPath('/../etc/passwd'), true);

  assert.equal(isBlockedPath('/'), false);
  assert.equal(isBlockedPath('/index.html'), false);
  assert.equal(isBlockedPath('/js/customer.js'), false);
  assert.equal(isBlockedPath('/css/styles.css'), false);
  assert.equal(isBlockedPath('/track'), false);
});

test('hasFileExtension distinguishes static assets from SPA routes', () => {
  assert.equal(hasFileExtension('/js/customer.js'), true);
  assert.equal(hasFileExtension('/missing.png'), true);
  assert.equal(hasFileExtension('/track'), false);
  assert.equal(hasFileExtension('/menu'), false);
  assert.equal(hasFileExtension('/'), false);
});

test('customer bundle normalizes Firestore timestamps before localeCompare and matches sw.js revision', () => {
  const bundle = fs.readFileSync(new URL('./js/customer.js', import.meta.url), 'utf8');
  const sw = fs.readFileSync(new URL('./sw.js', import.meta.url), 'utf8');

  assert.equal(
    bundle.includes('e.docs.map(e=>({id:e.id,...e.data()})).sort((e,t)=>(t.createdAt||``).localeCompare(e.createdAt||``))'),
    false,
    'reviews snapshot listener must normalize createdAt before localeCompare',
  );
  assert.equal(
    bundle.includes('e.docs.map(e=>({id:e.id,...e.data()})).sort((e,t)=>(t.assignedAt||t.updatedAt||``).localeCompare(e.assignedAt||e.updatedAt||``))'),
    false,
    'riderAssignments snapshot listener must normalize assignedAt/updatedAt before localeCompare',
  );
  assert.equal(bundle.includes('function _toIso(e){return Tn(e)}'), true);

  const actualMd5 = crypto.createHash('md5').update(bundle).digest('hex');
  const swMatch = sw.match(/"url":\s*"js\/customer\.js",\s*"revision":\s*"([a-f0-9]+)"/);
  assert.ok(swMatch, 'sw.js should list a precache revision for js/customer.js');
  assert.equal(swMatch[1], actualMd5);
});

test('Express server serves customer storefront, static assets, SPA routes, and blocks private files', async () => {
  const app = createApp();
  const server = http.createServer(app);

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.deepEqual(await healthRes.json(), { ok: true, app: 'customer' });

    const rootRes = await fetch(`${baseUrl}/`);
    assert.equal(rootRes.status, 200);
    const rootHtml = await rootRes.text();
    assert.match(rootHtml, /Dera Shanwari — Order Online/);

    const cssRes = await fetch(`${baseUrl}/css/styles.css`);
    assert.equal(cssRes.status, 200);
    assert.match(cssRes.headers.get('content-type') || '', /text\/css/);

    const spaRes = await fetch(`${baseUrl}/track`);
    assert.equal(spaRes.status, 200);
    const spaHtml = await spaRes.text();
    assert.match(spaHtml, /id="root"/);

    for (const blocked of ['/package.json', '/.env.example', '/firestore.rules', '/CNAME']) {
      const res = await fetch(`${baseUrl}${blocked}`);
      assert.equal(res.status, 404);
    }

    const missingAsset = await fetch(`${baseUrl}/does-not-exist.png`);
    assert.equal(missingAsset.status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
