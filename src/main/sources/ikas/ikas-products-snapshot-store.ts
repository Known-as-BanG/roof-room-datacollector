import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { IkasProductsSnapshot, IkasSnapshotStatus } from '../../../shared/ikas-products-snapshot';
import type { StateRepository } from '../../storage/state-repository';
import type { ProductionDataPackageLoader } from '../../export/production-data-package-loader';
import { resolveBlogWritingPackV2Selections } from '../../blog-writing-packs/blog-writing-pack-v2-selection-resolver';
import { parseIkasProductsXlsx } from './ikas-products-parser';
import { createIkasProductsJobContext, ikasProductsContextAsJson } from './ikas-products-request';

type Selection = Pick<IkasProductsSnapshot, 'run_id' | 'job_id' | 'artifact_id'>;
type Repository = Pick<StateRepository, 'getWorkspace' | 'getRun' | 'listRuns' | 'listJobs' | 'listAttempts' | 'getArtifact' | 'getValidationSummary' | 'createRunFromJobPlans'>;

// This pointer selects original accepted evidence; it never owns or copies raw data.
export class IkasProductsSnapshotStore {
  constructor(private readonly root: string, private readonly repository: Repository,
    private readonly loader: ProductionDataPackageLoader) {}

  private filename(workspaceId: string): string {
    if (!/^[a-zA-Z0-9_-]{1,160}$/u.test(workspaceId) || !this.repository.getWorkspace(workspaceId)) {
      throw new Error('Invalid import Workspace.');
    }
    return path.join(this.root, `${workspaceId}.json`);
  }

