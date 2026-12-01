import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { JsonObject } from '../../shared/run-job';
import type { ProductionDataPackageLoader } from '../export/production-data-package-loader';
import type { StateRepository } from '../storage/state-repository';
import { normalizeGoogleAdsConfigurationArtifact } from '../sources/google-ads/configuration-normalizer';
import { requireGoogleAdsConfigurationJobContext } from '../sources/google-ads/configuration-request';
import type { GoogleAdsConversionActionRow } from '../../shared/google-ads-configuration';
import { createGoogleAdsReportingJobContext, googleAdsReportingContextAsJson } from '../sources/google-ads/search-reporting-request';
import { buildActionConversionsQuery } from '../sources/google-ads/action-conversions';
import { reportingAdvertiserDate } from './desktop-ads-search-reporting-review';
import type { AdsCustomerMetadataEvidence } from '../sources/google-ads/growth-search-terms-planning';
import { resolveDesktopDatePolicy } from '../../shared/desktop-run-resolution';

export const ACTION_CONVERSIONS_TASK_ID = 'google-ads-action-conversions';
export interface AcceptedActionEvidence {
  workspace_id: string; customer_id: string; artifact_id: string; artifact_sha256: string;
  rows: GoogleAdsConversionActionRow[];
  run_id?: string; job_id?: string; attempt_id?: string; validation_id?: string;
}

export const readAcceptedActionEvidence = async (
  workspaceId: string, customerId: string, artifactId: string,
  repository: Pick<StateRepository, 'getArtifact' | 'getRun' | 'listJobs' | 'listAttempts' | 'getValidationSummary'>,
  loader: Pick<ProductionDataPackageLoader, 'readAcceptedJobArtifact'>,
): Promise<AcceptedActionEvidence> => {
  const snapshot = () => {
    const artifact = repository.getArtifact(artifactId);
    if (!artifact || artifact.artifact_id !== artifactId || artifact.artifact_kind !== 'RAW_SOURCE_FILE' || artifact.artifact_state !== 'ACCEPTED'
      || artifact.source_id !== 'google-ads-configuration') throw new Error('Select an ACCEPTED native Conversion Actions artifact.');
    const run = repository.getRun(artifact.run_id);
    const job = repository.listJobs(artifact.run_id).find(j => j.job_id === artifact.job_id);
    if (!run || run.run_id !== artifact.run_id || run.workspace_id !== workspaceId || !job || job.run_id !== run.run_id || job.accepted_artifact_id !== artifactId
      || job.source_id !== artifact.source_id || job.job_key !== 'CONVERSION_ACTIONS'
      || job.execution_status !== 'COMPLETED' || job.validation_status !== 'VALID') throw new Error('Conversion Actions evidence has foreign ownership or is not VALID.');
    const context = requireGoogleAdsConfigurationJobContext(job.source_context);
    if (context.dataset_type !== 'CONVERSION_ACTIONS' || context.customer_id !== customerId) throw new Error('Conversion Actions evidence belongs to a different account.');
    const attempts = repository.listAttempts(job.job_id).filter(a => a.attempt_number === artifact.attempt_number);
    const attempt = attempts[0];
    const validation = attempt?.validation_id ? repository.getValidationSummary(attempt.validation_id) : null;
    if (attempts.length !== 1 || attempt.job_id !== job.job_id || attempt.execution_status !== 'COMPLETED' || attempt.candidate_artifact_id !== artifactId
      || !validation || validation.validation_id !== attempt.validation_id || validation.artifact_id !== artifactId || validation.job_id !== job.job_id
      || validation.run_id !== run.run_id || validation.validation_status !== 'VALID' || validation.checks_failed !== 0) throw new Error('Conversion Actions accepted Attempt/validation lineage is invalid.');
    return structuredClone({ artifact, run, job, attempt, validation });
  };
  const before = snapshot();
  const loaded = await loader.readAcceptedJobArtifact(before.run.run_id, before.job.job_id);
  if (!isDeepStrictEqual(loaded.artifact, before.artifact) || !isDeepStrictEqual(loaded.requested_context, before.job.source_context)
    || loaded.bytes.length !== before.artifact.byte_size
    || createHash('sha256').update(loaded.bytes).digest('hex') !== before.artifact.sha256) throw new Error('Conversion Actions raw evidence integrity failed.');
  const rows = normalizeGoogleAdsConfigurationArtifact('CONVERSION_ACTIONS', JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(loaded.bytes))) as GoogleAdsConversionActionRow[];
  if (!rows.length || rows.some(row => !row.conversion_action_resource_name.startsWith(`customers/${customerId}/conversionActions/`))) throw new Error('Accepted action identities do not match the advertiser.');
  if (!isDeepStrictEqual(before, snapshot())) throw new Error('Accepted Conversion Actions evidence changed during Review.');
  return { workspace_id: workspaceId, customer_id: customerId, artifact_id: artifactId,
    artifact_sha256: before.artifact.sha256!, run_id: before.run.run_id, job_id: before.job.job_id,
    attempt_id: before.attempt.attempt_id, validation_id: before.validation.validation_id, rows };
};

