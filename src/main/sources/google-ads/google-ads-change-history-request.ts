import type { JsonObject } from '../../../shared/run-job';
import type { readAcceptedGoogleAdsCustomerMetadata } from './customer-metadata-evidence';
import {
  GOOGLE_ADS_CHANGE_HISTORY_DATASET_TYPES,
  GOOGLE_ADS_CHANGE_HISTORY_SOURCE_ID,
  type GoogleAdsChangeHistoryDatasetType,
} from '../../../shared/google-ads-change-history';

export interface GoogleAdsChangeHistoryJobContext {
  source_id: typeof GOOGLE_ADS_CHANGE_HISTORY_SOURCE_ID;
  dataset_type: GoogleAdsChangeHistoryDatasetType;
  customer_id: string;
  requested_date_start: string;
  requested_date_end: string;
  time_zone: string;
  metadata_evidence: JsonObject[];
  dataset_schema_version: 1;
}

export const GOOGLE_ADS_CHANGE_HISTORY_LIMIT = 10000;

const ISO_DATE_PATTERN =
  /^\d{4}-\d{2}-\d{2}$/u;

const requireDatasetType = (
  value: unknown,
): GoogleAdsChangeHistoryDatasetType => {
  if (
    typeof value !== 'string'
    || !GOOGLE_ADS_CHANGE_HISTORY_DATASET_TYPES.includes(
      value as GoogleAdsChangeHistoryDatasetType,
    )
  ) {
    throw new Error(
      'Google Ads Change History dataset type is unsupported.',
    );
  }

  return value as GoogleAdsChangeHistoryDatasetType;
};

const requireCustomerId = (
  value: unknown,
): string => {
  if (
    typeof value !== 'string'
    || !/^\d+$/u.test(value)
  ) {
    throw new Error(
      'Google Ads Change History customer ID must contain digits only.',
    );
  }

  return value;
};

const requireDate = (
  value: unknown,
  field: string,
): string => {
  if (
    typeof value !== 'string'
    || !ISO_DATE_PATTERN.test(value)
    || !Number.isFinite(Date.parse(`${value}T00:00:00Z`))
    || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value
  ) {
    throw new Error(
      `Google Ads Change History ${field} must use YYYY-MM-DD.`,
    );
  }

  return value;
};

const shiftDate = (value: string, days: number): string => {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

const requirePeriod = (input: GoogleAdsChangeHistoryQueryDateRange): void => {
  const start = requireDate(input.requested_date_start, 'requested_date_start');
  const end = requireDate(input.requested_date_end, 'requested_date_end');
  if (start > end || end >= shiftDate(start, 30)) {
    throw new Error('Change History requires an ordered period of at most 30 account-calendar days.');
  }
};

const accountDate = (now: Date, timeZone: unknown): string => {
  if (typeof timeZone !== 'string' || !timeZone || !Number.isFinite(now.getTime())) {
    throw new Error('Change History requires a verified advertiser timezone and valid clock.');
  }
  const parts = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    calendar: 'iso8601', numberingSystem: 'latn' }).formatToParts(now);
  const value = (type: string): string => parts.find(part => part.type === type)!.value;
  return `${value('year')}-${value('month')}-${value('day')}`;
};

export const assertGoogleAdsChangeHistoryPeriod = (
  input: GoogleAdsChangeHistoryQueryDateRange & { time_zone: string }, now: Date,
): void => {
  requirePeriod(input);
  const today = accountDate(now, input.time_zone);
  if (input.requested_date_start < oldestCompleteDate(now, input.time_zone) || input.requested_date_end > today) {
    throw new Error('Change History frozen dates are outside the provider\'s past 30 days; Review again before Start.');
  }
};

// The cutoff day's midnight is already outside retention; use its following account day, including across DST.
const oldestCompleteDate = (now: Date, timeZone: string): string =>
  shiftDate(accountDate(new Date(now.getTime() - 30 * 86_400_000), timeZone), 1);

export const resolveGoogleAdsChangeHistoryConfiguration = (
  config: Record<string, unknown>, now: Date,
  evidence: Awaited<ReturnType<typeof readAcceptedGoogleAdsCustomerMetadata>>[],
): JsonObject => {
  const customerId = requireCustomerId(config.customer_id);
  if (['jobs', 'time_zone', 'metadata_evidence', 'reference_date'].some(key => config[key] !== undefined)
    || evidence.length === 0 || evidence.some(item => item.customer_id !== customerId || item.validation_status !== 'VALID')
    || new Set(evidence.map(item => item.time_zone)).size !== 1) {
    throw new Error('Change History requires consistent verified ACCEPTED customer metadata and unmodified Review inputs.');
  }
  const timeZone = evidence[0].time_zone;
  const referenceDate = accountDate(now, timeZone);
  if (config.date_policy !== undefined && config.date_policy !== 'TODAY_MINUS_30_TO_YESTERDAY'
    || config.date_policy === 'TODAY_MINUS_30_TO_YESTERDAY'
      && [config.requested_date_start, config.requested_date_end].some(value => value !== undefined && value !== null)) {
    throw new Error('Change History date policy is unsupported.');
  }
  const range = config.date_policy === 'TODAY_MINUS_30_TO_YESTERDAY'
    ? { requested_date_start: oldestCompleteDate(now, timeZone), requested_date_end: shiftDate(referenceDate, -1) }
    : { requested_date_start: requireDate(config.requested_date_start, 'requested_date_start'),
      requested_date_end: requireDate(config.requested_date_end, 'requested_date_end') };
  const context = createGoogleAdsChangeHistoryJobContext({ ...range, source_id: GOOGLE_ADS_CHANGE_HISTORY_SOURCE_ID,
    dataset_type: config.dataset_type, customer_id: customerId, time_zone: timeZone, metadata_evidence: evidence, dataset_schema_version: 1 });
  assertGoogleAdsChangeHistoryPeriod(context, now);
  return { ...config as JsonObject, ...(config.date_policy === undefined ? {} : { date_policy: 'EXPLICIT' }),
    ...context, reference_date: referenceDate, jobs: [{ ...context }] };
};

