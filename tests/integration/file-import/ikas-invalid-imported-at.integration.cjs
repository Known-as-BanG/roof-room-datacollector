const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { zipSync, strToU8 } = require('fflate');

const [buildRoot, workRoot] = process.argv.slice(2);
if (!buildRoot || !workRoot) throw Error('Expected disposable build and work roots.');
const load = name => require(path.join(buildRoot, name));
const { initializeDatabase, getDatabasePath } = load('main/storage/database.js');
const { StateRepository } = load('main/storage/state-repository.js');
const { createProductionCollectionRuntime } = load('main/app/production-collection-runtime.js');
const { DesktopExecutionService } = load('main/app/desktop-execution-service.js');

(async () => {
  const directories = Object.fromEntries(['config', 'data', 'database', 'browser_profiles', 'logs', 'public_downloads']
    .map(key => [key, path.join(workRoot, key)]));
  directories.app_data_root = workRoot; directories.runs = path.join(directories.data, 'runs');
  for (const directory of Object.values(directories)) fs.mkdirSync(directory, { recursive: true });
  assert.equal(initializeDatabase(directories).status, 'READY');
  const repository = new StateRepository(getDatabasePath(directories));
  try {
    const workspace = repository.createWorkspace({ workspace_name: 'Invalid import timestamp regression' });
    const runtime = createProductionCollectionRuntime({ repository, directories,
      credentialStore: { readCredential: async () => { throw Error('No credentials allowed'); } }, googleTrendsSource: { id: 'google-trends' } });
    const service = new DesktopExecutionService(runtime.orchestrator, runtime.ikas_snapshots.observeExecution);
    const rows = [['Ürün Grup ID', 'Varyant ID', 'İsim', 'Satış Fiyatı', 'İndirimli Fiyatı'], ['p1', 'v1', 'Fixture', '10', '']];
    const bytes = zipSync({ 'xl/workbook.xml': strToU8('<workbook><sheets><sheet name="Products"/></sheets></workbook>'),
      'xl/worksheets/sheet1.xml': strToU8(`<worksheet><sheetData>${rows.map((row, i) => `<row r="${i + 1}">${row.map((value, j) => `<c r="${String.fromCharCode(65 + j)}${i + 1}" t="str"><v>${value}</v></c>`).join('')}</row>`).join('')}</sheetData></worksheet>`) });
    const importFixture = async filename => {
      const filePath = path.join(workRoot, filename); fs.writeFileSync(filePath, bytes);
      const reserved = repository.createRunFromJobPlans({ workspace_id: workspace.workspace_id, application_version: 'regression',
        configuration_snapshot: {}, job_plans: [{ source_id: 'ikas-products', job_key: 'ikas-products-current', query_group_id: null,
          source_context: { task_id: 'ikas-products-import', source_id: 'ikas-products', source_mode: 'FILE_IMPORT', file_path: filePath } }] });
      await service.execute(reserved.run.run_id);
      assert.equal(repository.getRun(reserved.run.run_id).run_status, 'COMPLETED');
      assert.equal(repository.listJobs(reserved.run.run_id)[0].validation_status, 'VALID');
      return reserved.run.run_id;
    };
    await importFixture('previous.xlsx');
    const pointerPath = path.join(directories.data, 'active-imports', `${workspace.workspace_id}.json`);
    const pointer = JSON.parse(fs.readFileSync(pointerPath, 'utf8'));
    pointer.snapshot.imported_at = 'invalid-import-timestamp';
    fs.writeFileSync(pointerPath, JSON.stringify(pointer));
    assert.equal((await runtime.ikas_snapshots.status(workspace.workspace_id)).status, 'INVALID');
    const replacementRun = await importFixture('replacement.xlsx');
    const active = await runtime.ikas_snapshots.active(workspace.workspace_id);
    assert.equal(active.run_id, replacementRun, 'A corrupt previous imported_at must not suppress a valid explicit replacement');
    assert.equal(active.imported_at, repository.listAttempts(active.job_id)[0].completed_at);
    assert.equal(fs.existsSync(path.join(directories.data, 'active-imports', 'pending', `${replacementRun}.json`)), false);
    console.log('PASS IKAS-INVALID-IMPORTED-AT: valid replacement activates despite corrupt previous timestamp; pending intent cleared after activation');
  } finally { repository.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