  private async readPointer(workspaceId: string): Promise<IkasProductsSnapshot | null> {
    const filename = this.filename(workspaceId);
    try {
      const root = await lstat(this.root);
      const stat = await lstat(filename);
      if (!root.isDirectory() || root.isSymbolicLink() || !stat.isFile() || stat.isSymbolicLink() || stat.size > 16384) {
        throw new Error('Invalid active import file.');
      }
      const value = JSON.parse(await readFile(filename, 'utf8'));
      if (value?.schema_version !== 1 || value.snapshot?.workspace_id !== workspaceId) throw new Error('Invalid active import pointer.');
      return value.snapshot;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  async verify(workspaceId: string, selection: Selection): Promise<IkasProductsSnapshot> {
    const [resolved] = await resolveBlogWritingPackV2Selections({ recipe_version: 2, workspace_id: workspaceId,
      selections: [selection] }, { repository: this.repository, loader: this.loader });
    if (resolved.source_id !== 'ikas-products' || resolved.validation_status !== 'VALID') throw new Error('Import is not accepted Products evidence.');
    const loaded = await this.loader.readAcceptedJobArtifact(selection.run_id, selection.job_id);
    if (loaded.artifact.artifact_id !== selection.artifact_id || loaded.artifact.sha256 !== resolved.artifact_sha256
      || loaded.artifact.byte_size !== resolved.artifact_byte_size) throw new Error('Import evidence changed during verification.');
    const parsed = parseIkasProductsXlsx(loaded.bytes);
    if (!parsed.rows.length || parsed.issues.length) throw new Error('Invalid imported workbook.');
    const job = this.repository.listJobs(selection.run_id).find(item => item.job_id === selection.job_id)!;
    const attempt = this.repository.listAttempts(selection.job_id).find(item => item.attempt_id === resolved.attempt_id)!;
    if (job.source_context.source_mode !== 'FILE_IMPORT' || job.source_context.task_id !== 'ikas-products-import'
      || !attempt.completed_at || !Number.isFinite(Date.parse(attempt.completed_at))) throw new Error('Import provenance is invalid.');
    const originalPath = job.source_context.file_path;
    const filename = typeof originalPath === 'string' ? path.basename(originalPath) : loaded.artifact.filename;
    return { workspace_id: workspaceId, source_id: 'ikas-products', ...selection, attempt_id: resolved.attempt_id,
      validation_id: resolved.validation_id, sha256: loaded.artifact.sha256!, byte_size: loaded.artifact.byte_size,
      filename, imported_at: attempt.completed_at };
  }

  async active(workspaceId: string): Promise<IkasProductsSnapshot | null> {
    const pointer = await this.readPointer(workspaceId);
    if (pointer === null) return null;
    const verified = await this.verify(workspaceId, { run_id: pointer.run_id, job_id: pointer.job_id, artifact_id: pointer.artifact_id });
    if (!isDeepStrictEqual(pointer, verified) || !isDeepStrictEqual(pointer, await this.readPointer(workspaceId))) {
      throw new Error('Active import changed or is invalid; select accepted evidence and Review again.');
    }
    return verified;
  }

  async status(workspaceId: string): Promise<IkasSnapshotStatus> {
    try {
      const snapshot = await this.active(workspaceId);
      return snapshot === null ? { status: 'NOT_ACTIVATED', snapshot: null } : { status: 'READY', snapshot };
    } catch { return { status: 'INVALID', snapshot: null }; }
  }

  async activate(workspaceId: string, selection: Selection): Promise<IkasProductsSnapshot> {
    const filename = this.filename(workspaceId);
    const snapshot = await this.verify(workspaceId, selection);
    await this.writeManifest(filename, { schema_version: 1, snapshot });
    return snapshot;
  }

  async importFile(workspaceId: string, filePath: string, applicationVersion: string, execute: (runId: string) => Promise<void>): Promise<IkasProductsSnapshot> {
    this.filename(workspaceId);
    const context = ikasProductsContextAsJson(createIkasProductsJobContext({ task_id: 'ikas-products-import',
      source_id: 'ikas-products', source_mode: 'FILE_IMPORT', file_path: filePath }));
    const { run } = this.repository.createRunFromJobPlans({ workspace_id: workspaceId, application_version: applicationVersion,
      configuration_snapshot: { task_id: 'ikas-products-import', source_id: 'ikas-products' },
      job_plans: [{ source_id: 'ikas-products', job_key: 'ikas-products-current', query_group_id: null, source_context: context }] });
    await execute(run.run_id);
    const job = this.repository.listJobs(run.run_id)[0];
    if (!job?.accepted_artifact_id) throw new Error('Products XLSX import was not accepted; preset selection was not changed.');
    return this.verify(workspaceId, { run_id: run.run_id, job_id: job.job_id, artifact_id: job.accepted_artifact_id });
  }

  private async writeManifest(filename: string, value: unknown): Promise<void> {
    await mkdir(this.root, { recursive: true });
    const root = await lstat(this.root);
    if (!root.isDirectory() || root.isSymbolicLink()) throw new Error('Invalid active import directory.');
    await mkdir(path.dirname(filename), { recursive: true });
    if ((await lstat(path.dirname(filename))).isSymbolicLink()) throw new Error('Invalid import intent directory.');
    const temporary = `${filename}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, `${JSON.stringify(value)}\n`, { flag: 'wx', mode: 0o600 });
      await rename(temporary, filename);
    } finally { await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
  }

  async candidates(workspaceId: string): Promise<IkasProductsSnapshot[]> {
    this.filename(workspaceId);
    const candidates: IkasProductsSnapshot[] = [];
    for (const run of this.repository.listRuns(workspaceId)) {
      for (const job of this.repository.listJobs(run.run_id)) {
        if (job.source_id !== 'ikas-products' || !job.accepted_artifact_id) continue;
        try { candidates.push(await this.verify(workspaceId, { run_id: run.run_id, job_id: job.job_id, artifact_id: job.accepted_artifact_id })); }
        catch { /* Invalid historical evidence cannot be activated. */ }
      }
    }
    return candidates;
  }

  observeExecution = async (runId: string): Promise<() => Promise<void>> => {
    const run = this.repository.getRun(runId);
    if (!run || !/^[a-zA-Z0-9_-]{1,160}$/u.test(runId)) throw new Error('Invalid import execution Run.');
    const filename = path.join(this.root, 'pending', `${runId}.json`);
    const jobs = this.repository.listJobs(runId);
    let pending: string[] = [];
    try {
      const stat = await lstat(filename);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16384
        || (await lstat(this.root)).isSymbolicLink() || (await lstat(path.dirname(filename))).isSymbolicLink()) throw new Error('Invalid import intent file.');
      const intent = JSON.parse(await readFile(filename, 'utf8'));
      if (intent.schema_version !== 1 || intent.workspace_id !== run.workspace_id || intent.run_id !== runId
        || !Array.isArray(intent.job_ids) || !intent.job_ids.every((id: unknown) => typeof id === 'string' && jobs.some(job =>
          job.job_id === id && job.source_id === 'ikas-products' && job.source_context.source_mode === 'FILE_IMPORT'))) throw new Error('Invalid import intent.');
      pending = intent.job_ids;
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    if (!['COMPLETED', 'COMPLETED_WITH_WARNINGS', 'FAILED', 'CANCELLED'].includes(run.run_status)) {
      const requested = jobs.filter(job => job.source_id === 'ikas-products' && job.accepted_artifact_id === null
        && job.source_context.source_mode === 'FILE_IMPORT').map(job => job.job_id);
      pending = [...new Set([...pending, ...requested])];
      if (pending.length) await this.writeManifest(filename, { schema_version: 1, workspace_id: run.workspace_id, run_id: runId, job_ids: pending });
    }
    return async () => {
      const finished = this.repository.getRun(runId);
      if (!finished || !pending.length) return;
      if (['FAILED', 'CANCELLED'].includes(finished.run_status)) { await unlink(filename); return; }
      if (!['COMPLETED', 'COMPLETED_WITH_WARNINGS'].includes(finished.run_status)) return;
      for (const job of this.repository.listJobs(runId)) {
        if (pending.includes(job.job_id) && job.accepted_artifact_id) {
          const selection = { run_id: runId, job_id: job.job_id, artifact_id: job.accepted_artifact_id };
          const snapshot = await this.verify(finished.workspace_id, selection);
          const current = await this.active(finished.workspace_id).catch((): IkasProductsSnapshot | null => null);
          if (!current || Date.parse(current.imported_at) <= Date.parse(snapshot.imported_at)) await this.activate(finished.workspace_id, selection);
        }
      }
      await unlink(filename);
    };
  };
}
