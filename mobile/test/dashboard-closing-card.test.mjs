import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/app/(tabs)/home.tsx', import.meta.url), 'utf8');
const sourceFile = ts.createSourceFile(
  'home.tsx',
  source,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
);

const deadlineSubtitleFunction = sourceFile.statements.find(
  (statement) =>
    ts.isFunctionDeclaration(statement) &&
    statement.name?.text === 'getSavedDeadlineSubtitle',
);
assert.ok(deadlineSubtitleFunction, 'saved deadline subtitle helper exists');
const deadlineSubtitleJavascript = ts.transpileModule(
  `${deadlineSubtitleFunction.getFullText(sourceFile)}\nexport { getSavedDeadlineSubtitle };`,
  { compilerOptions: { module: ts.ModuleKind.ES2022 } },
).outputText;
const { getSavedDeadlineSubtitle } = await import(
  `data:text/javascript;base64,${Buffer.from(deadlineSubtitleJavascript).toString('base64')}`
);

function findClosingMainChildren(node) {
  if (
    ts.isJsxElement(node) &&
    node.openingElement.tagName.getText(sourceFile) === 'View'
  ) {
    const styleAttribute = node.openingElement.attributes.properties.find(
      (attribute) =>
        ts.isJsxAttribute(attribute) &&
        attribute.name.getText(sourceFile) === 'style',
    );
    if (
      styleAttribute &&
      ts.isJsxExpression(styleAttribute.initializer) &&
      styleAttribute.initializer.expression?.getText(sourceFile) === 'styles.closingMain'
    ) {
      return node.children.filter(
        (child) => ts.isJsxElement(child) || ts.isJsxSelfClosingElement(child),
      );
    }
  }

  for (const child of node.getChildren(sourceFile)) {
    const result = findClosingMainChildren(child);
    if (result) return result;
  }
  return undefined;
}

test('dashboard details and save controls are sibling buttons', () => {
  const children = findClosingMainChildren(sourceFile);
  assert.ok(children, 'DashboardClosingCard closingMain container exists');
  assert.deepEqual(
    children.map((child) =>
      ts.isJsxElement(child)
        ? child.openingElement.tagName.getText(sourceFile)
        : child.tagName.getText(sourceFile),
    ),
    ['Pressable', 'SaveButton'],
  );
});

test('dashboard distinguishes empty saved opportunities from no upcoming deadlines', () => {
  assert.equal(
    getSavedDeadlineSubtitle(null, 0, 0),
    'Save opportunities to keep track of their closing dates.',
  );
  assert.equal(
    getSavedDeadlineSubtitle(null, 2, 0),
    'No saved opportunities are closing in the next seven days.',
  );
  assert.equal(
    getSavedDeadlineSubtitle(null, 2, 1),
    'Saved opportunities need your attention.',
  );
});

test('dashboard keeps the API error message for failed saved-opportunity requests', () => {
  assert.equal(
    getSavedDeadlineSubtitle('Unable to load saved opportunities.', 0, 0),
    'Unable to load saved opportunities.',
  );
});
