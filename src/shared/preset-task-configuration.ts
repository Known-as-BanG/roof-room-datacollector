import type { JsonObject } from './run-job';
import { isGoogleAdsSixReportsTask } from '../desktop-task-catalog';

// Preset-owned task inputs. Presets never read Tasks-form React state: every value is a persisted
// preset field or a default derived from Workspace connections and the shared query configuration.
// The same validator runs in the renderer (editor/New Preset) and in the controller (every Review/Start).

export interface PresetTaskTarget {
  task_id: string;
  source_id: string;
  date_policy?: string | null;
}

export interface PresetTaskContext {
  connections: ReadonlyArray<{ source_id: string; customer_id?: string | null; site_url?: string | null }>;
  // null = shared query configuration unavailable to this caller; membership is then not checked here.
  query_group_ids: readonly string[] | null;
}

export interface PresetExecutionBlocker {
  task_id: string;
  source_id: string;
  reason: string;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/u;
const ACTION_GRAINS = ['CAMPAIGN', 'AD_GROUP', 'KEYWORD'];
const ACTION_DATE_BASES = ['INTERACTION_DATE', 'CONVERSION_DATE'];
const ACTION_WINDOWS = ['W7', 'W30', 'WP30'];

// Contract: these Reviews are single-source (controller rejects multi-source Review). Presets must honour that too.
export const ACTION_CONVERSIONS_PRESET_TASK_ID = 'google-ads-action-conversions';
export const SEARCH_TERMS_PERIOD_PRESET_TASK_ID = 'google-ads-search-terms-period';
export const isSingleSourcePresetTask = (taskId: string): boolean =>
  taskId === ACTION_CONVERSIONS_PRESET_TASK_ID || taskId === SEARCH_TERMS_PERIOD_PRESET_TASK_ID || isGoogleAdsSixReportsTask(taskId);

export const isValidPresetDateRange = (start: unknown, end: unknown): boolean =>
  typeof start === 'string' && typeof end === 'string'
  && ISO_DAY.test(start) && ISO_DAY.test(end) && start <= end;

const asObject = (value: unknown): JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as JsonObject : {};

const nonEmptyArray = (value: unknown): value is unknown[] => Array.isArray(value) && value.length > 0;
const isSubset = (value: unknown, allowed: string[]): boolean =>
  nonEmptyArray(value) && new Set(value).size === value.length && value.every((item) => typeof item === 'string' && allowed.includes(item));

const connectionFor = (ctx: PresetTaskContext, sourceId: string) =>
  ctx.connections.find((connection) => connection.source_id === sourceId);

const explicitDates = (saved: JsonObject): JsonObject => ({ date_mode: 'EXPLICIT',
  requested_date_start: saved.requested_date_start ?? '', requested_date_end: saved.requested_date_end ?? '' });

/** Default preset configuration for a task being included. Preserves saved inputs when the task identity matches. */
export const createPresetTaskConfiguration = (
  task: PresetTaskTarget,
  ctx: PresetTaskContext,
  existing: unknown,
): JsonObject => {
  const saved = asObject(existing);
  const kept = saved.task_id === task.task_id ? saved : {};
  const base: JsonObject = { included: true, task_id: task.task_id };

  if (task.source_id === 'google-ads-search-reporting') {
    if (isGoogleAdsSixReportsTask(task.task_id)) return base;
    if (task.task_id === ACTION_CONVERSIONS_PRESET_TASK_ID) {
      const reporting = { customer_id: connectionFor(ctx, task.source_id)?.customer_id ?? null };
      const resources = Array.isArray(kept.action_resources) ? kept.action_resources : [];
      const grains = Array.isArray(kept.grains) ? kept.grains : [];
      const dateBases = Array.isArray(kept.date_bases) ? kept.date_bases : [];
      const mode = kept.date_mode === 'EXPLICIT'
        ? explicitDates(kept) : { windows: Array.isArray(kept.windows) ? kept.windows : [] };
      return { ...base, ...reporting, action_artifact_id: kept.action_artifact_id ?? '', action_resources: resources,
        grains, date_bases: dateBases, ...mode };
    }
    if (task.task_id === SEARCH_TERMS_PERIOD_PRESET_TASK_ID || task.task_id === 'google-ads-conversion-date-performance') {
      return { ...base, requested_date_start: kept.requested_date_start ?? '', requested_date_end: kept.requested_date_end ?? '' };
    }
    return base;
  }
  if (task.source_id === 'google-ads-configuration') {
    return { ...base, customer_id: connectionFor(ctx, task.source_id)?.customer_id ?? null,
      datasets: Array.isArray(kept.datasets) ? kept.datasets : [] };
  }
  if (task.source_id === 'google-ads-search-terms') {
    const customer = { customer_id: connectionFor(ctx, task.source_id)?.customer_id ?? null };
    return kept.date_mode === 'EXPLICIT'
      ? { ...base, ...customer, ...explicitDates(kept) }
      : { ...base, date_policy: task.date_policy ?? null, ...customer };
  }
  if (task.source_id === 'google-search-console-query-page') {
    return { ...base, site_url: connectionFor(ctx, task.source_id)?.site_url ?? null, date_policy: task.date_policy ?? null };
  }
  if (task.source_id === 'google-trends') {
    const groups = { query_group_ids: Array.isArray(kept.query_group_ids) ? kept.query_group_ids : [...(ctx.query_group_ids ?? [])] };
    return kept.date_mode === 'EXPLICIT'
      ? { ...base, ...groups, ...explicitDates(kept) }
      : { ...base, date_policy: task.date_policy ?? null, ...groups };
  }
  if (task.source_id === 'google-analytics-4') {
    return { ...base, start_date: kept.start_date ?? '', end_date: kept.end_date ?? '',
      ...(task.task_id === 'google-analytics-4-paid-funnel-v2'
        ? { datasets: ['GA4_PAID_FUNNEL_V2', 'GA4_PAID_FUNNEL_V2_CAMPAIGN_ENGAGEMENT'] } : {}) };
  }
  if (task.source_id === 'current-orders-csv') {
    return { ...base, accepted_import_artifact_id: kept.accepted_import_artifact_id ?? null };
  }
  if (task.source_id === 'google-keyword-planner-csv') return { ...base, file_path: typeof kept.file_path === 'string' ? kept.file_path : null };
  if (task.source_id === 'google-keyword-planner') return { ...base, groups: Array.isArray(kept.groups) ? kept.groups : [] };
  if (task.source_id === 'bitkimark-sitemap') return { ...base, sitemaps: Array.isArray(kept.sitemaps) ? kept.sitemaps : [] };
  if (task.source_id === 'serpapi') return { ...base, queries: Array.isArray(kept.queries) ? kept.queries : [] };
  return base;
};

const actionBlocker = (config: JsonObject, ctx: PresetTaskContext): string | null => {
  const customerId = connectionFor(ctx, 'google-ads-search-reporting')?.customer_id;
  if (!customerId) return 'Connect Google Ads search reporting for this Workspace.';
  if (config.customer_id !== customerId) return 'Action account no longer matches the connected Google Ads account; re-select it.';
  if (typeof config.action_artifact_id !== 'string' || config.action_artifact_id.trim() === '') return 'Enter the accepted Conversion Actions artifact ID.';
  const resourcePattern = new RegExp(`^customers/${customerId}/conversionActions/[0-9]+$`, 'u');
  const resources = config.action_resources;
  if (!nonEmptyArray(resources) || new Set(resources).size !== resources.length
    || resources.some((resource) => typeof resource !== 'string' || !resourcePattern.test(resource))) {
    return 'Conversion action resources must be unique customers/<account>/conversionActions/<id> lines (remove blank lines).';
  }
  if (!isSubset(config.grains, ACTION_GRAINS)) return 'Select at least one action grain.';
  if (!isSubset(config.date_bases, ACTION_DATE_BASES)) return 'Select at least one action date basis.';
  if (config.date_mode === 'EXPLICIT') {
    return isValidPresetDateRange(config.requested_date_start, config.requested_date_end) ? null : 'Enter a valid action start and end date (YYYY-MM-DD, start ≤ end).';
  }
  return isSubset(config.windows, ACTION_WINDOWS) ? null : 'Select at least one reporting window (W7, W30 or WP30).';
};

/** Null when this task is ready to Review; otherwise the specific missing input or contract limit. */
export const getPresetTaskBlocker = (
  task: PresetTaskTarget,
  config: JsonObject,
  ctx: PresetTaskContext,
): string | null => {
  const dates = () => (isValidPresetDateRange(config.requested_date_start, config.requested_date_end)
    ? null : 'Enter a valid start and end date (YYYY-MM-DD, start ≤ end).');
  const needsAdsReporting = () => (connectionFor(ctx, 'google-ads-search-reporting')?.customer_id
    ? null : 'Connect Google Ads search reporting for this Workspace.');

  if (task.source_id === 'google-ads-search-reporting') {
    if (isGoogleAdsSixReportsTask(task.task_id)) return needsAdsReporting();
    if (task.task_id === ACTION_CONVERSIONS_PRESET_TASK_ID) return actionBlocker(config, ctx);
    return needsAdsReporting() ?? dates();
  }
  if (task.source_id === 'google-ads-configuration') {
    if (!connectionFor(ctx, task.source_id)?.customer_id) return 'Connect Google Ads configuration for this Workspace.';
    return nonEmptyArray(config.datasets) ? null : 'Select at least one configuration dataset.';
  }
  if (task.source_id === 'google-ads-search-terms') {
    if (!connectionFor(ctx, task.source_id)?.customer_id) return 'Connect Google Ads search terms for this Workspace.';
    return config.date_mode === 'EXPLICIT' ? dates() : null;
  }
  if (task.source_id === 'google-search-console-query-page') {
    return connectionFor(ctx, task.source_id)?.site_url ? null : 'Connect a Search Console property for this Workspace.';
  }
  if (task.source_id === 'google-trends') {
    // Controller semantics: an omitted selection means every configured group; an explicit selection must be non-empty.
    if (config.query_group_ids !== undefined && !nonEmptyArray(config.query_group_ids)) return 'Select at least one Trends query group.';
    if (config.query_group_ids === undefined) return config.date_mode === 'EXPLICIT' ? dates() : null;
    const selectedGroups = config.query_group_ids as unknown[];
    if (ctx.query_group_ids !== null && selectedGroups.some((id) => !ctx.query_group_ids?.includes(String(id)))) {
      return 'A selected Trends query group is no longer configured.';
    }
    return config.date_mode === 'EXPLICIT' ? dates() : null;
  }
  if (task.source_id === 'google-analytics-4') {
    return isValidPresetDateRange(config.start_date, config.end_date) ? null : 'Enter a valid GA4 start and end date (YYYY-MM-DD, start ≤ end).';
  }
  if (task.source_id === 'current-orders-csv') {
    if (typeof config.file_path === 'string' && config.file_path.length > 0) return null;
    return typeof config.accepted_import_artifact_id === 'string' && config.accepted_import_artifact_id.length > 0
      ? null : 'Choose an accepted orders import (or a file) for this preset.';
  }
  if (task.source_id === 'google-keyword-planner-csv') {
    // The file is a persisted dependency: Review re-checks that it exists and records its identity.
    return typeof config.file_path === 'string' && config.file_path.length > 0 ? null : 'Choose a Keyword Planner CSV file for this preset.';
  }
  if (task.source_id === 'google-keyword-planner') {
    return nonEmptyArray(config.groups) ? null : 'Add at least one Keyword Planner group.';
  }
  if (task.source_id === 'bitkimark-sitemap') {
    return nonEmptyArray(config.sitemaps) ? null : 'Select at least one verified sitemap URL.';
  }
  if (task.source_id === 'serpapi') {
    return nonEmptyArray(config.queries) ? null : 'Add at least one SerpApi query.';
  }
  return null;
};

/** Every included preset task's blocker, plus the single-source contract. Empty array = ready to Review. */
export const getPresetExecutionBlockers = (
  entries: ReadonlyArray<{ task: PresetTaskTarget; config: JsonObject }>,
  ctx: PresetTaskContext,
): PresetExecutionBlocker[] => {
  const included = entries.filter((entry) => entry.config.included === true);
  return included.flatMap(({ task, config }) => {
    const reason = getPresetTaskBlocker(task, config, ctx)
      ?? (included.length > 1 && isSingleSourcePresetTask(task.task_id)
        ? 'Must be the only source in this preset; it reviews as its own source-specific Run.'
        : null);
    return reason === null ? [] : [{ task_id: task.task_id, source_id: task.source_id, reason }];
  });
};
