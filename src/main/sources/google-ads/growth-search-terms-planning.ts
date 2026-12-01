import { isDeepStrictEqual } from 'node:util';
import type { StateRepository } from '../../storage/state-repository';
import type { ProductionDataPackageLoader } from '../../export/production-data-package-loader';
import type { JsonObject } from '../../../shared/run-job';
import { resolveDesktopDatePolicy } from '../../../shared/desktop-run-resolution';
import { GOOGLE_ADS_CUSTOMER_METADATA_SOURCE_ID } from './customer-metadata';
import { readAcceptedGoogleAdsCustomerMetadata } from './customer-metadata-evidence';
import { createSearchTermsJobContext, requireSearchTermsCustomerId } from './search-terms-request';

export const GROWTH_SEARCH_TERMS_TASKS = [
  { task_id: 'google-ads-search-terms-7-days', date_policy: 'TODAY_MINUS_7_TO_YESTERDAY' },
  { task_id: 'google-ads-search-terms-30-days', date_policy: 'TODAY_MINUS_30_TO_YESTERDAY' },
] as const;

export type AdsCustomerMetadataEvidence = Awaited<ReturnType<typeof readAcceptedGoogleAdsCustomerMetadata>>;
export class GrowthSearchTermsPlanningError extends Error {}

export const resolveGrowthAdsCustomerId = (selected: unknown, connected: unknown): string => {
  const normalize = (value: unknown): string => {
    if (typeof value !== 'string' || ![10, 12].includes(value.length)
      || !/^(?:[0-9]{10}|[0-9]{3}-[0-9]{3}-[0-9]{4})$/u.test(value)) {
      throw new GrowthSearchTermsPlanningError('Growth Ads account must be a ten-digit or 3-3-4 formatted customer ID.');
    }
    return value.replace(/-/gu, '');
  };
  const customerId = normalize(connected);
  // Preserve existing connected-account hydration for unset targets; never replace an explicit mismatch.
  if (selected !== undefined && selected !== null && normalize(selected) !== customerId) {
    throw new GrowthSearchTermsPlanningError('Selected Growth Ads account does not match the Workspace connection.');
  }
  return customerId;
};

export const isGrowthSearchTermsConfiguration = (config: Record<string, unknown>): boolean =>
  config.tasks !== undefined || config.metadata_evidence !== undefined;

export const readGrowthSearchTermsMetadata = async (
  selection: { workspace_id: string; customer_id: string },
  dependencies: { repository: Pick<StateRepository, 'listRuns' | 'listJobs' | 'getRun' | 'listAttempts' | 'getArtifact' | 'getValidationSummary'>;
    loader: Pick<ProductionDataPackageLoader, 'readAcceptedJobArtifact'> },
): Promise<AdsCustomerMetadataEvidence[]> => {
  requireSearchTermsCustomerId(selection.customer_id);
  const listReferences = () => dependencies.repository.listRuns(selection.workspace_id)
    .flatMap(run => dependencies.repository.listJobs(run.run_id))
    .filter(job => job.source_id === GOOGLE_ADS_CUSTOMER_METADATA_SOURCE_ID
      && job.source_context.customer_id === selection.customer_id && job.accepted_artifact_id !== null)
    .map(job => ({ ...selection, run_id: job.run_id, job_id: job.job_id, artifact_id: job.accepted_artifact_id! }))
    .sort((a, b) => a.artifact_id.localeCompare(b.artifact_id));
  const references = listReferences();
  if (references.length === 0) throw new GrowthSearchTermsPlanningError('No ACCEPTED customer metadata exists for the selected advertiser in this Workspace.');
  let evidence: AdsCustomerMetadataEvidence[];
  try { evidence = await Promise.all(references.map(reference => readAcceptedGoogleAdsCustomerMetadata(reference, dependencies))); }
  catch { throw new GrowthSearchTermsPlanningError('Accepted customer metadata failed identity, validation or raw integrity verification.'); }
  if (!isDeepStrictEqual(references, listReferences())) throw new GrowthSearchTermsPlanningError('Accepted customer metadata changed during Review; Review again.');
  if (new Set(evidence.map(item => item.time_zone)).size !== 1) {
    throw new GrowthSearchTermsPlanningError('Accepted customer metadata has conflicting account timezones; Review is blocked.');
  }
  // Freeze every qualifying reference: never choose the latest conflicting observation.
  return evidence;
};

export const resolveGrowthSearchTermsConfiguration = (
  config: Record<string, unknown>, resolvedAt: Date, evidence: AdsCustomerMetadataEvidence[],
): JsonObject => {
  if (!Number.isFinite(resolvedAt.getTime())) throw new GrowthSearchTermsPlanningError('Growth Review requires a valid resolution date.');
  const customerId = requireSearchTermsCustomerId(config.customer_id, config.jobs);
  if (!isDeepStrictEqual(config.tasks, GROWTH_SEARCH_TERMS_TASKS)
    || ['task_id', 'date_mode', 'date_policy', 'requested_date_start', 'requested_date_end', 'jobs', 'metadata_evidence', 'time_zone']
      .some(key => config[key] !== undefined)) {
    throw new GrowthSearchTermsPlanningError('Growth Search Terms requires exactly the approved 7-day and 30-day tasks without supplied dates or Jobs.');
  }
  if (evidence.length === 0 || evidence.some(item => item.customer_id !== customerId || item.validation_status !== 'VALID')) {
    throw new GrowthSearchTermsPlanningError('Verified ACCEPTED metadata must match the explicitly selected advertiser.');
  }
  if (new Set(evidence.map(item => item.time_zone)).size !== 1) {
    throw new GrowthSearchTermsPlanningError('Accepted customer metadata has conflicting account timezones; Review is blocked.');
  }
  const timeZone = evidence[0].time_zone;
  const parts = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    calendar: 'iso8601', numberingSystem: 'latn' }).formatToParts(resolvedAt);
  const value = (type: string): string => parts.find(part => part.type === type)!.value;
  const referenceDate = `${value('year')}-${value('month')}-${value('day')}`;
  const frozenEvidence = structuredClone(evidence) as unknown as JsonObject[];
  return { ...config as JsonObject, reference_date: referenceDate, time_zone: timeZone, metadata_evidence: frozenEvidence,
    jobs: GROWTH_SEARCH_TERMS_TASKS.map(task => ({
      ...createSearchTermsJobContext(resolveDesktopDatePolicy(task.date_policy, referenceDate), customerId),
      window_task_id: task.task_id, time_zone: timeZone, metadata_evidence: frozenEvidence,
    })) };
};
