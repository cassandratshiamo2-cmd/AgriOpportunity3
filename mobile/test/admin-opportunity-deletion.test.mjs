import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../src/app/admin-opportunities.tsx', import.meta.url), 'utf8');
const apiSource = readFileSync(new URL('../src/services/api.ts', import.meta.url), 'utf8');

test('authenticated API requests append /api to the configured API base URL', () => {
  assert.match(apiSource, /fetch\(`\$\{baseUrl\}\/api\$\{path\}`/);
});

test('delete action is rendered for draft and archived cards, but not published cards', () => {
  assert.match(
    source,
    /\{opportunity\.status === 'draft' \|\| opportunity\.status === 'closed' \? \(\s*<ActionButton\s+label="Delete"/,
  );
  assert.match(
    source,
    /\(opportunity\.status !== 'draft' && opportunity\.status !== 'closed'\)/,
  );
});

test('confirmation identifies the listing and warns that deletion cannot be undone', () => {
  assert.match(source, /visible=\{deleteCandidate !== null\}/);
  assert.match(source, /Permanently delete &quot;\{deleteCandidate\?\.title\}&quot;\./);
  assert.match(source, /This cannot be undone/);
  assert.match(source, /Delete opportunity\?/);
});

test('cancel closes the confirmation without making a delete request', () => {
  const cancelHandler = source.match(/function cancelDelete\(\) \{([\s\S]*?)\n  \}/)?.[1];
  assert.ok(cancelHandler);
  assert.match(source, /accessibilityLabel="Cancel deletion"[\s\S]*?onPress=\{cancelDelete\}/);
  assert.doesNotMatch(cancelHandler, /authenticatedApiRequest|deleteEligibleOpportunity/);
});

test('successful deletion refreshes the list and failures remain visible in the dialog', () => {
  const deleteHandler = source.match(/async function deleteEligibleOpportunity\(\) \{([\s\S]*?)\n  \}/)?.[1];
  assert.ok(deleteHandler);
  assert.match(deleteHandler, /method: 'DELETE'/);
  assert.match(deleteHandler, /setReloadKey\(\(value\) => value \+ 1\)/);
  assert.match(deleteHandler, /catch \(error\)[\s\S]*?setDeleteError/);
  assert.match(source, /draft: items\.filter\(\(item\) => item\.status === 'draft'\)\.length/);
  assert.match(source, /closed: items\.filter\(\(item\) => item\.status === 'closed'\)\.length/);
  assert.match(source, /accessibilityLiveRegion="assertive" style=\{styles\.error\}>\s*\{deleteError\}/);
});
