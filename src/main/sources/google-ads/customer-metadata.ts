import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import type { CollectingDataSourceModule, CollectionValidationContext, CollectionValidationDecision,
  CollectionValidator, SourceCollectionContext, SourceCollectionResult } from '../../../shared/collection';
import type { JobPlan } from '../../../shared/run-job';
import type { SourceCapabilities, SourceReadinessResult } from '../../../shared/source';
import type { ApiRequester } from '../google-api/api-helpers';
import { mapGoogleApiCollectionError } from '../google-api/google-api-error';

export const GOOGLE_ADS_CUSTOMER_METADATA_SOURCE_ID = 'google-ads-customer-metadata';
export const GOOGLE_ADS_CUSTOMER_METADATA_DATASET = 'CUSTOMER_METADATA';
export const GOOGLE_ADS_CUSTOMER_METADATA_QUERY = 'SELECT customer.id, customer.time_zone FROM customer';

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const customerId = (value: unknown): string => {
  if (typeof value !== 'string' || !/^\d+$/u.test(value)) throw new Error('Explicit numeric advertiser identity is required.');
  return value;
};

export const requireGoogleAdsCustomerMetadataContext = (value: unknown) => {
  if (!record(value) || Object.keys(value).length !== 6
    || value.source_id !== GOOGLE_ADS_CUSTOMER_METADATA_SOURCE_ID || value.source_mode !== 'OFFICIAL_API'
    || value.dataset_type !== GOOGLE_ADS_CUSTOMER_METADATA_DATASET || value.resource_mode !== 'customer'
    || value.dataset_schema_version !== 1) throw new Error('Customer metadata requires its bounded official-API context.');
  return { source_id: GOOGLE_ADS_CUSTOMER_METADATA_SOURCE_ID, source_mode: 'OFFICIAL_API',
    dataset_type: GOOGLE_ADS_CUSTOMER_METADATA_DATASET, resource_mode: 'customer',
    customer_id: customerId(value.customer_id), dataset_schema_version: 1 };
};

export const createGoogleAdsCustomerMetadataJobPlan = (customer_id: string): JobPlan => ({
  source_id: GOOGLE_ADS_CUSTOMER_METADATA_SOURCE_ID, job_key: GOOGLE_ADS_CUSTOMER_METADATA_DATASET, query_group_id: null,
  source_context: requireGoogleAdsCustomerMetadataContext({ source_id: GOOGLE_ADS_CUSTOMER_METADATA_SOURCE_ID,
    source_mode: 'OFFICIAL_API', dataset_type: GOOGLE_ADS_CUSTOMER_METADATA_DATASET,
    resource_mode: 'customer', customer_id, dataset_schema_version: 1 }),
});

