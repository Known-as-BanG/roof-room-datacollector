import type { JsonObject } from '../../../shared/run-job';
import {
  ALL_GOOGLE_ADS_SEARCH_REPORTING_DATASET_TYPES,
  GOOGLE_ADS_SEARCH_REPORTING_RESOURCE_MODE_BY_DATASET,
  GOOGLE_ADS_SEARCH_REPORTING_SOURCE_ID,
  type GoogleAdsSearchReportingDatasetType,
  type GoogleAdsActionWindowId,
  type GoogleAdsSearchReportingJobContext,
} from '../../../shared/google-ads-search-reporting';
import type { ApiRequester } from '../google-api/api-helpers';
import { createGoogleAdsApiResponseError } from './google-ads-api-error';

export interface CreateGoogleAdsReportingJobContextInput {
  dataset_type: GoogleAdsSearchReportingDatasetType;
  customer_id: string;
  requested_date_start: string;
  requested_date_end: string;
  dataset_schema_version?: 2 | 3 | 4;
  action_resources?: string[];
  date_basis?: 'INTERACTION_DATE' | 'CONVERSION_DATE';
  window_id?: GoogleAdsActionWindowId;
  time_zone?: string;
  period_time_zone?: string;
}

const CONTEXT_KEYS = new Set([
  'action_resources', 'date_basis', 'window_id', 'time_zone', 'period_time_zone',
  'source_id',
  'dataset_type',
  'resource_mode',
  'campaign_type',
  'customer_id',
  'requested_date_start',
  'requested_date_end',
  'dataset_schema_version',
]);

const isRecord = (value: unknown): value is Record<string, unknown> => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
);

const requireIsoDate = (value: unknown): string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) {
    throw new Error('Google Ads reporting requires absolute calendar dates.');
  }
  const [year, month, day] = value.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year
    || parsed.getUTCMonth() !== month - 1
    || parsed.getUTCDate() !== day
  ) {
    throw new Error('Google Ads reporting requires valid calendar dates.');
  }
  return value;
};

const requireDatasetType = (value: unknown): GoogleAdsSearchReportingDatasetType => {
  if (
    typeof value !== 'string'
    || !(ALL_GOOGLE_ADS_SEARCH_REPORTING_DATASET_TYPES as readonly string[]).includes(value)
  ) {
    throw new Error('Google Ads reporting dataset type is unsupported.');
  }
  return value as GoogleAdsSearchReportingDatasetType;
};

const requireCustomerId = (value: unknown): string => {
  if (typeof value !== 'string' || !/^\d+$/u.test(value)) {
    throw new Error('Google Ads reporting customer ID must contain digits only.');
  }
  return value;
};

export const requireGoogleAdsReportingJobContext = (
  value: unknown,
  expectedCustomerId?: string,
): GoogleAdsSearchReportingJobContext => {
  if (!isRecord(value)) {
    throw new Error('Google Ads reporting source_context is required.');
  }
  if (Object.keys(value).some((key) => !CONTEXT_KEYS.has(key))) {
    throw new Error('Google Ads reporting source_context contains unsupported fields.');
  }
  if (value.source_id !== GOOGLE_ADS_SEARCH_REPORTING_SOURCE_ID) {
    throw new Error('Google Ads reporting source identity is invalid.');
  }
  const datasetType = requireDatasetType(value.dataset_type);
  const resourceMode = GOOGLE_ADS_SEARCH_REPORTING_RESOURCE_MODE_BY_DATASET[datasetType];
  if (value.resource_mode !== resourceMode) {
    throw new Error('Google Ads reporting resource mode does not match the dataset.');
  }
  if (value.campaign_type !== 'SEARCH') {
    throw new Error('Google Ads reporting supports SEARCH campaigns only.');
  }
  const customerId = requireCustomerId(value.customer_id);
  if (expectedCustomerId !== undefined && customerId !== expectedCustomerId) {
    throw new Error('Google Ads reporting customer ID does not match the configured connection.');
  }
  const requestedDateStart = requireIsoDate(value.requested_date_start);
  const requestedDateEnd = requireIsoDate(value.requested_date_end);
  if (requestedDateStart > requestedDateEnd) {
    throw new Error('Google Ads reporting date range is reversed.');
  }
  if (
    value.dataset_schema_version !== 1
    && value.dataset_schema_version !== 2
    && value.dataset_schema_version !== 3
    && value.dataset_schema_version !== 4
  ) {
    throw new Error('Google Ads reporting dataset schema version is unsupported.');
  }
  if (value.dataset_schema_version === 3 && ![
    'CAMPAIGN_PERFORMANCE', 'AD_GROUP_PERFORMANCE', 'KEYWORD_PERFORMANCE',
  ].includes(datasetType)) {
    throw new Error('Google Ads conversion-date schema v3 does not support this dataset.');
  }

  const isAction = datasetType.startsWith('ACTION_CONVERSIONS_');
  if (isAction !== (value.dataset_schema_version === 4)) {
    throw new Error('Google Ads action conversion datasets require schema v4 exclusively.');
  }
  const base = {
    source_id: GOOGLE_ADS_SEARCH_REPORTING_SOURCE_ID,
    dataset_type: datasetType,
    resource_mode: resourceMode,
    campaign_type: 'SEARCH',
    customer_id: customerId,
    requested_date_start: requestedDateStart,
    requested_date_end: requestedDateEnd,
    dataset_schema_version: value.dataset_schema_version,
  } as GoogleAdsSearchReportingJobContext;
  if (value.dataset_schema_version === 4) {
    if (!Array.isArray(value.action_resources) || value.action_resources.length === 0
      || new Set(value.action_resources).size !== value.action_resources.length
      || value.action_resources.some((resource) => typeof resource !== 'string'
        || !new RegExp(`^customers/${customerId}/conversionActions/[0-9]+$`, 'u').test(resource))) {
      throw new Error('Google Ads action resources must be unique exact resources from the Job customer.');
    }
    if (value.date_basis !== 'INTERACTION_DATE' && value.date_basis !== 'CONVERSION_DATE') throw new Error('Google Ads action date basis is invalid.');
    if (!['W7', 'W30', 'WP30', 'EXPLICIT'].includes(String(value.window_id))) throw new Error('Google Ads action window is invalid.');
    if (typeof value.time_zone !== 'string' || !value.time_zone.trim()) throw new Error('Google Ads action time zone is required.');
    try { new Intl.DateTimeFormat('en', { timeZone: value.time_zone }); } catch { throw new Error('Google Ads action time zone is invalid.'); }
    return Object.freeze({ ...base, dataset_schema_version: 4,
      action_resources: Object.freeze([...value.action_resources]) as unknown as string[],
      date_basis: value.date_basis, window_id: value.window_id as GoogleAdsActionWindowId, time_zone: value.time_zone } as GoogleAdsSearchReportingJobContext);
  }
  if (['action_resources', 'date_basis', 'window_id', 'time_zone'].some(key => key in value)) throw new Error('Legacy Google Ads context cannot contain action fields.');
  if (value.period_time_zone !== undefined) {
    // Period-only completed-day classification for the SEARCH_TERMS explicit period task.
    if (value.dataset_schema_version !== 2 || datasetType !== 'SEARCH_TERMS' || typeof value.period_time_zone !== 'string' || !value.period_time_zone.trim()) {
      throw new Error('Google Ads period time zone is supported only for SEARCH_TERMS explicit periods.');
    }
    try { new Intl.DateTimeFormat('en', { timeZone: value.period_time_zone }); } catch { throw new Error('Google Ads period time zone is invalid.'); }
    return Object.freeze({ ...base, period_time_zone: value.period_time_zone } as GoogleAdsSearchReportingJobContext);
  }
  return Object.freeze(base);
};

