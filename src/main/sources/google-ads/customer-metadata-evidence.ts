import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import type { ProductionDataPackageLoader } from '../../export/production-data-package-loader';
import type { StateRepository } from '../../storage/state-repository';
import { GOOGLE_ADS_CUSTOMER_METADATA_SOURCE_ID, parseGoogleAdsCustomerMetadata,
  requireGoogleAdsCustomerMetadataContext } from './customer-metadata';

export const readAcceptedGoogleAdsCustomerMetadata = async (
  reference: { workspace_id: string; customer_id: string; run_id: string; job_id: string; artifact_id: string },
  dependencies: {
    repository: Pick<StateRepository, 'getRun' | 'listJobs' | 'listAttempts' | 'getArtifact' | 'getValidationSummary'>;
    loader: Pick<ProductionDataPackageLoader, 'readAcceptedJobArtifact'>;
  },
) => {
  const { repository, loader } = dependencies;
  const snapshot = () => {
    const run = repository.getRun(reference.run_id);
    const job = repository.listJobs(reference.run_id).find((item) => item.job_id === reference.job_id);
    const artifact = repository.getArtifact(reference.artifact_id);
    if (!run || run.workspace_id !== reference.workspace_id || !job || job.run_id !== run.run_id
      || job.source_id !== GOOGLE_ADS_CUSTOMER_METADATA_SOURCE_ID || job.execution_status !== 'COMPLETED'
      || job.validation_status !== 'VALID' || job.accepted_artifact_id !== reference.artifact_id
      || !artifact || artifact.run_id !== run.run_id || artifact.job_id !== job.job_id
      || artifact.source_id !== job.source_id || artifact.artifact_state !== 'ACCEPTED'
      || artifact.artifact_kind !== 'RAW_SOURCE_FILE') throw new Error('Customer metadata is not accepted Workspace evidence.');
    const context = requireGoogleAdsCustomerMetadataContext(job.source_context);
    if (context.customer_id !== reference.customer_id || job.job_key !== context.dataset_type) throw new Error('Customer metadata account scope differs.');
    const attempts = repository.listAttempts(job.job_id).filter((item) => item.attempt_number === artifact.attempt_number);
    const attempt = attempts[0];
    const validation = attempt?.validation_id ? repository.getValidationSummary(attempt.validation_id) : null;
    if (attempts.length !== 1 || attempt.job_id !== job.job_id || attempt.execution_status !== 'COMPLETED'
      || attempt.candidate_artifact_id !== artifact.artifact_id || !validation
      || validation.run_id !== run.run_id || validation.job_id !== job.job_id || validation.artifact_id !== artifact.artifact_id
      || validation.validation_status !== 'VALID' || validation.checks_failed !== 0) throw new Error('Customer metadata validation/Attempt lineage is invalid.');
    return structuredClone({ workspace_id: run.workspace_id, job, artifact, attempt, validation });
  };
  const before = snapshot();
  const loaded = await loader.readAcceptedJobArtifact(reference.run_id, reference.job_id);
  if (!isDeepStrictEqual(loaded.artifact, before.artifact) || !isDeepStrictEqual(loaded.requested_context, before.job.source_context)
    || loaded.bytes.length !== before.artifact.byte_size
    || createHash('sha256').update(loaded.bytes).digest('hex') !== before.artifact.sha256) throw new Error('Customer metadata integrity changed.');
  const metadata = parseGoogleAdsCustomerMetadata(loaded.bytes, reference.customer_id);
  if (!isDeepStrictEqual(before, snapshot())) throw new Error('Customer metadata evidence changed while resolving.');
  return { evidence_version: 1 as const, ...reference, source_id: GOOGLE_ADS_CUSTOMER_METADATA_SOURCE_ID,
    dataset_type: 'CUSTOMER_METADATA' as const, source_mode: 'OFFICIAL_API' as const,
    attempt_id: before.attempt.attempt_id, validation_id: before.validation.validation_id,
    validation_status: 'VALID' as const, artifact_sha256: before.artifact.sha256!,
    artifact_byte_size: before.artifact.byte_size, acquired_at: before.artifact.created_at, ...metadata };
};