export const createGoogleAdsChangeHistoryJobContext = (
  value: unknown,
): GoogleAdsChangeHistoryJobContext => {
  if (
    typeof value !== 'object'
    || value === null
    || Array.isArray(value)
  ) {
    throw new Error(
      'Google Ads Change History Job context must be an object.',
    );
  }

  const context =
    value as Record<string, unknown>;

  if (
    context.source_id
      !== GOOGLE_ADS_CHANGE_HISTORY_SOURCE_ID
  ) {
    throw new Error(
      'Google Ads Change History source identity is invalid.',
    );
  }

  const datasetType =
    requireDatasetType(context.dataset_type);

  const start =
    requireDate(
      context.requested_date_start,
      'requested_date_start',
    );

  const end =
    requireDate(
      context.requested_date_end,
      'requested_date_end',
    );

  if (start > end) {
    throw new Error(
      'Google Ads Change History date range is reversed.',
    );
  }

  requirePeriod({ requested_date_start: start, requested_date_end: end });
  accountDate(new Date(0), context.time_zone);
  if (!Array.isArray(context.metadata_evidence) || context.metadata_evidence.length === 0
    || context.metadata_evidence.some(item => typeof item !== 'object' || item === null
      || item.customer_id !== context.customer_id || item.time_zone !== context.time_zone || item.validation_status !== 'VALID')) {
    throw new Error('Change History requires frozen verified advertiser timezone metadata.');
  }

  if (context.dataset_schema_version !== 1) {
    throw new Error(
      'Google Ads Change History schema version is unsupported.',
    );
  }

  return {
    source_id:
      GOOGLE_ADS_CHANGE_HISTORY_SOURCE_ID,
    dataset_type:
      datasetType,
    customer_id:
      requireCustomerId(context.customer_id),
    requested_date_start: start,
    requested_date_end: end,
    time_zone: context.time_zone as string,
    metadata_evidence: structuredClone(context.metadata_evidence) as JsonObject[],
    dataset_schema_version: 1,
  };
};

export const googleAdsChangeHistoryContextAsJson = (
  context: GoogleAdsChangeHistoryJobContext,
): JsonObject => ({ ...context });


export interface GoogleAdsChangeHistoryQueryDateRange {
  requested_date_start: string;
  requested_date_end: string;
}

export const buildGoogleAdsChangeHistoryQuery = (
  input: GoogleAdsChangeHistoryQueryDateRange,
): string => {
  requirePeriod(input);
  return [
    'SELECT',
    'change_event.change_date_time,',
    'change_event.user_email,',
    'change_event.client_type,',
    'change_event.change_resource_type,',
    'change_event.change_resource_name,',
    'change_event.resource_change_operation',
    'FROM change_event',
    `WHERE change_event.change_date_time >= '${input.requested_date_start}'`,
    // Explicit next-day exclusion includes the entire reviewed end day, including fractional seconds.
    `AND change_event.change_date_time < '${shiftDate(input.requested_date_end, 1)}'`,
    `LIMIT ${GOOGLE_ADS_CHANGE_HISTORY_LIMIT}`,
  ].join(' ');
};

import type { ApiRequester } from '../google-api/api-helpers';
import { createGoogleAdsApiResponseError } from './google-ads-api-error';

export const requestGoogleAdsChangeHistoryRaw = async (
  input: {
    customer_id: string;
    query: string;
  },
  requester: ApiRequester,
): Promise<{
  body: unknown;
  raw_bytes: Uint8Array;
  acquisition_metadata: JsonObject;
}> => {
  const response = await requester({
    url:
      `https://googleads.googleapis.com/v25/customers/${input.customer_id}/googleAds:searchStream`,
    method: 'POST',
    body: {
      query: input.query,
    },
    return_non_success_response: true,
  });

  const providerError = response.status < 200 || response.status >= 300
    ? createGoogleAdsApiResponseError(response) : undefined;
  // An unavailable native error body must never become reconstructed raw evidence.
  if (providerError && response.raw_body === undefined) throw providerError;
  const requestId = typeof response.request_id === 'string'
    && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(response.request_id) ? response.request_id : undefined;

  return {
    body: response.body,
    raw_bytes:
      response.raw_body
      ?? new TextEncoder().encode(
        JSON.stringify(response.body),
      ),
    acquisition_metadata: {
      http_status: response.status,
      ...(requestId === undefined ? {} : { request_id: requestId }),
      api_version: 'v25',
      query: input.query,
      raw_body_origin: response.raw_body === undefined ? 'SERIALIZED_PARSED_RESPONSE' : 'PROVIDER_RESPONSE_BYTES',
      ...(providerError ? { provider_error_code: providerError.error_code, provider_error_message: providerError.message } : {}),
    },
  };
};