const selection = <T extends string>(value: unknown, supported: readonly T[], label: string): T[] => {
  if (!Array.isArray(value) || value.length === 0 || value.some(v => !supported.includes(v))
    || new Set(value).size !== value.length) throw new Error(`Select supported unique ${label}.`);
  return supported.filter(v => value.includes(v));
};
const shift = (date: string, days: number): string => {
  const value = new Date(date + 'T00:00:00Z'); value.setUTCDate(value.getUTCDate() + days); return value.toISOString().slice(0, 10);
};
export const explicitInclusiveRange = (start: unknown, end: unknown): { start: string; end: string } => {
  const valid = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value)
    && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
  if (!valid(start) || !valid(end) || start > end) throw new Error('Explicit action period requires valid inclusive absolute dates in order.');
  return { start, end };
};

export const resolveActionConversionsReview = (
  workspaceId: string, config: Record<string, unknown>, customerId: string, at: Date,
  metadata: AdsCustomerMetadataEvidence[], actions: AcceptedActionEvidence,
): JsonObject => {
  if (!Number.isFinite(at.getTime()) || config.included !== true || config.task_id !== ACTION_CONVERSIONS_TASK_ID
    || config.customer_id !== customerId || config.action_artifact_id !== actions.artifact_id
    || Object.keys(config).some(k => !['included', 'task_id', 'customer_id', 'action_artifact_id', 'action_resources', 'grains', 'windows', 'date_bases', 'date_mode', 'requested_date_start', 'requested_date_end'].includes(k))) throw new Error('Action reporting requires explicit unsaved account, accepted artifact and selections without supplied dates or Jobs.');
  if (actions.workspace_id !== workspaceId || actions.customer_id !== customerId
    || !/^[a-f0-9]{64}$/u.test(actions.artifact_sha256)) throw new Error('Accepted action evidence belongs to a different scope or lacks integrity proof.');
  const resources = selection(config.action_resources, actions.rows.map(r => r.conversion_action_resource_name), 'action resources');
  const selectedRows = resources.map(resource => actions.rows.find(r => r.conversion_action_resource_name === resource)!);
  if (resources.some(r => !new RegExp(`^customers/${customerId}/conversionActions/[0-9]+$`, 'u').test(r))) throw new Error('Action resource account differs.');
  const grains = selection(config.grains, ['CAMPAIGN', 'AD_GROUP', 'KEYWORD'] as const, 'grains');
  const explicit = config.date_mode === 'EXPLICIT';
  if (config.date_mode !== undefined && !explicit) throw new Error('Action reporting date mode is unsupported.');
  if (explicit === (config.windows !== undefined)) throw new Error(explicit ? 'Explicit action periods cannot also select rolling windows.' : 'Select rolling windows or an explicit period.');
  if (!explicit && (config.requested_date_start !== undefined || config.requested_date_end !== undefined)) throw new Error('Rolling action windows cannot carry explicit dates.');
  const windows = explicit ? [] : selection(config.windows, ['W7', 'W30', 'WP30'] as const, 'windows');
  const explicitRange = explicit ? explicitInclusiveRange(config.requested_date_start, config.requested_date_end) : null;
  const bases = selection(config.date_bases, ['INTERACTION_DATE', 'CONVERSION_DATE'] as const, 'date bases');
  if (!metadata.length || metadata.some(m => m.workspace_id !== workspaceId || m.customer_id !== customerId || m.validation_status !== 'VALID')
    || new Set(metadata.map(m => m.time_zone)).size !== 1) throw new Error('Action reporting requires consistent ACCEPTED advertiser timezone evidence.');
  const timeZone = metadata[0].time_zone; const reference = reportingAdvertiserDate(at, timeZone);
  const explicitJobs = explicitRange === null ? [] : grains.flatMap(grain => bases.map(basis => createGoogleAdsReportingJobContext({
    dataset_type: `ACTION_CONVERSIONS_${grain}`, dataset_schema_version: 4, customer_id: customerId,
    requested_date_start: explicitRange.start, requested_date_end: explicitRange.end, action_resources: [...resources],
    window_id: 'EXPLICIT', date_basis: basis, time_zone: timeZone,
  })));
  const jobs = explicitRange !== null ? explicitJobs : windows.flatMap(window => {
    const range = resolveDesktopDatePolicy(window === 'W7' ? 'TODAY_MINUS_7_TO_YESTERDAY' : 'TODAY_MINUS_30_TO_YESTERDAY', reference);
    const start = window === 'WP30' ? shift(range.requested_date_start, -30) : range.requested_date_start;
    const end = window === 'WP30' ? shift(range.requested_date_end, -30) : range.requested_date_end;
    return grains.flatMap(grain => bases.map(basis => createGoogleAdsReportingJobContext({
      dataset_type: `ACTION_CONVERSIONS_${grain}`, dataset_schema_version: 4, customer_id: customerId,
      requested_date_start: start, requested_date_end: end, action_resources: [...resources], window_id: window, date_basis: basis, time_zone: timeZone,
    })));
  });
  return { ...config as JsonObject, reference_date: reference, time_zone: timeZone, dataset_schema_version: 4,
    customer_metadata_evidence: structuredClone(metadata) as unknown as JsonObject[],
    action_metadata_evidence: { ...structuredClone(actions), rows: structuredClone(selectedRows) } as unknown as JsonObject,
    jobs: jobs.map(googleAdsReportingContextAsJson),
    review_queries: jobs.map(j => ({ query: buildActionConversionsQuery(j), window_id: j.dataset_schema_version === 4 ? j.window_id : '', date_basis: j.dataset_schema_version === 4 ? j.date_basis : '' })),
    interpretation: 'Native conversion action categories do not establish confirmed commercial purchases. Actions remain separate; no cross-action sum or deduplication.' };
};
