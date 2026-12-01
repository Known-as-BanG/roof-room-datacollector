import { GOOGLE_ADS_SIX_REPORTS_WINDOWS, isGoogleAdsSixReportsTask } from '../../desktop-task-catalog';
import type { JsonObject } from '../../shared/run-job';
import { resolveDesktopDatePolicy } from '../../shared/desktop-run-resolution';
import type { AdsCustomerMetadataEvidence } from '../sources/google-ads/growth-search-terms-planning';
import { GOOGLE_ADS_SEARCH_REPORTING_DATASET_DESCRIPTORS } from '../sources/google-ads/search-reporting-source';
import { createGoogleAdsReportingJobContext, googleAdsReportingContextAsJson } from '../sources/google-ads/search-reporting-request';

export const reportingAdvertiserDate = (at: Date, timeZone: string): string => {
  const parts = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    calendar: 'iso8601', numberingSystem: 'latn' }).formatToParts(at);
  const value = (type: string): string => parts.find(part => part.type === type)!.value;
  return `${value('year')}-${value('month')}-${value('day')}`;
};

const shiftDateOnly = (date: string, days: number): string => {
  const shifted = new Date(`${date}T00:00:00Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
};

export const resolveSixReportReview = (
  workspaceId: string, config: Record<string, unknown>, customerId: string, at: Date,
  evidence: AdsCustomerMetadataEvidence[],
): JsonObject => {
  if (config.included !== true || !isGoogleAdsSixReportsTask(config.task_id)
    || Object.keys(config).some(key => !['included', 'task_id'].includes(key))) {
    throw new Error('Six SEARCH reports require a fixed unsaved window task without supplied account, dates or Jobs; Review again.');
  }
  const window = GOOGLE_ADS_SIX_REPORTS_WINDOWS[config.task_id as string];
  if (evidence.length === 0 || evidence.some(item => item.workspace_id !== workspaceId
    || item.customer_id !== customerId || item.validation_status !== 'VALID')
    || new Set(evidence.map(item => item.time_zone)).size !== 1) {
    throw new Error('Six SEARCH reports require consistent ACCEPTED metadata for the connected advertiser in this Workspace.');
  }
  const timeZone = evidence[0].time_zone;
  if (typeof timeZone !== 'string' || timeZone.length === 0) throw new Error('ACCEPTED advertiser timezone is missing; Review again.');
  const baseRange = resolveDesktopDatePolicy(window.date_policy, reportingAdvertiserDate(at, timeZone));
  const range = window.previous_period_days === 0 ? baseRange : {
    ...baseRange,
    requested_date_start: shiftDateOnly(baseRange.requested_date_start, -window.previous_period_days),
    requested_date_end: shiftDateOnly(baseRange.requested_date_end, -window.previous_period_days),
  };
  const contexts = GOOGLE_ADS_SEARCH_REPORTING_DATASET_DESCRIPTORS.map(descriptor => createGoogleAdsReportingJobContext({
    dataset_type: descriptor.dataset_type, customer_id: customerId,
    requested_date_start: range.requested_date_start, requested_date_end: range.requested_date_end, dataset_schema_version: 2,
  }));
  return { included: true, task_id: config.task_id as string, customer_id: customerId,
    time_zone: timeZone, reference_date: range.reference_date,
    requested_date_start: range.requested_date_start, requested_date_end: range.requested_date_end,
    dataset_schema_version: 2, metadata_evidence: structuredClone(evidence) as unknown as JsonObject[],
    datasets: contexts.map(context => context.dataset_type), jobs: contexts.map(googleAdsReportingContextAsJson),
    review_queries: GOOGLE_ADS_SEARCH_REPORTING_DATASET_DESCRIPTORS.map((descriptor, index) => ({
      job_key: descriptor.dataset_type, query: descriptor.buildQuery(contexts[index]),
    })),
  };
};
