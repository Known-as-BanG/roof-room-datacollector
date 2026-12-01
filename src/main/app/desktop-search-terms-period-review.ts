import type { JsonObject } from '../../shared/run-job';
import type { AdsCustomerMetadataEvidence } from '../sources/google-ads/growth-search-terms-planning';
import { buildSearchTermPerformanceQuery } from '../sources/google-ads/search-terms-request';
import { createGoogleAdsReportingJobContext, googleAdsReportingContextAsJson } from '../sources/google-ads/search-reporting-request';
import { reportingAdvertiserDate } from './desktop-ads-search-reporting-review';
import { explicitInclusiveRange } from './desktop-action-conversions-review';

export const SEARCH_TERMS_PERIOD_TASK_ID = 'google-ads-search-terms-period';

// One explicit inclusive SEARCH_TERMS Job. Rows for a day not yet complete in the advertiser time zone are labelled at export, never dropped or replaced.
export const resolveSearchTermsPeriodReview = (
  workspaceId: string, config: Record<string, unknown>, customerId: string, at: Date,
  evidence: AdsCustomerMetadataEvidence[],
): JsonObject => {
  if (!Number.isFinite(at.getTime()) || config.included !== true || config.task_id !== SEARCH_TERMS_PERIOD_TASK_ID
    || Object.keys(config).some(key => !['included', 'task_id', 'requested_date_start', 'requested_date_end'].includes(key))) {
    throw new Error('Search Terms explicit period requires an unsaved task with only explicit inclusive dates; Review again.');
  }
  if (evidence.length === 0 || evidence.some(item => item.workspace_id !== workspaceId
    || item.customer_id !== customerId || item.validation_status !== 'VALID')
    || new Set(evidence.map(item => item.time_zone)).size !== 1) {
    throw new Error('Search Terms explicit period requires consistent ACCEPTED metadata for the connected advertiser in this Workspace.');
  }
  const timeZone = evidence[0].time_zone;
  if (typeof timeZone !== 'string' || timeZone.length === 0) throw new Error('ACCEPTED advertiser timezone is missing; Review again.');
  const range = explicitInclusiveRange(config.requested_date_start, config.requested_date_end);
  const reference = reportingAdvertiserDate(at, timeZone);
  const context = createGoogleAdsReportingJobContext({
    dataset_type: 'SEARCH_TERMS', customer_id: customerId, requested_date_start: range.start, requested_date_end: range.end,
    dataset_schema_version: 2, period_time_zone: timeZone,
  });
  return {
    included: true, task_id: SEARCH_TERMS_PERIOD_TASK_ID, customer_id: customerId,
    time_zone: timeZone, reference_date: reference,
    requested_date_start: range.start, requested_date_end: range.end,
    // The requested period stays PENDING_FINAL_DAY while its end day is not complete in the advertiser time zone.
    period_status_at_review: range.end >= reference ? 'PENDING_FINAL_DAY' : 'FINAL',
    dataset_schema_version: 2,
    period_metadata_evidence: structuredClone(evidence) as unknown as JsonObject[],
    datasets: ['SEARCH_TERMS'], jobs: [googleAdsReportingContextAsJson(context)],
    review_queries: [{ job_key: 'SEARCH_TERMS', query: buildSearchTermPerformanceQuery(context) }],
  };
};
