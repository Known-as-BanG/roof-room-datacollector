import type { JsonObject } from '../../../shared/run-job';
import type { DesktopMultiSourceRepository } from '../../../shared/desktop-multisource';
import type { ArtifactRecord } from '../../../shared/artifact';
import { CURRENT_ORDERS_SOURCE_ID, CURRENT_ORDERS_TASK_ID } from '../../../shared/current-orders-csv';
import { requireAbsoluteFileImportPath } from '../file-import/file-import-evidence';

export const createCurrentOrdersContext = (value: Record<string, unknown>): JsonObject => {
  if (
    value.task_id !== CURRENT_ORDERS_TASK_ID
    || (value.source_id !== undefined && value.source_id !== CURRENT_ORDERS_SOURCE_ID)
    || (value.source_mode !== undefined && value.source_mode !== 'FILE_IMPORT')
    || (value.file_path !== undefined) === (value.accepted_import_artifact_id !== undefined)
  ) throw new Error('Orders require exactly one selected CSV or accepted import reference.');
  const identity = { task_id: CURRENT_ORDERS_TASK_ID, source_id: CURRENT_ORDERS_SOURCE_ID, source_mode: 'FILE_IMPORT', dataset_type: 'ORDERS_CSV' };
  if (value.file_path !== undefined) {
    const evidence = value.file_evidence;
    if (evidence !== undefined && (typeof evidence !== 'object' || evidence === null
      || typeof (evidence as { sha256?: unknown }).sha256 !== 'string' || !/^[0-9a-f]{64}$/u.test((evidence as { sha256: string }).sha256)
      || !Number.isSafeInteger((evidence as { byte_size?: unknown }).byte_size) || (evidence as { byte_size: number }).byte_size < 0)) {
      throw new Error('Orders file evidence is invalid.');
    }
    // file_evidence (sha256 + byte size captured at Review) lets the source refuse a file that changed before execution.
    return { ...identity, file_path: requireAbsoluteFileImportPath(value.file_path),
      ...(evidence === undefined ? {} : { file_evidence: { sha256: (evidence as { sha256: string }).sha256, byte_size: (evidence as { byte_size: number }).byte_size } }) };
  }
  if (typeof value.accepted_import_artifact_id !== 'string' || !value.accepted_import_artifact_id.trim()) {
    throw new Error('Orders accepted import reference is invalid.');
  }
  return { ...identity, accepted_import_artifact_id: value.accepted_import_artifact_id };
};

export type OrdersEvidenceRepository = Pick<DesktopMultiSourceRepository, 'getArtifact' | 'getRun' | 'listJobs'>;

export const requireAcceptedOrdersImport = (
  repository: OrdersEvidenceRepository,
  workspaceId: string,
  artifactId: string,
): ArtifactRecord => {
  const artifact = repository.getArtifact(artifactId);
  const run = artifact && repository.getRun(artifact.run_id);
  const job = run && repository.listJobs(run.run_id).find((item) => item.job_id === artifact.job_id);
  if (
    !artifact || !run || run.workspace_id !== workspaceId || !job
    || job.run_id !== run.run_id || job.source_id !== CURRENT_ORDERS_SOURCE_ID
    || job.execution_status !== 'COMPLETED' || job.validation_status !== 'VALID'
    || job.accepted_artifact_id !== artifact.artifact_id
    || artifact.source_id !== CURRENT_ORDERS_SOURCE_ID || artifact.artifact_kind !== 'RAW_SOURCE_FILE'
    || artifact.artifact_state !== 'ACCEPTED' || artifact.sha256 === null
  ) throw new Error('Orders reference must identify an accepted orders import in this Workspace.');
  return artifact;
};

export const ordersImportProvenance = (artifact: ArtifactRecord): JsonObject => ({
  run_id: artifact.run_id,
  job_id: artifact.job_id,
  attempt_number: artifact.attempt_number,
  raw_artifact_id: artifact.artifact_id,
  filename: artifact.filename,
  byte_size: artifact.byte_size,
  sha256: artifact.sha256,
  acquired_at: artifact.created_at,
});
