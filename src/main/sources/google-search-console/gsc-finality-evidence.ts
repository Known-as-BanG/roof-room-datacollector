import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { StateRepository } from '../../storage/state-repository';
import type { ProductionDataPackageLoader } from '../../export/production-data-package-loader';
import { GSC_FINALITY_DISCOVERY_TASK, parseGscDiscovery, type GscFinalityEvidence } from './gsc-finality-discovery';

export const readAcceptedGscFinality = async (selection: { workspace_id: string; site_url: string }, dependencies: {
  repository: Pick<StateRepository, 'listRuns' | 'getRun' | 'listJobs' | 'listAttempts' | 'getArtifact' | 'getValidationSummary'>;
  loader: Pick<ProductionDataPackageLoader, 'readAcceptedJobArtifact'>;
}): Promise<GscFinalityEvidence[]> => {
  const { repository, loader } = dependencies;
  const references = () => repository.listRuns(selection.workspace_id).flatMap(run => repository.listJobs(run.run_id))
    .filter(job => job.source_id === 'google-search-console-query-page' && job.job_key === GSC_FINALITY_DISCOVERY_TASK
      && job.source_context.site_url === selection.site_url && job.accepted_artifact_id !== null)
    .map(job => ({ run_id: job.run_id, job_id: job.job_id, artifact_id: job.accepted_artifact_id! })).sort((a, b) => a.artifact_id.localeCompare(b.artifact_id));
  const refs = references(); const results: GscFinalityEvidence[] = [];
  let latestReceipt = ''; let inconclusiveReceipt = '';
  for (const ref of refs) {
    const snapshot = () => {
      const run = repository.getRun(ref.run_id);
      const job = repository.listJobs(ref.run_id).find(j => j.job_id === ref.job_id);
      const artifact = repository.getArtifact(ref.artifact_id);
      if (!run || run.workspace_id !== selection.workspace_id || !job || job.source_id !== 'google-search-console-query-page'
        || job.job_key !== GSC_FINALITY_DISCOVERY_TASK || job.source_context.task_id !== GSC_FINALITY_DISCOVERY_TASK
        || job.source_context.site_url !== selection.site_url || job.execution_status !== 'COMPLETED'
        || !['VALID', 'LOW_DATA'].includes(job.validation_status) || job.accepted_artifact_id !== ref.artifact_id
        || !artifact || (artifact.artifact_state !== 'ACCEPTED'
          && !(job.validation_status === 'LOW_DATA' && artifact.artifact_state === 'ACCEPTED_WITH_WARNING')) || artifact.artifact_kind !== 'RAW_SOURCE_FILE'
        || artifact.job_id !== job.job_id || artifact.run_id !== job.run_id || artifact.source_id !== job.source_id) throw new Error('GSC discovery is not accepted Workspace evidence.');
      const attempts = repository.listAttempts(job.job_id).filter(a => a.attempt_number === artifact.attempt_number);
      const attempt = attempts[0]; const validation = attempt?.validation_id ? repository.getValidationSummary(attempt.validation_id) : null;
      if (attempts.length !== 1 || attempt.execution_status !== 'COMPLETED' || attempt.candidate_artifact_id !== artifact.artifact_id || !validation
        || validation.run_id !== run.run_id || validation.job_id !== job.job_id || validation.artifact_id !== artifact.artifact_id
        || validation.validation_status !== job.validation_status || validation.checks_failed !== 0) throw new Error('GSC discovery Attempt/Validation lineage differs.');
      return structuredClone({ job, artifact, attempt, validation });
    };
    const before = snapshot();
    const loaded = await loader.readAcceptedJobArtifact(ref.run_id, ref.job_id);
    if (!isDeepStrictEqual(before.artifact, loaded.artifact) || !isDeepStrictEqual(before.job.source_context, loaded.requested_context)
      || loaded.bytes.length !== before.artifact.byte_size || createHash('sha256').update(loaded.bytes).digest('hex') !== before.artifact.sha256) throw new Error('GSC discovery integrity differs.');
    const parsed = parseGscDiscovery(JSON.parse(new TextDecoder().decode(loaded.bytes)), before.job.source_context);
    latestReceipt = latestReceipt > parsed.response_received_at ? latestReceipt : parsed.response_received_at;
    if (parsed.first_incomplete_date === undefined) inconclusiveReceipt = inconclusiveReceipt > parsed.response_received_at ? inconclusiveReceipt : parsed.response_received_at;
    if (!isDeepStrictEqual(before, snapshot())) throw new Error('GSC discovery changed while reading.');
    // Retain accepted inconclusive native evidence, but never promote it to a cutoff.
    if (parsed.first_incomplete_date !== undefined && before.validation.validation_status === 'VALID') results.push({
      evidence_version: 1, ...selection, ...ref, search_type: 'web', country_filter: 'TUR',
      attempt_id: before.attempt.attempt_id, validation_id: before.validation.validation_id, validation_status: 'VALID',
      artifact_sha256: before.artifact.sha256!, artifact_byte_size: before.artifact.byte_size,
      request_start_date: String(parsed.request.start_date), request_end_date: String(parsed.request.end_date),
      first_incomplete_date: parsed.first_incomplete_date, response_received_at: parsed.response_received_at,
    });
  }
  if (!isDeepStrictEqual(refs, references())) throw new Error('GSC discovery selection changed while reading.');
  return inconclusiveReceipt === latestReceipt ? [] : results.filter(item => item.response_received_at === latestReceipt);
};
