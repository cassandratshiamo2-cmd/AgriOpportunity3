import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(
  new URL('../src/services/api-origin.ts', import.meta.url),
  'utf8',
);
const javascript = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ES2022 },
}).outputText;
const { classifyApiHost, resolveApiBaseUrl } = await import(
  `data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`
);

test('Render API is the default for web and native builds', () => {
  assert.equal(
    resolveApiBaseUrl(undefined, 'web', 'localhost'),
    'https://agriopportunity3.onrender.com',
  );
  assert.equal(
    resolveApiBaseUrl(undefined, 'web', '127.0.0.1'),
    'https://agriopportunity3.onrender.com',
  );
  assert.equal(
    resolveApiBaseUrl(undefined, 'native'),
    'https://agriopportunity3.onrender.com',
  );
});

test('configured local development API follows the local browser hostname', () => {
  assert.equal(
    resolveApiBaseUrl('http://localhost:3000/', 'web', '127.0.0.1'),
    'http://127.0.0.1:3000',
  );
});

test('configured remote and native development API hosts remain unchanged', () => {
  assert.equal(
    resolveApiBaseUrl('https://api.example.invalid', 'web', '127.0.0.1'),
    'https://api.example.invalid',
  );
  assert.equal(
    resolveApiBaseUrl('http://10.0.2.2:3000', 'native'),
    'http://10.0.2.2:3000',
  );
});

test('API host diagnostics classify local, private, deployment, and unknown hosts', () => {
  for (const localUrl of [
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://10.0.2.2:3000',
    'http://172.20.1.10:3000',
    'http://192.168.1.25:3000',
    'http://[::1]:3000',
  ]) {
    assert.equal(classifyApiHost(localUrl), 'local/private');
  }
  assert.equal(
    classifyApiHost('https://agriopportunity3.onrender.com'),
    'deployment',
  );
  assert.equal(classifyApiHost('https://api.example.invalid'), 'other/unknown');
  assert.equal(classifyApiHost('not a URL'), 'other/unknown');
});
