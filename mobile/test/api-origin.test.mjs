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
const { resolveApiBaseUrl } = await import(
  `data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`
);

test('web API host follows the local browser hostname for loopback origins', () => {
  assert.equal(
    resolveApiBaseUrl(undefined, 'web', 'localhost'),
    'http://localhost:3000',
  );
  assert.equal(
    resolveApiBaseUrl(undefined, 'web', '127.0.0.1'),
    'http://127.0.0.1:3000',
  );
  assert.equal(
    resolveApiBaseUrl('http://localhost:3000/', 'web', '127.0.0.1'),
    'http://127.0.0.1:3000',
  );
});

test('configured remote API hosts and native defaults remain unchanged', () => {
  assert.equal(
    resolveApiBaseUrl('https://api.example.invalid', 'web', '127.0.0.1'),
    'https://api.example.invalid',
  );
  assert.equal(
    resolveApiBaseUrl(undefined, 'native'),
    'http://10.0.2.2:3000',
  );
});
