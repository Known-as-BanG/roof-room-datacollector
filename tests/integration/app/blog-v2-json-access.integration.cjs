const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { publicationFixture } = require('./blog-v2-json-publication-fixture.cjs');
const { resolveBlogWritingPackV2Payload, createBlogWritingPackV2FileActions } = require(path.join(process.argv[2], 'main/app/application-file-access.js'));
const { DesktopBlogWritingPackV2Controller } = require(path.join(process.argv[2], 'main/app/desktop-blog-writing-pack-v2-controller.js'));
const { createDesktopBlogWritingPackV2Handler } = require(path.join(process.argv[2], 'main/app/desktop-blog-writing-pack-v2-ipc.js'));
const setup = async () => {
  const s = await publicationFixture(); const calls = [];
  const repository = { ...s.f.repository, getWorkspace: (id) => ['workspace_one', 'workspace_other'].includes(id) ? { workspace_id: id } : null, listRuns: () => [] };
  const controller = new DesktopBlogWritingPackV2Controller({ repository, loader: s.f.loader, store: s.f.store,
    now: () => new Date('2026-10-15T12:00:00.000Z'), create_id: () => 'unused', application_version: 'test',
    file_actions: createBlogWritingPackV2FileActions(s.packages_root, {
      openPath: async (filename) => { calls.push(['OPEN', filename]); return ''; },
      showItemInFolder: (filename) => { calls.push(['REVEAL', filename]); },
    }) });
  const handler = createDesktopBlogWritingPackV2Handler({ assertTrustedSender: (event) => { if (event !== 'trusted') throw new Error('untrusted'); }, controller });
  return { ...s, calls, controller, handler };
};
const request = (s, action, overrides = {}) => s.handler('trusted', { action, ...s.intent, ...overrides });

test('valid persisted publication resolves its recorded payload and both native actions use that exact file', async () => {
  assert.equal(typeof resolveBlogWritingPackV2Payload, 'function', 'Verified v2 JSON resolver must exist');
  const s = await setup(); const before = fs.readFileSync(s.payload_path);
  assert.equal(await resolveBlogWritingPackV2Payload(s.packages_root, s.intent), fs.realpathSync(s.payload_path));
  for (const action of ['OPEN_JSON', 'REVEAL_JSON']) {
    const response = await request(s, action);
    assert.deepEqual(response, { ok: true, result: { kind: 'PUBLICATION_ACTION', action, ...s.intent } });
    assert.equal(JSON.stringify(response).includes(s.directory), false);
  }
  assert.deepEqual(s.calls, [['OPEN', fs.realpathSync(s.payload_path)], ['REVEAL', fs.realpathSync(s.payload_path)]]);
  assert.deepEqual(fs.readFileSync(s.payload_path), before);
});

test('matching persisted publication listing survives restart without changing current source readiness', async () => {
  const s = await setup();
  const result = await s.handler('trusted', { action: 'PUBLICATIONS', workspace_id: s.intent.workspace_id, draft_id: s.intent.draft_id });
  assert.equal(result.ok, true); assert.equal(result.result.kind, 'PUBLICATIONS');
  assert.equal(result.result.publications.length, 1); assert.equal(result.result.publications[0].package_id, s.intent.package_id);
  const loaded = await s.handler('trusted', { action: 'LOAD', workspace_id: s.intent.workspace_id, draft_id: s.intent.draft_id });
  assert.equal(loaded.ok, true); assert.equal(loaded.result.readiness.coverage_status, 'PARTIAL');
  assert.equal(loaded.result.can_publish, false);
});

test('missing publication or output fails before native dispatch without repair', async () => {
  for (const missing of ['publication', 'payload', 'manifest', 'support']) {
    const s = await setup();
    if (missing === 'publication') fs.rmSync(s.directory, { recursive: true });
    if (missing === 'payload') fs.unlinkSync(s.payload_path);
    if (missing === 'manifest') fs.unlinkSync(path.join(s.directory, 'manifest.json'));
    if (missing === 'support') fs.unlinkSync(path.join(s.directory, 'evidence/000000/raw.bin'));
    for (const action of ['OPEN_JSON', 'REVEAL_JSON']) assert.equal((await request(s, action)).ok, false);
    assert.deepEqual(s.calls, []);
    assert.equal(fs.existsSync(s.payload_path), missing !== 'payload' && missing !== 'publication');
  }
});