export const parseGoogleAdsCustomerMetadata = (bytes: Uint8Array, selected_customer_id: string) => {
  customerId(selected_customer_id);
  const body: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  if (!Array.isArray(body) || body.length === 0) throw new Error('Native customer SearchStream evidence is required.');
  const rows = body.flatMap((envelope: unknown): unknown[] => {
    if (!record(envelope) || !Array.isArray(envelope.results) || Object.hasOwn(envelope, 'error')) {
      throw new Error('Native customer SearchStream envelope is invalid.');
    }
    return envelope.results;
  });
  if (rows.length !== 1 || !record(rows[0]) || !record(rows[0].customer)) {
    throw new Error('Exactly one provider-observed customer is required.');
  }
  const customer = rows[0].customer;
  if (customer.id !== selected_customer_id
    || customer.resourceName !== undefined && customer.resourceName !== `customers/${selected_customer_id}`) {
    throw new Error('Observed customer identity must match the selected advertiser.');
  }
  const zone = customer.timeZone;
  // Fixed offsets and locale abbreviations are not provider IANA account names.
  if (typeof zone !== 'string' || !/^(?:UTC|GMT|[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+)$/u.test(zone)) {
    throw new Error('A provider-observed named IANA timezone is required.');
  }
  const canonical = new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone;
  return { customer_id: selected_customer_id, provider_time_zone: zone, time_zone: canonical };
};

export class GoogleAdsCustomerMetadataSource implements CollectingDataSourceModule {
  readonly id = GOOGLE_ADS_CUSTOMER_METADATA_SOURCE_ID;
  readonly name = 'Google Ads Customer Metadata';
  readonly sourceMode = 'OFFICIAL_API';
  readonly datasetTypes = [GOOGLE_ADS_CUSTOMER_METADATA_DATASET];
  constructor(private readonly customer: string, private readonly requester: ApiRequester) {}
  getCapabilities(): SourceCapabilities {
    return { requires_browser: false, requires_oauth: true, may_require_manual_login: true,
      supports_custom_date_range: false, supports_direct_export: false, supports_api: true, supports_resume: true, max_concurrency: 1 };
  }
  async checkReadiness(): Promise<SourceReadinessResult> {
    return { source_id: this.id, readiness_status: 'READY' as const, checked_at: new Date().toISOString(), message: null };
  }
  async collect(input: SourceCollectionContext): Promise<SourceCollectionResult> {
    let context;
    try {
      context = requireGoogleAdsCustomerMetadataContext(input.source_context);
      if (input.source_id !== this.id || input.job_key !== GOOGLE_ADS_CUSTOMER_METADATA_DATASET
        || context.customer_id !== this.customer) throw new Error('Customer metadata account or source changed.');
    } catch {
      return { result_type: 'FAILED', error_code: 'SOURCE_CONFIGURATION_INVALID', message: 'Customer metadata requires unchanged explicit advertiser scope.' };
    }
    try {
      const response = await this.requester({
        url: `https://googleads.googleapis.com/v25/customers/${context.customer_id}/googleAds:searchStream`,
        method: 'POST', body: { query: GOOGLE_ADS_CUSTOMER_METADATA_QUERY },
      });
      if (response.status !== 200 || !(response.raw_body instanceof Uint8Array)) throw new Error('Original successful response bytes are required.');
      return { result_type: 'ARTIFACT_PRODUCED', preferred_filename: 'google-ads-customer-metadata.json',
        media_type: 'application/json', bytes: response.raw_body,
        acquisition_metadata: { query: GOOGLE_ADS_CUSTOMER_METADATA_QUERY, response_status: response.status,
          response_received_at: new Date().toISOString() } };
    } catch (error) {
      const failure = mapGoogleApiCollectionError(error, 'GOOGLE_ADS_CUSTOMER_METADATA_FAILED', 'Google Ads customer metadata request failed.');
      const message = 'Google Ads customer metadata request failed.';
      return failure.result_type === 'MANUAL_ACTION_REQUIRED'
        ? { result_type: 'MANUAL_ACTION_REQUIRED', message }
        : { result_type: 'FAILED', error_code: failure.result_type === 'FAILED' ? failure.error_code : 'GOOGLE_ADS_CUSTOMER_METADATA_FAILED', message };
    }
  }
}

export class GoogleAdsCustomerMetadataValidator implements CollectionValidator {
  async validate(input: CollectionValidationContext): Promise<CollectionValidationDecision> {
    try {
      const context = requireGoogleAdsCustomerMetadataContext(input.source_context);
      if (input.job.source_id !== GOOGLE_ADS_CUSTOMER_METADATA_SOURCE_ID || input.artifact.source_id !== input.job.source_id
        || input.job.job_key !== GOOGLE_ADS_CUSTOMER_METADATA_DATASET || input.run.run_id !== input.job.run_id
        || input.artifact.run_id !== input.job.run_id || input.artifact.job_id !== input.job.job_id
        || input.attempt.job_id !== input.job.job_id
        || input.attempt.attempt_number !== input.artifact.attempt_number
        || !isDeepStrictEqual(context, input.job.source_context)) throw new Error('Invalid metadata lineage.');
      const acquisition = input.acquisition_metadata;
      if (acquisition?.query !== GOOGLE_ADS_CUSTOMER_METADATA_QUERY || acquisition.response_status !== 200
        || typeof acquisition.response_received_at !== 'string'
        || !Number.isFinite(Date.parse(acquisition.response_received_at))) throw new Error('Missing collection receipt.');
      const bytes = await readFile(input.absolute_path);
      if (bytes.length !== input.artifact.byte_size || createHash('sha256').update(bytes).digest('hex') !== input.artifact.sha256) {
        throw new Error('Invalid metadata byte integrity.');
      }
      parseGoogleAdsCustomerMetadata(bytes, context.customer_id);
      return { validation_status: 'VALID', checks_total: 4, checks_passed: 4, checks_warning: 0, checks_failed: 0, findings: [] };
    } catch {
      return { validation_status: 'INVALID_SCHEMA', checks_total: 1, checks_passed: 0, checks_warning: 0, checks_failed: 1,
        findings: [{ check_id: 'ADS_CUSTOMER_METADATA', severity: 'ERROR', passed: false,
          message: 'Customer metadata requires verified collection lineage, exact advertiser identity and one valid provider timezone.',
          expected: 'Original official customer metadata evidence with matching identity and named IANA timezone', actual: 'Missing, invalid or conflicting metadata evidence' }] };
    }
  }
}
