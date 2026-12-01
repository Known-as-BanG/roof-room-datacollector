import type { JsonObject } from '../../../shared/run-job';
import {
  SERPAPI_ACQUISITION_MODE,
  SERPAPI_CONTRACT_VERSION_V2,
  SERPAPI_DATASET_TYPE,
  SERPAPI_NORMALIZED_SECTIONS,
  SERPAPI_REQUESTABLE_SECTIONS,
  SERPAPI_SOURCE_ID,
  type SerpApiRequestableSection,
  type SerpApiRequestContext,
} from '../../../shared/serpapi';

export const SERPAPI_TASK_ID = 'serpapi-serp-snapshot';

export interface SerpApiJobContext extends SerpApiRequestContext {
  task_id: typeof SERPAPI_TASK_ID;
  source_id: typeof SERPAPI_SOURCE_ID;
  source_mode: typeof SERPAPI_ACQUISITION_MODE;
  dataset_type: typeof SERPAPI_DATASET_TYPE;
  job_key: string;
}

const CONTEXT_KEYS = new Set([
  'task_id',
  'source_id',
  'source_mode',
  'dataset_type',
  'job_key',
  'query',
  'country_code',
  'language_code',
  'device',
  'engine',
  'organic_limit',
  'snapshot_date',
  'contract_version',
  'query_id',
  'location',
  'num',
  'requested_sections',
  'optional_sections',
]);

// Version-2-only keys: their presence is a contract-version-2 request, so legacy contexts must not carry them.
const VERSION_2_ONLY_KEYS = ['contract_version', 'query_id', 'location', 'num', 'requested_sections', 'optional_sections'] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isIsoDate = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year
    && parsed.getUTCMonth() === month - 1
    && parsed.getUTCDate() === day;
};

export const requireSerpApiJobContext = (
  value: unknown,
  expectedJobKey?: string,
): SerpApiJobContext => {
  if (!isRecord(value)) throw new Error('SerpApi source_context is required.');
  if (Object.keys(value).some((key) => !CONTEXT_KEYS.has(key))) {
    throw new Error('SerpApi source_context contains unsupported fields.');
  }
  if (value.task_id !== SERPAPI_TASK_ID) throw new Error('SerpApi task identity is invalid.');
  if (value.source_id !== SERPAPI_SOURCE_ID) throw new Error('SerpApi source identity is invalid.');
  if (value.source_mode !== SERPAPI_ACQUISITION_MODE) throw new Error('SerpApi acquisition mode is invalid.');
  if (value.dataset_type !== SERPAPI_DATASET_TYPE) throw new Error('SerpApi dataset identity is invalid.');
  if (typeof value.job_key !== 'string' || !/^[A-Za-z0-9]+(?:[._-][A-Za-z0-9]+)*$/u.test(value.job_key)) {
    throw new Error('SerpApi Job key is invalid.');
  }
  if (expectedJobKey !== undefined && value.job_key !== expectedJobKey) {
    throw new Error('SerpApi Job key does not match persisted Job identity.');
  }
  if (
    typeof value.query !== 'string'
    || value.query.length === 0
    || value.query.length > 512
    || value.query !== value.query.trim()
  ) {
    throw new Error('SerpApi query is invalid.');
  }
  if (
    value.country_code !== 'TR'
    || value.language_code !== 'tr'
    || value.engine !== 'google'
    || value.organic_limit !== 10
  ) {
    throw new Error('SerpApi request scope does not match the locked contract.');
  }
  if (value.contract_version === undefined) {
    // Legacy contract: accepted Jobs keep exactly the desktop request and normalization they were collected with.
    if (value.device !== 'desktop' || VERSION_2_ONLY_KEYS.some((key) => value[key] !== undefined)) {
      throw new Error('SerpApi request scope does not match the locked contract.');
    }
  } else {
    requireVersion2Scope(value);
  }
  if (!isIsoDate(value.snapshot_date)) throw new Error('SerpApi snapshot date is invalid.');
  return value as unknown as SerpApiJobContext;
};

const requireVersion2Scope = (value: Record<string, unknown>): void => {
  if (value.contract_version !== SERPAPI_CONTRACT_VERSION_V2) throw new Error('SerpApi contract version is unsupported.');
  // Device is explicit for every version-2 request: there is no desktop default for mobile.
  if (value.device !== 'desktop' && value.device !== 'mobile') {
    throw new Error('SerpApi device must be explicitly desktop or mobile.');
  }
  if (value.num !== 10) throw new Error('SerpApi num must be 10.');
  if (typeof value.query_id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u.test(value.query_id)) {
    throw new Error('SerpApi query_id is invalid.');
  }
  if (value.location !== undefined && (
    typeof value.location !== 'string'
    || value.location.length === 0
    || value.location.length > 128
    || value.location !== value.location.trim()
    || /[\u0000-\u001f]/u.test(value.location)
  )) {
    throw new Error('SerpApi location is invalid.');
  }
  const sections = value.requested_sections;
  if (!Array.isArray(sections) || sections.length === 0
    || sections.some((section) => !(SERPAPI_REQUESTABLE_SECTIONS as readonly string[]).includes(section as string))
    || new Set(sections).size !== sections.length) {
    throw new Error('SerpApi requested sections are invalid.');
  }
  const unsupported = (sections as SerpApiRequestableSection[])
    .filter((section) => !(SERPAPI_NORMALIZED_SECTIONS as readonly string[]).includes(section));
  if (unsupported.length > 0) {
    // Refused rather than trimmed: a required section this contract cannot normalize blocks the request by name.
    throw new Error(`SerpApi requested sections cannot be normalized by this contract: ${unsupported.join(', ')}.`);
  }
  const optional = value.optional_sections;
  if (optional !== undefined) {
    if (!Array.isArray(optional)
      || optional.some((section) => !(SERPAPI_REQUESTABLE_SECTIONS as readonly string[]).includes(section as string))
      || new Set(optional).size !== optional.length
      || optional.some((section) => (sections as string[]).includes(section as string))) {
      throw new Error('SerpApi optional sections are invalid.');
    }
  }
};

export const createSerpApiJobContext = (
  input: unknown,
): SerpApiJobContext => requireSerpApiJobContext(input);

export const serpApiContextAsJson = (
  context: SerpApiJobContext,
): JsonObject => ({ ...context });