export const createGoogleAdsReportingJobContext = (
  input: CreateGoogleAdsReportingJobContextInput,
): GoogleAdsSearchReportingJobContext => requireGoogleAdsReportingJobContext({
  source_id: GOOGLE_ADS_SEARCH_REPORTING_SOURCE_ID,
  dataset_type: input.dataset_type,
  resource_mode: GOOGLE_ADS_SEARCH_REPORTING_RESOURCE_MODE_BY_DATASET[input.dataset_type],
  campaign_type: 'SEARCH',
  customer_id: input.customer_id,
  requested_date_start: input.requested_date_start,
  requested_date_end: input.requested_date_end,
  dataset_schema_version: input.dataset_schema_version ?? 2,
  ...(input.dataset_schema_version === 4 ? { action_resources: input.action_resources,
    date_basis: input.date_basis, window_id: input.window_id, time_zone: input.time_zone } : {}),
  ...(input.period_time_zone !== undefined ? { period_time_zone: input.period_time_zone } : {}),
});

export const googleAdsReportingContextAsJson = (
  context: GoogleAdsSearchReportingJobContext,
): JsonObject => ({ ...context });

export const requestGoogleAdsSearchReportingRaw = async (
  input: { customer_id: string; query: string; preserve_http_error?: boolean },
  requester: ApiRequester,
): Promise<{ body: unknown; raw_bytes: Uint8Array; acquisition_metadata?: JsonObject }> => {
  const response = await requester({
    url: `https://googleads.googleapis.com/v25/customers/${input.customer_id}/googleAds:searchStream`,
    method: 'POST',
    body: { query: input.query },
    return_non_success_response: true,
  });
  // Collector-observed receipt time of this provider response; distinct from the later artifact creation time.
  const receipt = { response_received_at: new Date().toISOString(), response_received_at_origin: 'COLLECTOR_OBSERVED_RESPONSE_RECEIPT' };
  const acquisitionMetadata = input.preserve_http_error ? {
    query: input.query, api_version: 'v25', http_status: response.status,
  } : undefined;
  if (response.status < 200 || response.status >= 300) {
    const error = createGoogleAdsApiResponseError(response);
    if (!input.preserve_http_error) throw error;
    // Only explicit query compatibility errors establish UNSUPPORTED; other failures retain their category.
    const unsupported = /GoogleAdsFailure\.QueryError\.(PROHIBITED_SEGMENT_WITH_METRIC_IN_SELECT_OR_WHERE_CLAUSE|PROHIBITED_SEGMENT_IN_SELECT_OR_WHERE_CLAUSE|PROHIBITED_FIELD_OR_SEGMENT_WITH_METRIC|PROHIBITED_METRIC_IN_SELECT_OR_WHERE_CLAUSE|PROHIBITED_FIELD_COMBINATION_IN_SELECT_CLAUSE|PROHIBITED_RESOURCE_TYPE_IN_SELECT_CLAUSE|UNRECOGNIZED_FIELD)\b/u.test(error.message);
    return { body: response.body, raw_bytes: response.raw_body ?? new TextEncoder().encode(JSON.stringify(response.body)),
      acquisition_metadata: { ...acquisitionMetadata, ...receipt, provider_error_code: error.error_code,
        provider_failure_category: unsupported ? 'UNSUPPORTED' : 'HTTP_ERROR' } };

  }
  return {
    body: response.body,
    acquisition_metadata: { ...acquisitionMetadata, ...receipt },
    raw_bytes: response.raw_body
      ?? new TextEncoder().encode(JSON.stringify(response.body)),
  };
};

export { googleAdsReportingJobKey } from './action-conversions';
