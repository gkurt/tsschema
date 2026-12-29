const assert = require('node:assert/strict');
const { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');

async function createProvider(t, compilerOptions) {
  const root = mkdtempSync(join(__dirname, '../dist/workspace-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'src/types'), { recursive: true });
  writeFileSync(join(root, 'package.json'), '{"type":"module"}');
  const config = join(root, 'tsconfig.json');
  if (compilerOptions) writeFileSync(config, JSON.stringify({ compilerOptions }));

  // Load the built extension against a minimal VS Code workspace.
  const stub = join(root, 'node_modules/vscode');
  mkdirSync(stub, { recursive: true });
  writeFileSync(join(stub, 'index.js'), 'module.exports = {};');
  const vscode = require(stub);
  let provider;
  vscode.EventEmitter = class {};
  vscode.window = {
    activeTextEditor: { document: { uri: { fsPath: join(root, 'src/data.json') } } },
    showErrorMessage: assert.fail,
  };
  vscode.workspace = {
    asRelativePath: file => file,
    getWorkspaceFolder: () => ({ uri: { fsPath: root } }),
    findFiles: () => compilerOptions ? [{ fsPath: config }] : [],
    registerTextDocumentContentProvider: (_, value) => { provider = value; },
    onDidSaveTextDocument: () => {},
  };
  const bundle = join(root, 'extension.cjs');
  copyFileSync(join(__dirname, '../dist/extension.js'), bundle);
  await require(bundle).activate({ subscriptions: [] });
  return { root, provider };
}

test('resolves a workspace .js schema URI without baseUrl in a NodeNext project', async t => {
  const { root, provider } = await createProvider(t, { module: 'NodeNext' });
  writeFileSync(join(root, 'src/types/config.ts'), 'export interface MyType { enabled: boolean }');
  const schema = await provider.provideTextDocumentContent({
    authority: 'src', path: '/types/config.js', query: 'required', fragment: 'MyType',
  });
  assert.equal(JSON.parse(schema).properties.enabled.type, 'boolean');
  assert.deepEqual(JSON.parse(schema).required, ['enabled']);
});

test('resolves a JSON-relative .mjs schema URI without tsconfig', async t => {
  const { root, provider } = await createProvider(t);
  writeFileSync(join(root, 'src/types/config.mts'), 'export interface MyType { count: number }');
  const schema = await provider.provideTextDocumentContent({
    authority: '.', path: '/types/config.mjs', query: '', fragment: 'MyType',
  });
  assert.equal(JSON.parse(schema).properties.count.type, 'number');
});

test('preserves configured paths when a workspace file has the same name', async t => {
  const { root, provider } = await createProvider(t, {
    module: 'NodeNext', paths: { 'src/*': ['./mapped/*'] },
  });
  mkdirSync(join(root, 'mapped/types'), { recursive: true });
  writeFileSync(join(root, 'mapped/types/config.ts'), 'export interface MyType { name: string }');
  writeFileSync(join(root, 'src/types/config.ts'), 'export interface MyType { other: boolean }');
  const schema = await provider.provideTextDocumentContent({
    authority: 'src', path: '/types/config.js', query: '', fragment: 'MyType',
  });
  assert.equal(JSON.parse(schema).properties.name.type, 'string');
});
