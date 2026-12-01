const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { fixture, families, syntheticRequirements } = require('../blog-writing-packs/blog-v2-readiness-fixture.cjs');
// Persisted FORMAT/STORAGE fixture only. This verdict is not a policy evaluation,
// provider acceptance, or a production publication. Desktop readiness stays real.
const publicationFixture = async () => {
  const f = fixture();
  const selections = families.map(([source, type], index) => f.add(`json_${index}`, source, type));
  const draft = await f.persist(selections);
  const package_id = 'json-access-fixture'; const created_at = '2026-10-15T12:00:00.000Z';
  const files = draft.selected_evidence.map((evidence, index) => {
    const bytes = fs.readFileSync(path.join(f.root, 'runs', evidence.run_id, 'raw.json'));
    return { bytes, reference: { relative_path: `evidence/${String(index).padStart(6, '0')}/raw.bin`, byte_size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') } };
  });
  const identity = { schema_version: '2.0', recipe_id: 'BLOG_WRITING_PACK', recipe_version: 2, package_id, workspace_id: draft.workspace_id, draft_id: draft.package_id };
  const payload = { ...identity, members: draft.selected_evidence.map((evidence, index) => ({ evidence, raw: files[index].reference,
    normalized: { implementation: 'synthetic-storage-fixture-only', rows: [{ fixture_index: index }] }, derived: { rows: [], transformations: [] } })) };
  const evaluation = { evaluation_version: 1, recipe_version: 2, draft_package_id: draft.package_id, workspace_id: draft.workspace_id,
    evaluation_phase: 'PUBLICATION', evaluated_at: created_at, coverage_scope: 'EXPLICIT_REQUIREMENTS_ONLY', coverage_status: 'COMPLETE',
    delivery_readiness: 'NOT_EVALUATED', requirements: syntheticRequirements(), selected_evidence: draft.selected_evidence,
    datasets: families.map(([, dataset_type]) => ({ dataset_type, selected_count: 1, usable_count: 1, coverage_status: 'SATISFIED' })), blockers: [], field_checks: [] };
  const manifest = { ...identity, created_at, application_version: 'synthetic-storage-only', selected_evidence: draft.selected_evidence,
    publication_status: 'JSON_ONLY_PUBLISHED', delivery_status: 'INCOMPLETE',
    readiness: { rule_version: 'blog-v2-publication-1', evaluated_at: created_at, verdict: 'SATISFIED', evaluation } };
  await f.store.publishJsonV2(package_id, async (write) => {
    for (const file of files) await write(file.reference, file.bytes);
    return { payload, manifest };
  });
  const packages_root = path.join(f.root, 'packages'); const directory = path.join(packages_root, package_id);
  const intent = { workspace_id: draft.workspace_id, draft_id: draft.package_id, package_id };
  return { f, draft, packages_root, directory, payload_path: path.join(directory, 'payload.json'), intent };
};
module.exports = { publicationFixture };
