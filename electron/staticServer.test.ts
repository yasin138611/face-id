import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { getMimeType, resolveSafeFilePath, startStaticServer } = require('./staticServer.cjs') as {
  getMimeType: (filePath: string) => string;
  resolveSafeFilePath: (rootDir: string, requestPathname: string) => string | null;
  startStaticServer: (
    rootDir: string,
    options?: { preferredPorts?: number[] },
  ) => Promise<{
    server: import('node:http').Server;
    port: number;
    origin: string;
    url: string;
    close: () => Promise<void>;
  }>;
};

test('getMimeType returns exact MIME types for web and model assets', () => {
  assert.equal(getMimeType('index.html'), 'text/html; charset=utf-8');
  assert.equal(getMimeType('face_recognition_model.bin'), 'application/octet-stream');
  assert.equal(getMimeType('manifest.json'), 'application/json; charset=utf-8');
  assert.equal(getMimeType('bundle.js'), 'text/javascript; charset=utf-8');
});

test('resolveSafeFilePath blocks directory traversal attempts', () => {
  const root = path.resolve('/tmp/fake-dist');
  assert.equal(resolveSafeFilePath(root, '/'), path.join(root, 'index.html'));
  assert.equal(
    resolveSafeFilePath(root, '/models/tiny.bin'),
    path.join(root, 'models', 'tiny.bin'),
  );
  assert.equal(resolveSafeFilePath(root, '/../etc/passwd'), null);
  assert.equal(resolveSafeFilePath(root, '/%2e%2e/secret.txt'), null);
});

test('startStaticServer serves files, falls back for SPA routes, returns 404 for missing assets, and handles port fallback', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chehrehnegar-electron-'));
  const modelsDir = path.join(tmpDir, 'models');
  fs.mkdirSync(modelsDir);
  fs.writeFileSync(path.join(tmpDir, 'index.html'), '<!doctype html><title>ok</title>');
  fs.writeFileSync(path.join(modelsDir, 'test.bin'), Buffer.from([1, 2, 3, 4]));

  const primary = await startStaticServer(tmpDir, { preferredPorts: [48751, 48752] });
  const secondary = await startStaticServer(tmpDir, { preferredPorts: [48751, 48752] });

  try {
    assert.equal(primary.port, 48751);
    assert.equal(secondary.port, 48752);

    const htmlRes = await fetch(primary.url);
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.headers.get('content-type') || '', /text\/html/);
    assert.match(await htmlRes.text(), /<title>ok<\/title>/);

    const binRes = await fetch(`${primary.origin}/models/test.bin`);
    assert.equal(binRes.status, 200);
    assert.equal(binRes.headers.get('content-type'), 'application/octet-stream');
    assert.equal((await binRes.arrayBuffer()).byteLength, 4);

    const spaRes = await fetch(`${primary.origin}/attendance`);
    assert.equal(spaRes.status, 200);
    assert.match(await spaRes.text(), /<title>ok<\/title>/);

    const missingRes = await fetch(`${primary.origin}/models/missing.bin`);
    assert.equal(missingRes.status, 404);

    const rawStatus = await new Promise<number>((resolve, reject) => {
      const http = require('node:http') as typeof import('node:http');
      const req = http.get(
        { host: '127.0.0.1', port: primary.port, path: '/%2e%2e/secret.txt' },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on('error', reject);
    });
    assert.equal(rawStatus, 403);
  } finally {
    await primary.close();
    await secondary.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
