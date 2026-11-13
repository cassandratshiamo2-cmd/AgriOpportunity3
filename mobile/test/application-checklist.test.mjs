import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(
  new URL('../src/services/application-checklist.ts', import.meta.url),
  'utf8',
);
const javascript = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ES2022 },
}).outputText;
const {
  appendChecklistItem,
  getChecklistProgress,
  removeChecklistItem,
  toggleChecklistItem,
} = await import(`data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`);

test('adding a task trims its title and starts it incomplete', () => {
  const items = [];
  const added = appendChecklistItem(items, '  Update my CV  ', 'task-1');

  assert.deepEqual(added, [{
    id: 'task-1',
    taskTitle: 'Update my CV',
    isCompleted: false,
  }]);
  assert.deepEqual(getChecklistProgress(added), { completed: 0, total: 1 });
  assert.deepEqual(items, []);
});

test('completion and removal keep checklist progress in sync', () => {
  const items = appendChecklistItem([], 'Request a transcript', 'task-1');
  const completed = toggleChecklistItem(items, 'task-1');

  assert.deepEqual(getChecklistProgress(completed), { completed: 1, total: 1 });
  assert.deepEqual(getChecklistProgress(removeChecklistItem(completed, 'task-1')), {
    completed: 0,
    total: 0,
  });
  assert.deepEqual(getChecklistProgress(items), { completed: 0, total: 1 });
});

test('blank task titles do not create checklist items', () => {
  const items = [];
  assert.equal(appendChecklistItem(items, '   ', 'task-1'), items);
});
