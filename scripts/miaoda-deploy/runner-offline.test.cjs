'use strict';
// Tests use temporary filesystem remotes and fake CLI responses. No cloud service is called.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { randomUUID } = require('node:crypto');
const R = require('./deploy-selection.cjs');
const OLD = 'export const oldValue = 1;\n';
const NEW = 'export const oldValue = 2;\n';
const ADDED = 'export const recommendation = true;\n';
const SOURCE = 'client/src/pages/selection-workbench/interface.ts';
const WIZARD = 'client/src/pages/selection-workbench/wizard-state.ts';
const ADDED_PATH = 'client/src/pages/selection-workbench/recommendation-bridge.ts';
const releaseId = '7712345678901234567';
const deployedSha = 'a'.repeat(40);
function git(cwd, args) { return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
function write(root, name, value) { const file = path.join(root, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, value); }
function temp(t) { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recommendation-runner-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; }

function fixture(t, variant = 'base', schema = 4) {
  const root = temp(t), source = path.join(root, 'source'), remote = path.join(root, 'remote.git'), dir = path.join(root, 'bundle');
  fs.mkdirSync(source); fs.mkdirSync(dir);
  write(source, SOURCE, 'export const publishedValue = 0;\n'); write(source, '.env', 'FIXTURE_SECRET=never-export-this-value\n');
  write(source, WIZARD, 'export const wizardStep = 2;\n');
  write(source, 'package.json', JSON.stringify({ scripts: { 'type:check': 'true', 'build:prod': 'true' } }));
  write(source, 'package-lock.json', '{}\n');
  if (variant === 'rename-hidden') write(source, 'server/unrelated.ts', ADDED);
  for (let i = 0; i < 16; i++) write(source, `tests/collector/f${i}.test.mjs`, '// fixture\n');
  write(source, 'tests/selection-rules/fixture.test.ts', '// fixture\n');
  git(source, ['init', '-b', R.BRANCH]); git(source, ['config', 'user.name', 'Fixture']); git(source, ['config', 'user.email', 'fixture@example.invalid']);
  git(source, ['add', '.']); git(source, ['commit', '-m', 'published base']);
  const publishedBase = git(source, ['rev-parse', 'HEAD']); git(source, ['branch', 'main']);
  write(source, SOURCE, OLD); write(source, WIZARD, 'export const wizardStep = 3;\n');
  write(source, 'package.json', JSON.stringify({ scripts: { 'type:check': 'true', 'build:prod': 'true' }, editorChanged: true }));
  write(source, 'package-lock.json', '{"lockfileVersion":3}\n');
  git(source, ['add', '.']); git(source, ['commit', '-m', 'reviewed editor baseline']);
  const base = git(source, ['rev-parse', 'HEAD']);
  write(source, SOURCE, NEW); write(source, ADDED_PATH, ADDED); git(source, ['add', '.']);
  const patch = execFileSync('git', ['diff', '--cached', '--full-index', '--src-prefix=a/application/', '--dst-prefix=b/application/', base], { cwd: source });
  git(source, ['reset', '--hard', base]);
  const policy = R.schemaPolicy(schema);
  const manifest = { schema, appId: R.APP_ID, ...policy, githubHeadSha: 'c'.repeat(40), minimumTests: 143, patchFile: 'recommendation.patch', patchSha256: R.hash(patch), files: [
    { path: `application/${SOURCE}`, platform_path: SOURCE, status: 'modified', base_blob: policy.reviewedEditorChanges.find(c => c.platform_path === SOURCE)?.source_blob ?? R.gitBlob(Buffer.from(OLD)), head_blob: R.gitBlob(Buffer.from(NEW)) },
    { path: `application/${ADDED_PATH}`, platform_path: ADDED_PATH, status: 'added', base_blob: null, head_blob: R.gitBlob(Buffer.from(ADDED)) },
  ] };
  write(dir, manifest.patchFile, patch); write(dir, 'manifest.json', JSON.stringify(manifest));
  const loaded = R.loadBundle(dir, R.hash(fs.readFileSync(path.join(dir, 'manifest.json'))));
  // Dependency injection uses a real temporary baseline; the normal loader still pins the production SHA.
  const runtimeFiles = loaded.files.map(f => f.platform_path === SOURCE ? { ...f, base_blob: R.gitBlob(Buffer.from(OLD)) } : f);
  const bundle = { ...loaded, files: runtimeFiles, manifest: { ...loaded.manifest, files: runtimeFiles, baseSha: base,
    baseTree: git(source, ['rev-parse', `${base}^{tree}`]),
    publishedBaselines: (schema === 5 ? [base] : [publishedBase, base]).map(sha => ({ sha, tree: git(source, ['rev-parse', `${sha}^{tree}`]) })),
    reviewedEditorChanges: schema === 5 ? [] : [SOURCE, WIZARD, 'package.json', 'package-lock.json'].map(platform_path => ({ platform_path, published_blob: git(source, ['rev-parse', `${publishedBase}:${platform_path}`]), source_blob: git(source, ['rev-parse', `${base}:${platform_path}`]) })),
  } };
  if (schema === 5) git(source, ['branch', '-f', 'main', base]);
  if (variant === 'drift') { write(source, SOURCE, 'export const editorChange = true;\n'); write(source, '.env', 'FIXTURE_SECRET=changed-secret\n'); git(source, ['add', '.']); git(source, ['commit', '-m', 'unknown edit']); }
  if (variant === 'supplemental-drift') {
    write(source, WIZARD, 'export const wizardStep = 4;\n');
    write(source, 'package.json', JSON.stringify({ scripts: { 'type:check': 'true', 'build:prod': 'true' }, editorChanged: 'unreviewed' }));
    write(source, 'package-lock.json', '{"lockfileVersion":3,"packages":{"":{"name":"editor-changed-fixture"}}}\n');
    write(source, '.env', 'FIXTURE_SECRET=supplemental-env-secret\n');
    write(source, 'server/unrelated.txt', 'unrelated-content-must-not-be-exported\n');
    git(source, ['add', '.']); git(source, ['commit', '-m', 'editor state and dependencies']);
  }
  if (variant === 'empty') git(source, ['commit', '--allow-empty', '-m', 'unreviewed linear commit']);
  if (variant === 'merge') {
    git(source, ['checkout', '-b', 'side']); write(source, 'side-only.txt', 'unmerged'); git(source, ['add', '.']); git(source, ['commit', '-m', 'side']);
    git(source, ['checkout', R.BRANCH]); git(source, ['merge', '--no-ff', '-s', 'ours', 'side', '-m', 'same tree merge']);
  }
  if (variant === 'main-drift') {
    git(source, ['checkout', 'main']); write(source, '.env', 'FIXTURE_SECRET=main-changed-secret\n'); git(source, ['add', '.']); git(source, ['commit', '-m', 'unknown published state']); git(source, ['checkout', R.BRANCH]);
  }
  if (variant === 'main-reviewed-path-drift') {
    git(source, ['checkout', 'main']); write(source, WIZARD, 'export const wizardStep = 99;\n'); git(source, ['add', '.']); git(source, ['commit', '-m', 'unreviewed published wizard']); git(source, ['checkout', R.BRANCH]);
  }
  if (variant === 'main-source') git(source, ['branch', '-f', 'main', base]);
  if (variant === 'main-same-tree-merge') {
    git(source, ['checkout', 'main']); git(source, ['merge', '--no-ff', '-s', 'ours', base, '-m', 'published same-tree merge']); git(source, ['checkout', R.BRANCH]);
  }
  const originalHead = git(source, ['rev-parse', 'HEAD']);
  git(root, ['clone', '--bare', source, remote]);
  const calls = [];
  const d = new R.Deployment(bundle, { prepareOnly: true }, { log: () => {}, runCommand: (exe, args, opts) => {
    calls.push({ exe, args }); assert.equal(exe, 'git', 'prepare must not call cloud or install dependencies');
    assert.ok(!args.includes('--force') && !args.includes('-f') && !args.some(a => a.startsWith('+')), 'never force a Git write');
    assert.ok(!args.includes('--3way'), 'never merge unknown edits');
    return R.runProcess(exe, args, opts);
  } });
  d.initRun(); d.save({ phase: 'app_verified' });
  d.remoteEnv = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.${pathToFileURL(remote).href}.insteadOf`, GIT_CONFIG_VALUE_0: R.REMOTE_ALIAS };
  return { d, dir, root, source, remote, base, publishedBase, originalHead, calls, loaded };
}

test('frozen manifest validates app, base, safe path scope, test floor and patch hash', t => {
  const f = fixture(t);
  try {
    const file = path.join(f.dir, 'manifest.json'), original = fs.readFileSync(file);
    for (const change of [{ schema: 3 }, { schema: 5 }, { appId: 'another-app' }, { baseSha: 'b'.repeat(40) }, { baseTree: 'b'.repeat(40) }, { publishedBaselines: [{ sha: R.BASE, tree: R.BASE_TREE }] }, { reviewedEditorChanges: [] }, { minimumTests: 142 }, { patchSha256: '0'.repeat(64) }, { files: [{ platform_path: '.env' }] }]) {
      const changed = { ...JSON.parse(original), ...change }; fs.writeFileSync(file, JSON.stringify(changed));
      assert.throws(() => R.loadBundle(f.dir, R.hash(fs.readFileSync(file))));
    }
    fs.writeFileSync(file, original); assert.throws(() => R.loadBundle(f.dir), /尚未冻结|指纹/);
  } finally { f.d.close(); }
});

test('schema 5 pins the published 01d4 source with zero inherited changes without relaxing schema 4', t => {
  const f = fixture(t, 'base', 5);
  try {
    assert.equal(f.loaded.manifest.baseSha, R.CURRENT_BASE);
    assert.equal(f.loaded.manifest.baseTree, R.CURRENT_BASE_TREE);
    assert.deepEqual(f.loaded.manifest.reviewedEditorChanges, []);
    const file = path.join(f.dir, 'manifest.json'), original = fs.readFileSync(file);
    for (const change of [{ schema: 4 }, { baseSha: R.BASE }, { baseTree: R.BASE_TREE }, { publishedBaselines: R.PUBLISHED_BASELINES }, { reviewedEditorChanges: R.REVIEWED_EDITOR_CHANGES }]) {
      fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(original), ...change }));
      assert.throws(() => R.loadBundle(f.dir, R.hash(fs.readFileSync(file))));
    }
    fs.writeFileSync(file, original);
    assert.equal(R.allowedPatchPath('client/src/pages/selection-workbench/collector-presentation.ts'), true);
    assert.equal(R.allowedPatchPath('tests/collector/collection-flow.test.ts'), true);
    assert.equal(R.allowedPatchPath('tests/browser/collection-flow.mjs'), false);
    execFileSync(process.execPath, [path.join(__dirname, 'freeze-bundle.cjs'), f.dir]);
    assert.equal(require(path.join(f.dir, 'deploy-selection.cjs')).loadBundle(f.dir).manifest.schema, 5);
  } finally { f.d.close(); }
});

for (const variant of ['base', 'merge']) test(`schema 5 applies only its incremental files and never pushes main or discards configuration: ${variant}`, async t => {
  const f = fixture(t, variant, 5);
  try {
    const packageBefore = fs.readFileSync(path.join(f.source, 'package.json'));
    const lockBefore = fs.readFileSync(path.join(f.source, 'package-lock.json'));
    await f.d.prepare({ name: 'Fixture', email: 'fixture@example.invalid' });
    assert.deepEqual(fs.readFileSync(path.join(f.d.repo, 'package.json')), packageBefore);
    assert.deepEqual(fs.readFileSync(path.join(f.d.repo, 'package-lock.json')), lockBefore);
    assert.deepEqual(git(f.d.repo, ['diff', '--no-renames', '--cached', '--name-only']).split('\n').sort(), [SOURCE, ADDED_PATH].sort());
    f.d.save({ phase: 'verified' });
    await f.d.commitAndPush();
    assert.equal(f.d.state.phase, 'pushed');
    assert.equal(git(f.remote, ['rev-parse', 'refs/heads/main']), f.base);
    assert.deepEqual(f.calls.filter(c => c.args[0] === 'push').map(c => c.args), [['push', 'origin', 'HEAD:refs/heads/sprint/default']]);
    assert.equal(git(f.d.repo, ['show', '-s', '--format=%s', 'HEAD']), `${R.CURRENT_REASON} (ccccccc)`);
  } finally { f.d.close(); }
});

for (const variant of ['drift', 'main-drift']) test(`schema 5 stops unknown development or published changes before applying: ${variant}`, async t => {
  const f = fixture(t, variant, 5);
  try {
    await assert.rejects(() => f.d.prepare({ name: 'Fixture', email: 'fixture@example.invalid' }), /已停止后续自动修改/);
    assert.ok(!f.calls.some(c => ['apply', 'commit', 'push'].includes(c.args[0])));
    assert.equal(git(f.d.repo, ['status', '--porcelain']), '');
  } finally { f.d.close(); }
});

test('schema 5 verifies the pinned commit tree rather than trusting the commit name alone', async t => {
  const f = fixture(t, 'base', 5);
  try {
    f.d.bundle.manifest.baseTree = 'f'.repeat(40);
    await assert.rejects(() => f.d.prepare({ name: 'Fixture', email: 'fixture@example.invalid' }), /已审核妙搭基准/);
    assert.ok(!f.calls.some(c => ['apply', 'commit', 'push'].includes(c.args[0])));
  } finally { f.d.close(); }
});

test('schema 5 cannot inherit a historical editor path outside this patch', async t => {
  const f = fixture(t, 'base', 5);
  try {
    await f.d.prepare({ name: 'Fixture', email: 'fixture@example.invalid' });
    write(f.d.repo, 'package.json', '{"unreviewed":true}\n');
    git(f.d.repo, ['add', '--', 'package.json']); git(f.d.repo, ['commit', '-m', 'unreviewed configuration']);
    f.d.save({ phase: 'committed', expectedCommit: git(f.d.repo, ['rev-parse', 'HEAD']) });
    await assert.rejects(() => f.d.commitAndPush(), /未审核路径.*package\.json/);
    assert.ok(!f.calls.some(c => c.args[0] === 'push'));
  } finally { f.d.close(); }
});

test('schema 5 refuses a schema 4 checkpoint without changing it', async t => {
  const f = fixture(t, 'base', 5); f.d.close();
  const stateFile = path.join(f.d.runDir, 'state.json');
  fs.writeFileSync(stateFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(stateFile)), schema: 4 }));
  const before = fs.readFileSync(stateFile);
  const d = new R.Deployment(f.d.bundle, { resume: f.d.runDir }, { log: () => {}, runCommand: async () => { throw new Error('no command may run'); } });
  await assert.rejects(() => d.run(), /新部署包和新的运行目录/);
  assert.deepEqual(fs.readFileSync(stateFile), before);
});

test('packaging helper stamps the final manifest pin without running deployment', t => {
  const f = fixture(t);
  try {
    const result = execFileSync(process.execPath, [path.join(__dirname, 'freeze-bundle.cjs'), f.dir], { encoding: 'utf8' });
    const stamped = require(path.join(f.dir, 'deploy-selection.cjs'));
    assert.equal(stamped.loadBundle(f.dir).files.length, 2);
    assert.equal(JSON.parse(result).manifestSha256, stamped.MANIFEST_SHA256);
  } finally { f.d.close(); }
});

for (const variant of ['base', 'merge', 'main-source', 'main-same-tree-merge']) test(`reviewed source baseline applies patch with either approved published tree: ${variant}`, async t => {
  const f = fixture(t, variant);
  try {
    await f.d.prepare({ name: 'Fixture', email: 'fixture@example.invalid' });
    assert.equal(f.d.state.phase, 'prepared');
    assert.equal(f.d.state.platformBaseCommit, f.originalHead);
    assert.equal(f.d.state.acceptedBaseKind, variant === 'merge' ? 'same-tree-merge' : 'exact');
    assert.equal(fs.readFileSync(path.join(f.d.repo, SOURCE), 'utf8'), NEW);
    assert.equal(fs.readFileSync(path.join(f.d.repo, ADDED_PATH), 'utf8'), ADDED);
    assert.equal(git(f.d.repo, ['config', '--local', '--get', 'remote.origin.url']), R.REMOTE_ALIAS);
    assert.ok(f.calls.some(c => c.args[0] === 'apply' && c.args.includes('--check')));
    assert.ok(!f.calls.some(c => c.args[0] === 'push'));
  } finally { f.d.close(); }
});

for (const variant of ['drift', 'empty', 'main-drift']) test(`unknown version exports only selected or changed allowlisted source and never modifies the branch: ${variant}`, async t => {
  const f = fixture(t, variant);
  try {
    await assert.rejects(() => f.d.prepare({ name: 'Fixture', email: 'fixture@example.invalid' }), /已停止后续自动修改/);
    const diagnostic = JSON.parse(fs.readFileSync(f.d.state.diagnosticFile, 'utf8'));
    const allowed = [SOURCE, ADDED_PATH, ...(variant === 'main-drift' ? [WIZARD, 'package.json', 'package-lock.json'] : [])];
    assert.ok(Object.keys(diagnostic.files).every(p => allowed.includes(p)));
    assert.equal(diagnostic.files['.env'], undefined);
    assert.ok(!JSON.stringify(diagnostic).includes('never-export-this-value'));
    assert.ok(!JSON.stringify(diagnostic).includes('changed-secret'));
    assert.equal(git(f.d.repo, ['status', '--porcelain']), '');
    assert.equal(git(f.source, ['rev-parse', 'HEAD']), f.originalHead);
    assert.ok(!f.calls.some(c => ['apply', 'commit', 'push'].includes(c.args[0])));
  } finally { f.d.close(); }
});

test('published content on an allowed path must still equal one of the two exact reviewed trees', async t => {
  const f = fixture(t, 'main-reviewed-path-drift');
  try {
    await assert.rejects(() => f.d.prepare({ name: 'Fixture', email: 'fixture@example.invalid' }), /已发布内容已偏离/);
    assert.ok(!f.calls.some(c => ['apply', 'commit', 'push'].includes(c.args[0])));
  } finally { f.d.close(); }
});

for (const key of ['published_blob', 'source_blob']) test(`pinned editor ${key} is verified against the actual Git object`, async t => {
  const f = fixture(t);
  try {
    f.d.bundle.manifest.reviewedEditorChanges[0][key] = 'f'.repeat(40);
    await assert.rejects(() => f.d.prepare({ name: 'Fixture', email: 'fixture@example.invalid' }), /原始指纹不匹配/);
    assert.ok(!f.calls.some(c => ['apply', 'commit', 'push'].includes(c.args[0])));
  } finally { f.d.close(); }
});

for (const file of ['package.json', SOURCE]) test(`an allowed publication path cannot smuggle unaudited contents: ${file}`, async t => {
  const f = fixture(t);
  try {
    await f.d.prepare({ name: 'Fixture', email: 'fixture@example.invalid' });
    write(f.d.repo, file, 'unreviewed contents on an allowed path\n');
    git(f.d.repo, ['add', '--', file]); git(f.d.repo, ['commit', '-m', 'unreviewed local modification']);
    const expectedCommit = git(f.d.repo, ['rev-parse', 'HEAD']);
    f.d.save({ phase: 'committed', expectedCommit });
    await assert.rejects(() => f.d.commitAndPush(), /未审核路径.*内容/);
    assert.ok(!f.calls.some(c => c.args[0] === 'push'));
    assert.equal(git(f.remote, ['rev-parse', `refs/heads/${R.BRANCH}`]), f.base);
  } finally { f.d.close(); }
});

test('rename detection cannot hide deletion of a file outside the audited scope', async t => {
  const f = fixture(t, 'rename-hidden');
  try {
    await f.d.prepare({ name: 'Fixture', email: 'fixture@example.invalid' });
    git(f.d.repo, ['rm', '--', 'server/unrelated.ts']);
    assert.match(git(f.d.repo, ['diff', '--cached', '--name-status', '--find-renames']), /R100\s+server\/unrelated\.ts/);
    await assert.rejects(() => f.d.assertScope(), /范围外.*server\/unrelated\.ts/);
    git(f.d.repo, ['commit', '-m', 'hidden rename deletion']);
    f.d.save({ phase: 'committed', expectedCommit: git(f.d.repo, ['rev-parse', 'HEAD']) });
    await assert.rejects(() => f.d.commitAndPush(), /未审核路径.*server\/unrelated\.ts/);
    assert.ok(!f.calls.some(c => c.args[0] === 'push'));
    assert.equal(git(f.remote, ['rev-parse', `refs/heads/${R.BRANCH}`]), f.base);
  } finally { f.d.close(); }
});

for (const file of [SOURCE, ADDED_PATH]) test(`unchanged blob cannot conceal an unreviewed executable mode: ${file}`, async t => {
  const f = fixture(t);
  try {
    await f.d.prepare({ name: 'Fixture', email: 'fixture@example.invalid' });
    fs.chmodSync(path.join(f.d.repo, file), 0o755);
    git(f.d.repo, ['update-index', '--chmod=+x', '--', file]);
    git(f.d.repo, ['commit', '-m', 'unreviewed mode change']);
    f.d.save({ phase: 'committed', expectedCommit: git(f.d.repo, ['rev-parse', 'HEAD']) });
    await assert.rejects(() => f.d.assertVerifiedContent(true), /文件模式/);
    await assert.rejects(() => f.d.commitAndPush(), /未审核路径.*文件模式/);
    assert.ok(!f.calls.some(c => c.args[0] === 'push'));
  } finally { f.d.close(); }
});

test('manifest loading rejects executable or symlink modes for added files', t => {
  const f = fixture(t);
  try {
    const originalManifest = JSON.parse(fs.readFileSync(path.join(f.dir, 'manifest.json')));
    const originalPatch = fs.readFileSync(path.join(f.dir, originalManifest.patchFile), 'utf8');
    for (const mode of ['100755', '120000']) {
      const patch = originalPatch.replace('new file mode 100644', `new file mode ${mode}`);
      const manifest = { ...originalManifest, patchSha256: R.hash(patch) };
      fs.writeFileSync(path.join(f.dir, originalManifest.patchFile), patch);
      fs.writeFileSync(path.join(f.dir, 'manifest.json'), JSON.stringify(manifest));
      assert.throws(() => R.loadBundle(f.dir, R.hash(fs.readFileSync(path.join(f.dir, 'manifest.json')))), /文件模式 100644/);
    }
  } finally { f.d.close(); }
});

test('old checkpoint is rejected with new-package guidance and is never rewritten or resumed', async t => {
  const f = fixture(t); f.d.close();
  const stateFile = path.join(f.d.runDir, 'state.json');
  const oldState = { ...JSON.parse(fs.readFileSync(stateFile)), schema: 3, phase: 'pushed' };
  fs.writeFileSync(stateFile, JSON.stringify(oldState));
  const before = fs.readFileSync(stateFile);
  const d = new R.Deployment(f.d.bundle, { resume: f.d.runDir }, { log: () => {}, runCommand: async () => { throw new Error('must not invoke any CLI or Git command'); } });
  await assert.rejects(() => d.run(), /新部署包和新的运行目录.*旧 checkpoint/);
  assert.deepEqual(fs.readFileSync(stateFile), before);
  const fresh = new R.Deployment(f.d.bundle, {}, { log: () => {}, runCommand: async () => { throw new Error('must not invoke any CLI or Git command'); } });
  await assert.rejects(() => fresh.run(), /新的独立文件夹.*旧 checkpoint/);
  assert.deepEqual(fs.readFileSync(stateFile), before);
});

test('drift diagnostic adds only changed allowlisted state and dependency files from the exact observed commit', async t => {
  const f = fixture(t, 'supplemental-drift');
  try {
    await assert.rejects(() => f.d.prepare({ name: 'Fixture', email: 'fixture@example.invalid' }), /已停止后续自动修改/);
    const diagnostic = JSON.parse(fs.readFileSync(f.d.state.diagnosticFile, 'utf8'));
    const extras = [WIZARD, 'package.json', 'package-lock.json'];
    assert.equal(diagnostic.observedSha, f.originalHead);
    assert.equal(diagnostic.observedTree, git(f.source, ['rev-parse', `${f.originalHead}^{tree}`]));
    assert.deepEqual(diagnostic.supplementalEntries.map(e => e.path).sort(), [...extras].sort());
    assert.ok(diagnostic.targetEntries.every(e => [SOURCE, ADDED_PATH].includes(e.path)));
    assert.deepEqual(Object.keys(diagnostic.files).sort(), [SOURCE, ...extras].sort());
    for (const file of extras) {
      const expected = fs.readFileSync(path.join(f.source, file), 'utf8');
      assert.equal(diagnostic.files[file], expected, `full ${file} contents, including trailing newline`);
      assert.equal(diagnostic.supplementalEntries.find(e => e.path === file).blob, R.gitBlob(Buffer.from(expected)));
      assert.ok(f.calls.some(c => c.args[0] === 'show' && c.args[1] === `${f.originalHead}:${file}`));
    }
    assert.ok(!JSON.stringify(diagnostic).includes('supplemental-env-secret'));
    assert.ok(!JSON.stringify(diagnostic).includes('unrelated-content-must-not-be-exported'));
    assert.ok(!f.calls.some(c => c.args[0] === 'show' && /:(?:\.env|server\/unrelated\.txt)$/.test(c.args[1])));
    assert.equal(git(f.d.repo, ['status', '--porcelain']), '');
    assert.equal(git(f.remote, ['rev-parse', `refs/heads/${R.BRANCH}`]), f.originalHead);
    assert.ok(!f.calls.some(c => ['apply', 'commit', 'push'].includes(c.args[0])));
  } finally { f.d.close(); }
});

test('verified reviewed commit pushes only sprint/default without force', async t => {
  const f = fixture(t);
  try {
    await f.d.prepare({ name: 'Fixture', email: 'fixture@example.invalid' });
    git(f.d.repo, ['commit', '-m', 'fixture verified update']);
    const expectedCommit = git(f.d.repo, ['rev-parse', 'HEAD']);
    f.d.save({ phase: 'committed', expectedCommit }); await f.d.commitAndPush();
    assert.equal(f.d.state.phase, 'pushed');
    const pushes = f.calls.filter(c => c.args[0] === 'push');
    assert.equal(pushes.length, 1);
    assert.deepEqual(pushes[0].args, ['push', 'origin', 'HEAD:refs/heads/sprint/default']);
    assert.equal(git(f.remote, ['rev-parse', 'refs/heads/main']), f.publishedBase);
  } finally { f.d.close(); }
});

test('remote changes during verification export diagnostic before local commit or push', async t => {
  const f = fixture(t);
  try {
    await f.d.prepare({ name: 'Fixture', email: 'fixture@example.invalid' });
    f.d.save({ phase: 'verified' });
    write(f.source, SOURCE, 'export const concurrentEditorChange = true;\n');
    git(f.source, ['add', '.']); git(f.source, ['commit', '-m', 'concurrent edit']);
    git(f.source, ['push', f.remote, `HEAD:refs/heads/${R.BRANCH}`]);
    await assert.rejects(() => f.d.commitAndPush(), /验证期间/);
    assert.ok(fs.existsSync(f.d.state.diagnosticFile));
    assert.ok(!f.calls.some(c => ['commit', 'push'].includes(c.args[0])));
    assert.equal(git(f.d.repo, ['rev-parse', 'HEAD']), f.base);
  } finally { f.d.close(); }
});

test('wrong app identity stops before credential initialization or Git use', async t => {
  const f = fixture(t); f.d.close();
  const calls = [];
  const d = new R.Deployment(f.d.bundle, { resume: f.d.runDir }, { log: () => {}, runCommand: async (exe, args) => {
    calls.push({ exe, args }); return { code: 0, stdout: JSON.stringify({ ok: true, data: { app: { app_id: 'wrong', app_type: 'full_stack' } } }), stderr: '' };
  } });
  await assert.rejects(() => d.run(), /应用身份/);
  assert.equal(calls.length, 1); assert.equal(calls[0].args[1], '+get');
});

test('credentials remain process-scoped; raw token and URL never appear in state or logs', async t => {
  const f = fixture(t); const logs = [];
  try {
    f.d.print = s => logs.push(s);
    const token = randomUUID();
    const repositoryUrl = new URL('https://example.invalid/app.git');
    repositoryUrl.username = 'fixture'; repositoryUrl.password = token;
    f.d.runCommand = async () => ({ code: 0, stdout: JSON.stringify({ ok: true, data: { repository_url: repositoryUrl.href, commit_author_name: 'Fixture', commit_author_email: 'fixture@example.invalid' } }), stderr: '' });
    await f.d.credentials();
    assert.ok(f.d.remoteEnv.GIT_CONFIG_KEY_0.includes(token));
    assert.equal(f.d.remoteEnv.GIT_CONFIG_VALUE_0, R.REMOTE_ALIAS);
    assert.ok(!JSON.stringify(f.d.state).includes(token));
    assert.ok(!logs.join('\n').includes(token));
    assert.ok(!fs.readFileSync(path.join(f.d.runDir, 'deployment.log'), 'utf8').includes(token));
  } finally { f.d.close(); }
});

function releaseFixture(t, options = {}) {
  const dir = temp(t), calls = [];
  const bundle = { dir, manifestSha256: '1'.repeat(64), manifest: { schema: options.schema ?? 4, baseSha: options.schema === 5 ? R.CURRENT_BASE : R.BASE, githubHeadSha: 'c'.repeat(40), patchSha256: '2'.repeat(64), minimumTests: 143 }, files: [] };
  const d = new R.Deployment(bundle, {}, { log: () => {}, sleep: async () => {}, runCommand: async (exe, args) => {
    calls.push({ exe, args }); assert.equal(exe, 'lark-cli'); assert.ok(args.includes(R.APP_ID));
    if (args[1] === '+release-create') {
      assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')).phase, 'release_requested');
      assert.equal(args[args.indexOf('--apply-reason') + 1], options.schema === 5 ? R.CURRENT_REASON : R.REASON);
      if (options.timeout) return { code: 124, stdout: '', stderr: 'timeout' };
      return { code: 0, stdout: `{"ok":true,"data":{"release_id":${releaseId},"status":"publishing"}}`, stderr: '' };
    }
    assert.equal(args[1], '+release-get'); assert.ok(args.includes(releaseId));
    return { code: 0, stdout: JSON.stringify({ ok: true, data: { release: { release_id: releaseId, commit_id: deployedSha, ...(options.release ?? { status: 'finished' }) } } }), stderr: '' };
  } });
  d.runDir = dir; d.state = { phase: 'pushed', expectedCommit: deployedSha }; d.save();
  d.remoteHead = async () => deployedSha; d.assertPublicationScope = async () => {};
  return { d, calls };
}

test('creates one release and confirms that same ID and exact deployed commit', async t => {
  const { d, calls } = releaseFixture(t); await d.publish();
  assert.equal(d.state.phase, 'deployed'); assert.equal(d.state.releaseId, releaseId);
  assert.equal(calls.filter(c => c.args[1] === '+release-create').length, 1);
  assert.equal(calls.filter(c => c.args[1] === '+release-get').length, 1);
});
test('schema 5 publishes the collection repair reason while schema 4 retains its original reason', async t => {
  const { d } = releaseFixture(t, { schema: 5 }); await d.publish();
  assert.equal(d.state.phase, 'deployed'); assert.equal(d.state.releaseReason, R.CURRENT_REASON);
});
test('timeout cannot create a duplicate release', async t => {
  const { d, calls } = releaseFixture(t, { timeout: true });
  await assert.rejects(() => d.publish()); await assert.rejects(() => d.publish(), /结果不明/);
  assert.equal(calls.filter(c => c.args[1] === '+release-create').length, 1);
});
test('approval pause resumes only the original release ID', async t => {
  const { d, calls } = releaseFixture(t, { release: { status: 'publishing', current_node_info: { current_status: 'PENDING' } } });
  await assert.rejects(() => d.publish(), /审批/); await assert.rejects(() => d.publish(), /审批/);
  assert.equal(calls.filter(c => c.args[1] === '+release-create').length, 1);
  assert.equal(calls.filter(c => c.args[1] === '+release-get').length, 2);
});

test('verification uses manifest minimum count and preserves ignore-scripts/type/build gates', async t => {
  const f = fixture(t);
  try {
    await f.d.prepare({ name: 'Fixture', email: 'fixture@example.invalid' });
    const calls = [];
    f.d.runCommand = async (exe, args, opts) => {
      calls.push({ exe, args });
      if (exe === 'git') return R.runProcess(exe, args, opts);
      if (exe === process.execPath) return { code: 0, stdout: '# tests 143\n# pass 143\n# fail 0\n', stderr: '' };
      assert.equal(exe, 'npm'); return { code: 0, stdout: '', stderr: '' };
    };
    await f.d.verify(); assert.equal(f.d.state.phase, 'verified');
    assert.deepEqual(calls.filter(c => c.exe === 'npm').map(c => c.args), [['ci', '--ignore-scripts', '--no-audit', '--no-fund'], ['run', 'type:check'], ['run', 'build:prod']]);
    f.d.save({ phase: 'prepared' }); f.d.bundle.manifest.minimumTests = 144;
    await assert.rejects(() => f.d.verify(), /至少144项/);
  } finally { f.d.close(); }
});

test('failed regression run preserves early TAP errors and full redacted output instead of a misleading tail', async t => {
  const f = fixture(t);
  try {
    await f.d.prepare({ name: 'Fixture', email: 'fixture@example.invalid' });
    const token = randomUUID(); f.d.secrets.push(token);
    const stdout = [
      'TAP version 13', '# TypeError: transform mode is unavailable', '# at stripTypeScriptTypes (node:module:110:3)',
      '# Subtest: bridge module', 'not ok 1 - bridge module', '  ---',
      "  location: 'tests/collector/recommendation-bridge.test.ts:1:1'",
      `  error: 'transform mode is unavailable ${token}'`, '  code: ERR_INVALID_ARG_VALUE',
      '  stack: |-', '    TypeError: transform mode is unavailable', '        at bridge.fixture.ts:12:4', '  ...',
      '# Subtest: wizard module', 'not ok 2 - wizard module', '  ---',
      "  location: 'tests/collector/wizard-layout.test.ts:1:1'", "  error: 'test failed'", '  ...',
      ...Array.from({ length: 500 }, (_, i) => `ok ${i + 3} - passing test with padding that pushes the failures out of the old 6000-character tail`),
      '# tests 136', '# pass 134', '# fail 2', '# FULL_STDOUT_END',
    ].join('\n') + '\n';
    const stderr = `nonempty stderr warning ${token} https://example.invalid/private\nFULL_STDERR_END\n`;
    const calls = [];
    f.d.runCommand = async (exe, args, opts) => {
      calls.push({ exe, args });
      if (exe === 'git') return R.runProcess(exe, args, opts);
      if (exe === process.execPath) return { code: 1, stdout, stderr };
      assert.equal(exe, 'npm'); return { code: 0, stdout: '', stderr: '' };
    };
    let failure;
    await assert.rejects(() => f.d.verify(), error => { failure = error; return /not ok 1 - bridge module/.test(error.message); });
    for (const text of ['not ok 2 - wizard module', 'location:', 'transform mode is unavailable', 'stack:', 'bridge.fixture.ts:12:4']) assert.ok(failure.message.includes(text), text);
    assert.ok(!failure.message.includes(token));
    assert.equal(path.dirname(failure.diagnosticFile), f.d.runDir);
    assert.ok(failure.message.includes(failure.diagnosticFile));
    const logged = fs.readFileSync(failure.diagnosticFile, 'utf8');
    for (const text of ['TAP version 13', '# FULL_STDOUT_END', 'nonempty stderr warning', 'FULL_STDERR_END']) assert.ok(logged.includes(text), text);
    assert.ok(!logged.includes(token)); assert.ok(!logged.includes('https://example.invalid/private'));
    assert.equal(fs.statSync(failure.diagnosticFile).mode & 0o777, 0o600);
    assert.equal(f.d.state.phase, 'prepared');
    assert.ok(!calls.some(c => c.args.includes('build:prod') || ['commit', 'push'].includes(c.args[0])));
    assert.equal(git(f.remote, ['rev-parse', `refs/heads/${R.BRANCH}`]), f.base);
  } finally { f.d.close(); }
});

test('full test log capture cannot be enabled for sensitive CLI or Git commands', async t => {
  const f = fixture(t);
  try {
    let invoked = false;
    f.d.runCommand = async () => { invoked = true; throw new Error('must be rejected before execution'); };
    for (const [exe, args, sensitive] of [['lark-cli', ['apps', '+get'], true], ['git', ['ls-remote', 'origin'], false], [process.execPath, ['--test', 'fixture.test.cjs'], true]]) {
      await assert.rejects(() => f.d.command('restricted', exe, args, { sensitive, captureTestLog: true }), /禁止用于 CLI 或 Git/);
    }
    assert.equal(invoked, false);
    assert.equal(fs.readdirSync(f.d.runDir).filter(name => name.startsWith('application-tests-')).length, 0);
  } finally { f.d.close(); }
});