test('modified size, same-size content or recorded receipt hash rejects Open and Reveal', async () => {
  for (const defect of ['size', 'content', 'receipt', 'raw', 'unsafe_receipt']) {
    const s = await setup();
    if (defect === 'size') fs.appendFileSync(s.payload_path, ' ');
    if (defect === 'content') { const bytes = fs.readFileSync(s.payload_path); bytes[bytes.indexOf(Buffer.from('fixture_index'))] ^= 1; fs.writeFileSync(s.payload_path, bytes); }
    if (defect === 'receipt') {
      const file = path.join(s.directory, 'manifest.json'); const value = JSON.parse(fs.readFileSync(file));
      value.files.find((entry) => entry.relative_path === 'payload.json').sha256 = '0'.repeat(64); fs.writeFileSync(file, JSON.stringify(value));
    }
    if (defect === 'unsafe_receipt') {
      const file = path.join(s.directory, 'manifest.json'); const value = JSON.parse(fs.readFileSync(file));
      value.files.find((entry) => entry.relative_path === 'payload.json').relative_path = '../outside.json'; fs.writeFileSync(file, JSON.stringify(value));
    }
    if (defect === 'raw') fs.appendFileSync(path.join(s.directory, 'evidence/000000/raw.bin'), ' ');
    for (const action of ['OPEN_JSON', 'REVEAL_JSON']) {
      const result = await request(s, action); assert.equal(result.ok, false); assert.equal(result.error.code, 'PUBLICATION_INVALID');
    }
    assert.deepEqual(s.calls, []);
  }
});

test('cross-Workspace, wrong draft/package identity, membership and frozen requirements mismatch are rejected', async () => {
  const s = await setup();
  for (const overrides of [{ workspace_id: 'workspace_other' }, { draft_id: 'unavailable' }, { package_id: 'unavailable' }]) {
    assert.equal((await request(s, 'OPEN_JSON', overrides)).ok, false);
  }
  const manifestPath = path.join(s.directory, 'manifest.json'); const original = fs.readFileSync(manifestPath);
  const manifest = JSON.parse(original); manifest.package_id = 'foreign-package'; fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  assert.equal((await request(s, 'REVEAL_JSON')).ok, false); fs.writeFileSync(manifestPath, original);
  const draftPath = path.join(s.packages_root, 'draft', 'BLOG_DRAFT.json'); const originalDraft = fs.readFileSync(draftPath);
  const changed = JSON.parse(originalDraft); changed.selected_evidence[0].requested_context.customer_id = 'different'; fs.writeFileSync(draftPath, JSON.stringify(changed));
  assert.equal((await request(s, 'OPEN_JSON')).error.code, 'PUBLICATION_MISMATCH');
  const requirements = JSON.parse(originalDraft); requirements.requirements = { ...manifest.readiness.evaluation.requirements, serp_queries: ['changed frozen set'] };
  fs.writeFileSync(draftPath, JSON.stringify(requirements));
  assert.equal((await request(s, 'REVEAL_JSON')).error.code, 'PUBLICATION_MISMATCH');
  assert.deepEqual(s.calls, []);
});

