export const SERPAPI_SOURCE_ID = 'serpapi';
export const SERPAPI_DATASET_TYPE = 'GOOGLE_SERP';
export const SERPAPI_ACQUISITION_MODE = 'THIRD_PARTY_API';
export const SERPAPI_TIMEOUT_MS = 300_000;

export interface SerpApiResponseAcquisition {
  response_received_at: string;
  response_received_at_origin: 'COLLECTOR_OBSERVED_RESPONSE_RECEIPT';
}

export interface SerpApiAcquisitionProvenance extends SerpApiResponseAcquisition {
  attempt_id: string;
  metadata_relative_path: string;
  metadata_sha256: string;
  metadata_byte_size: number;
}

export interface SerpApiDraftInspectionContext {
  acquisition?: SerpApiAcquisitionProvenance;
  evaluated_at?: string;
  reference_origin?: 'DRAFT_CREATED_AT' | 'EXPLICIT_DRAFT_EVALUATION' | 'PACKAGE_CREATED_AT';
}

export interface SerpApiFreshnessEvaluation {
  evaluated_at: string | null;
  reference_origin: 'DRAFT_CREATED_AT' | 'EXPLICIT_DRAFT_EVALUATION' | 'PACKAGE_CREATED_AT' | null;
  acquisition: SerpApiAcquisitionProvenance | null;
  capture_date: string | null;
  age_ms: number | null;
  maximum_age_ms: number;
  status: 'FRESH' | 'STALE' | 'FUTURE' | 'ACQUISITION_MISSING' | 'INVALID_ACQUISITION' | 'INVALID_REFERENCE';
}

export type SerpApiDevice = 'desktop' | 'mobile';

// Contract version 2 is opt-in: legacy contexts (no contract_version) keep their exact accepted request and normalization.
export const SERPAPI_CONTRACT_VERSION_V2 = 2 as const;

// Every section a version-2 configuration may request. A request naming a section outside the normalized subset is refused, never trimmed.
export const SERPAPI_REQUESTABLE_SECTIONS = [
  'ORGANIC_TOP10',
  'ORGANIC_DATES',
  'PAA',
  'RELATED_SEARCHES',
  'ANSWER_BOX',
  'AI_OVERVIEW',
  'VIDEO',
  'IMAGE',
  'SHOPPING',
  'LOCAL',
  'PAID_ADS',
  'OTHER_SERP_FEATURES',
  'RAW_METADATA',
] as const;
export type SerpApiRequestableSection = (typeof SERPAPI_REQUESTABLE_SECTIONS)[number];

// Sections the normalizer derives from verified official provider schemas. A required section outside this list is refused.
export const SERPAPI_NORMALIZED_SECTIONS = [
  'ORGANIC_TOP10',
  'PAA',
  'RELATED_SEARCHES',
  'RAW_METADATA',
  'ANSWER_BOX',
  'AI_OVERVIEW',
  'VIDEO',
  'IMAGE',
  'PAID_ADS',
] as const;
export type SerpApiNormalizedSection = (typeof SERPAPI_NORMALIZED_SECTIONS)[number];

export interface SerpApiRequestContext {
  query: string;
  country_code: 'TR';
  language_code: 'tr';
  device: SerpApiDevice;
  engine: 'google';
  organic_limit: 10;
  snapshot_date: string;
  // Version 2 only.
  contract_version?: typeof SERPAPI_CONTRACT_VERSION_V2;
  query_id?: string;
  location?: string;
  num?: 10;
  // Required: must all be normalized or the request is refused. Optional: preserved when returned, never blocking.
  requested_sections?: SerpApiRequestableSection[];
  optional_sections?: SerpApiRequestableSection[];
}

export type SerpApiResultType =
  | 'ORGANIC'
  | 'PAA'
  | 'RELATED_SEARCH'
  | 'PAID_AD'
  | 'ANSWER_BOX'
  | 'IMAGE'
  | 'VIDEO'
  | 'AI_OVERVIEW'
  | 'AI_OVERVIEW_REFERENCE';

// Per-section outcome. Each status is exclusive: raw-only evidence is never reported as normalized.
export type SerpApiSectionStatus =
  | 'NORMALIZED'
  | 'PARTIALLY_NORMALIZED'
  | 'RETURNED_RAW_ONLY'
  | 'EMPTY_OBSERVED'
  | 'DEFERRED_NOT_FETCHED'
  | 'NOT_RETURNED';

export interface SerpApiNormalizedRow {
  query: string;
  position: number | null;
  title: string | null;
  url: string | null;
  domain: string | null;
  snippet: string | null;
  paa: string | null;
  result_type: SerpApiResultType;
  // Version 2 rows only: provider-returned date text, or null when the provider did not return one.
  date?: string | null;
  related_query?: string | null;
  // Version 2 rows only: documented fields for the row type; keys exist only when the provider returned them.
  attributes?: Record<string, unknown>;
}

export interface SerpApiParsedResponse {
  rows: SerpApiNormalizedRow[];
  organic_count: number;
  paa_count: number;
  // Version 2 only.
  section_observations?: Record<string, SerpApiSectionStatus>;
  observed_context: {
    query: string | null;
    country_code: string | null;
    language_code: string | null;
    device: string | null;
    engine: string | null;
  };
}
