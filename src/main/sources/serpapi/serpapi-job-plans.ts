import type { JobPlan } from '../../../shared/run-job';
import {
  SERPAPI_CONTRACT_VERSION_V2,
  SERPAPI_SOURCE_ID,
  type SerpApiDevice,
  type SerpApiRequestableSection,
} from '../../../shared/serpapi';
import {
  createSerpApiJobContext,
  serpApiContextAsJson,
  SERPAPI_TASK_ID,
} from './serpapi-request';

export interface SerpApiJobPlanInput {
  job_key: string;
  query: string;
}

export const createSerpApiJobPlans = (
  entries: readonly SerpApiJobPlanInput[],
  snapshotDate: string,
): JobPlan[] => {
  const jobKeys = entries.map((entry) => entry.job_key);
  if (new Set(jobKeys).size !== jobKeys.length) {
    throw new Error('SerpApi Job keys must be unique.');
  }
  return entries.map((entry) => ({
    source_id: SERPAPI_SOURCE_ID,
    job_key: entry.job_key,
    query_group_id: null as null,
    source_context: serpApiContextAsJson(createSerpApiJobContext({
      task_id: SERPAPI_TASK_ID,
      source_id: SERPAPI_SOURCE_ID,
      source_mode: 'THIRD_PARTY_API',
      dataset_type: 'GOOGLE_SERP',
      job_key: entry.job_key,
      query: entry.query,
      country_code: 'TR',
      language_code: 'tr',
      device: 'desktop',
      engine: 'google',
      organic_limit: 10,
      snapshot_date: snapshotDate,
    })),
  }));
};

export interface SerpApiV2JobPlanInput {
  queries: readonly { job_key: string; query: string; query_id: string }[];
  devices: readonly SerpApiDevice[];
  location?: string;
  requested_sections: readonly SerpApiRequestableSection[];
  optional_sections?: readonly SerpApiRequestableSection[];
}

// Version 2: one Job per query and device. Device is always explicit; desktop is never a mobile default.
export const createSerpApiV2JobPlans = (
  input: SerpApiV2JobPlanInput,
  snapshotDate: string,
): JobPlan[] => {
  if (input.devices.length === 0
    || new Set(input.devices).size !== input.devices.length
    || input.devices.some((device) => device !== 'desktop' && device !== 'mobile')) {
    throw new Error('SerpApi devices must be a unique non-empty desktop or mobile selection.');
  }
  const queryIds = input.queries.map((entry) => entry.query_id);
  if (new Set(queryIds).size !== queryIds.length) throw new Error('SerpApi query IDs must be unique.');
  const plans: JobPlan[] = [];
  for (const entry of input.queries) {
    for (const device of input.devices) {
      const jobKey = `${entry.job_key}-${device}`;
      plans.push({
        source_id: SERPAPI_SOURCE_ID,
        job_key: jobKey,
        query_group_id: null as null,
        source_context: serpApiContextAsJson(createSerpApiJobContext({
          task_id: SERPAPI_TASK_ID,
          source_id: SERPAPI_SOURCE_ID,
          source_mode: 'THIRD_PARTY_API',
          dataset_type: 'GOOGLE_SERP',
          job_key: jobKey,
          query: entry.query,
          country_code: 'TR',
          language_code: 'tr',
          device,
          engine: 'google',
          organic_limit: 10,
          snapshot_date: snapshotDate,
          contract_version: SERPAPI_CONTRACT_VERSION_V2,
          query_id: entry.query_id,
          ...(input.location === undefined ? {} : { location: input.location }),
          num: 10,
          requested_sections: [...input.requested_sections],
          ...(input.optional_sections === undefined ? {} : { optional_sections: [...input.optional_sections] }),
        })),
      });
    }
  }
  return plans;
};
