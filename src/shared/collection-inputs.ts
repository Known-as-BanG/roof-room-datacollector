import type { JsonObject } from './run-job';
import {
  ACTION_CONVERSIONS_PRESET_TASK_ID,
  SEARCH_TERMS_PERIOD_PRESET_TASK_ID,
  createPresetTaskConfiguration,
  type PresetTaskContext,
  type PresetTaskTarget,
} from './preset-task-configuration';

// Collection-level inputs entered once and applied to each dataset that accepts them.
// Pure: the persisted preset shapes stay exactly what the controller already validates.

/** Comma- or line-separated text to unique, trimmed terms in entry order (first spelling wins). */
export const parseBulkTerms = (text: string): string[] => {
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const raw of text.split(/[,\r\n]+/u)) {
    const term = raw.trim().replace(/\s+/gu, ' ');
    const key = term.toLocaleLowerCase('tr-TR');
    if (term.length === 0 || seen.has(key)) continue;
    seen.add(key);
    terms.push(term);
  }
  return terms;
};

const TURKISH_ASCII: Record<string, string> = {
  ç: 'c', Ç: 'c', ğ: 'g', Ğ: 'g', ı: 'i', İ: 'i', ö: 'o', Ö: 'o', ş: 's', Ş: 's', ü: 'u', Ü: 'u',
};

/** ASCII slug usable as a SerpApi job_key or Keyword Planner group_id. */
export const toTermKey = (term: string): string => {
  const ascii = term
    .replace(/[çÇğĞıİöÖşŞüÜ]/gu, (letter) => TURKISH_ASCII[letter])
    .normalize('NFKD')
    .replace(/[̀-ͯ]/gu, '')
    .toLowerCase();
  const slug = ascii.replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, 60).replace(/-+$/u, '');
  return slug.length > 0 ? slug : 'term';
};

const uniqueKey = (base: string, used: Set<string>): string => {
  let key = base;
  for (let suffix = 2; used.has(key); suffix += 1) key = `${base}-${String(suffix)}`;
  used.add(key);
  return key;
};

/**
 * SerpApi queries for the terms. A query whose text is unchanged keeps its saved object (job_key, query_id).
 * Version-2 configurations need a query_id on every query: new ones reuse their generated job_key.
 */
export const toSerpApiQueries = (
  terms: readonly string[],
  existing: readonly JsonObject[],
  options: { withQueryId?: boolean } = {},
): JsonObject[] => {
  const saved = new Map<string, JsonObject & { job_key: string }>();
  for (const item of existing) {
    if (typeof item.query === 'string' && typeof item.job_key === 'string' && item.job_key.length > 0
      && !saved.has(item.query.trim())) saved.set(item.query.trim(), { ...item, job_key: item.job_key });
  }
  const used = new Set<string>();
  const kept = terms.map((term) => {
    const item = saved.get(term);
    if (item === undefined || used.has(item.job_key)) return null;
    used.add(item.job_key);
    return item;
  });
  return terms.map((term, index) => {
    const item = kept[index];
    if (item !== null) return { ...item, query: term };
    const jobKey = uniqueKey(toTermKey(term), used);
    const created: JsonObject = { job_key: jobKey, query: term };
    if (options.withQueryId === true) created.query_id = jobKey;
    return created;
  });
};

/** One Keyword Planner group holding the terms; keeps the saved ID/name of a single existing group. */
export const toKeywordPlannerGroups = (
  terms: readonly string[],
  existing: readonly JsonObject[],
): JsonObject[] => {
  if (terms.length === 0) return [];
  const first = existing.length === 1 ? existing[0] : {};
  const groupId = typeof first.group_id === 'string' && first.group_id.trim().length > 0 ? first.group_id : 'keywords';
  const groupName = typeof first.group_name === 'string' && first.group_name.trim().length > 0 ? first.group_name : 'Keywords';
  return [{ group_id: groupId, group_name: groupName, keywords: [...terms] }];
};

/** Dataset configuration with the collection date range, or null when the dataset uses its own fixed window. */
export const applyCollectionDateRange = (
  task: PresetTaskTarget,
  config: JsonObject,
  ctx: PresetTaskContext,
  start: string,
  end: string,
): JsonObject | null => {
  if (task.source_id === 'google-analytics-4') return { ...config, start_date: start, end_date: end };
  if (task.task_id === SEARCH_TERMS_PERIOD_PRESET_TASK_ID || task.task_id === 'google-ads-conversion-date-performance') {
    return { ...config, requested_date_start: start, requested_date_end: end };
  }
  if (task.source_id === 'google-ads-search-terms' || task.source_id === 'google-trends'
    || task.task_id === ACTION_CONVERSIONS_PRESET_TASK_ID) {
    return createPresetTaskConfiguration(task, ctx,
      { ...config, date_mode: 'EXPLICIT', requested_date_start: start, requested_date_end: end });
  }
  return null;
};

export type CollectionKeywordResult =
  | { status: 'APPLIED'; config: JsonObject }
  | { status: 'SKIPPED_MULTIPLE_GROUPS' }
  | { status: 'NOT_APPLICABLE' };

/** Dataset configuration with the collection keywords. Never collapses several Keyword Planner groups. */
export const applyCollectionKeywords = (
  task: PresetTaskTarget,
  config: JsonObject,
  terms: readonly string[],
): CollectionKeywordResult => {
  if (task.source_id === 'serpapi') {
    const existing = Array.isArray(config.queries) ? config.queries as JsonObject[] : [];
    return { status: 'APPLIED', config: { ...config,
      queries: toSerpApiQueries(terms, existing, { withQueryId: config.contract_version === 2 }) } };
  }
  if (task.source_id === 'google-keyword-planner') {
    const existing = Array.isArray(config.groups) ? config.groups as JsonObject[] : [];
    if (existing.length > 1) return { status: 'SKIPPED_MULTIPLE_GROUPS' };
    return { status: 'APPLIED', config: { ...config, groups: toKeywordPlannerGroups(terms, existing) } };
  }
  return { status: 'NOT_APPLICABLE' };
};

const isoDay = (date: Date): string => {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

/** Inclusive local-calendar range of `days` complete days ending yesterday. */
export const lastCompleteDays = (days: number, today: Date): { start: string; end: string } => {
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - (days - 1));
  return { start: isoDay(start), end: isoDay(end) };
};