test('unsafe input and publication/directory/output symlinks cannot redirect native access', async () => {
  const s = await setup();
  for (const overrides of [{ package_id: '../outside' }, { package_id: s.directory }, { file_path: s.payload_path }, { filename: 'manifest.json' }]) {
    assert.deepEqual(await request(s, 'OPEN_JSON', overrides), { ok: false, error: { code: 'INVALID_INTENT', retryable: false } });
  }
  await assert.rejects(s.handler('untrusted', { action: 'OPEN_JSON', ...s.intent }), /untrusted/);
  const outside = path.join(s.f.root, 'outside.json'); fs.copyFileSync(s.payload_path, outside); fs.unlinkSync(s.payload_path); fs.symlinkSync(outside, s.payload_path);
  assert.equal((await request(s, 'OPEN_JSON')).ok, false); assert.deepEqual(s.calls, []);
  fs.unlinkSync(s.payload_path); fs.copyFileSync(outside, s.payload_path);
  const saved = `${s.directory}-saved`; fs.renameSync(s.directory, saved); fs.symlinkSync(saved, s.directory, 'dir');
  assert.equal((await request(s, 'REVEAL_JSON')).ok, false); assert.deepEqual(s.calls, []);
});

test('inaccessible files and native failures return safe meaningful errors', async () => {
  const s = await setup(); const promises = require('node:fs/promises'); const original = promises.readFile;
  promises.readFile = async (filename, ...args) => { if (String(filename) === fs.realpathSync(s.payload_path)) throw Object.assign(new Error('private path marker'), { code: 'EACCES' }); return original(filename, ...args); };
  try { assert.equal((await request(s, 'OPEN_JSON')).ok, false); assert.deepEqual(s.calls, []); }
  finally { promises.readFile = original; }
  const failing = new DesktopBlogWritingPackV2Controller({ repository: { ...s.f.repository, getWorkspace: () => ({ workspace_id: 'workspace_one' }) }, store: s.f.store,
    file_actions: { open: async () => { throw new Error('private native path marker'); }, reveal: async () => { throw new Error('private native path marker'); } } });
  const handler = createDesktopBlogWritingPackV2Handler({ assertTrustedSender: () => {}, controller: failing });
  for (const [action, code] of [['OPEN_JSON', 'OPEN_FAILED'], ['REVEAL_JSON', 'REVEAL_FAILED']]) {
    assert.deepEqual(await handler('trusted', { action, ...s.intent }), { ok: false, error: { code, retryable: false } });
  }
});

test('existing preload forwards publication actions without accepting filesystem paths', async () => {
  const Module = require('node:module'); const original = Module._load; let api; const calls = [];
  Module._load = function(name, ...args) { if (name === 'electron') return { contextBridge: { exposeInMainWorld: (_name, value) => { api = value; } }, ipcRenderer: { invoke: (...input) => { calls.push(input); } } }; return original.call(this, name, ...args); };
  try { require(path.join(process.argv[2], 'preload.js')); } finally { Module._load = original; }
  for (const action of ['OPEN_JSON', 'REVEAL_JSON']) await api.blogWritingPackV2({ action, workspace_id: 'workspace_one', draft_id: 'draft', package_id: 'json-access-fixture' });
  assert.deepEqual(calls, ['OPEN_JSON', 'REVEAL_JSON'].map((action) => ['desktop:blog-writing-pack:v2', { action, workspace_id: 'workspace_one', draft_id: 'draft', package_id: 'json-access-fixture' }]));
});


test('production native adapter opens only the verified payload and propagates native failure', async () => {
  assert.equal(typeof createBlogWritingPackV2FileActions, 'function');
  const s = await publicationFixture(); const native = [];
  const actions = createBlogWritingPackV2FileActions(s.packages_root, {
    openPath: async (file) => { native.push(['openPath', file]); return ''; },
    showItemInFolder: (file) => { native.push(['showItemInFolder', file]); },
  });
  await actions.open(s.intent); await actions.reveal(s.intent);
  assert.deepEqual(native, [['openPath', fs.realpathSync(s.payload_path)], ['showItemInFolder', fs.realpathSync(s.payload_path)]]);
  const failing = createBlogWritingPackV2FileActions(s.packages_root, { openPath: async () => 'private native error', showItemInFolder: () => { throw new Error('private native error'); } });
  await assert.rejects(failing.open(s.intent), /could not be opened/);
  await assert.rejects(failing.reveal(s.intent), /private native error/);
});
