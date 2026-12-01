import type { JsonObject, JsonValue } from '../../../shared/run-job';
import { requireApiObject, requireArray, type ApiRequester } from '../google-api/api-helpers';

const day = 86400000;
const calendarDate = (value: unknown): string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)
    || !Number.isFinite(Date.parse(`${value}T00:00:00.000Z`))
    || new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) !== value) throw new Error('GSC coverage date is invalid.');
  return value;
};
export const isGsc28DayWindow = (start: string, end: string): boolean => (
  Date.parse(`${end}T00:00:00.000Z`) - Date.parse(`${start}T00:00:00.000Z`) === 27 * day
);

export const parseGscDateResponse = (value: unknown, state: 'final' | 'all') => {
  const evidence = requireApiObject(value, 'GSC date coverage');
  const request = requireApiObject(evidence.request, 'GSC date coverage request');
  const dimensions = requireArray(request.dimensions, 'GSC date coverage dimensions');
  if (typeof request.site_url !== 'string' || !request.site_url.trim()
    || !['web', 'image', 'video', 'news', 'discover', 'googleNews'].includes(request.search_type as string)
    || request.data_state !== state || dimensions.length !== 1 || dimensions[0] !== 'date'
    || request.country_filter !== undefined && request.country_filter !== 'TUR') throw new Error(`GSC date coverage requires an explicit ${state} date request.`);
  const start = calendarDate(request.start_date); const end = calendarDate(request.end_date);
  if (start > end) throw new Error('GSC date coverage endpoints are reversed.');
  const received = evidence.response_received_at;
  if (evidence.response_received_at_origin !== 'COLLECTOR_OBSERVED_RESPONSE_RECEIPT'
    || typeof received !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(received)
    || !Number.isFinite(Date.parse(received)) || new Date(received).toISOString() !== received) throw new Error('GSC coverage receipt must be an observed UTC timestamp.');
  const response = requireApiObject(evidence.raw_response, 'GSC date coverage response');
  if (response.metadata !== undefined) {
    const metadata = requireApiObject(response.metadata, 'GSC date coverage response metadata');
    if (Object.hasOwn(metadata, 'first_incomplete_hour') || state === 'final'
      && (Object.hasOwn(metadata, 'first_incomplete_date') || Object.hasOwn(metadata, 'firstIncompleteDate'))) {
      throw new Error('GSC final date evidence contains inconsistent incomplete metadata.');
    }
  }
  const rows = response.rows === undefined ? [] : requireArray(response.rows, 'GSC date rows');
  const observed_dates = rows.map((entry) => {
    const keys = requireArray(requireApiObject(entry, 'GSC date row').keys, 'GSC date keys');
    if (keys.length !== 1) throw new Error('GSC coverage rows must contain only a date key.');
    const date = calendarDate(keys[0]);
    if (date < start || date > end) throw new Error('GSC observed date lies outside the supporting request.');
    return date;
  });
  if (new Set(observed_dates).size !== observed_dates.length) throw new Error('GSC date evidence contains duplicate date observations.');
  let first_incomplete_date: string | undefined;
  const metadata = response.metadata === undefined ? undefined : requireApiObject(response.metadata, 'GSC date metadata');
  if (metadata && (Object.hasOwn(metadata, 'first_incomplete_date') || Object.hasOwn(metadata, 'firstIncompleteDate'))) {
    if (Object.hasOwn(metadata, 'first_incomplete_date') && Object.hasOwn(metadata, 'firstIncompleteDate')
      && metadata.first_incomplete_date !== metadata.firstIncompleteDate) throw new Error('GSC incomplete boundaries conflict.');
    first_incomplete_date = calendarDate(Object.hasOwn(metadata, 'first_incomplete_date')
      ? metadata.first_incomplete_date : metadata.firstIncompleteDate);
    if (first_incomplete_date < start || first_incomplete_date > end) throw new Error('GSC incomplete boundary lies outside the probe request.');
  }
  return { request, response_received_at: received, observed_dates, first_incomplete_date };
};

export const parseGscDateCoverage = (value: unknown) => {
  const evidence = requireApiObject(value, 'GSC date coverage');
  if (evidence.schema_version !== 1 && evidence.schema_version !== 2) throw new Error('GSC date coverage version is unsupported.');
  const coverage = parseGscDateResponse(evidence, 'final');
  const started = evidence.schema_version === 2 && evidence.query_page_request_started_at_origin === 'COLLECTOR_OBSERVED_REQUEST_START'
    ? evidence.query_page_request_started_at : undefined;
  if (started !== undefined && (typeof started !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(started)
    || !Number.isFinite(Date.parse(started)) || new Date(started).toISOString() !== started)) throw new Error('GSC Query × Page request start is invalid.');
  const query_page_request_started_at = typeof started === 'string' ? started : undefined;
  const probe = evidence.schema_version === 2 && evidence.finality_probe !== undefined
    ? requireApiObject(evidence.finality_probe, 'GSC finality probe') : undefined;
  if (probe && Object.hasOwn(probe, 'unavailable')) {
    if (probe.unavailable !== 'REQUEST_FAILED' || Object.keys(probe).length !== 1) throw new Error('GSC unavailable probe is invalid.');
    return { ...coverage, query_page_request_started_at, finality_probe: undefined, invalid_probe: false };
  }
  let finality_probe: ReturnType<typeof parseGscDateResponse> | undefined;
  let invalid_probe = false;
  if (probe) {
    try { finality_probe = parseGscDateResponse(probe, 'all'); }
    catch { invalid_probe = true; }
  }
  return { ...coverage, query_page_request_started_at, finality_probe, invalid_probe };
};

export const pacificDate = (instant: Date): string => {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(instant);
  const part = (name: string) => parts.find((entry) => entry.type === name)?.value;
  return calendarDate(`${part('year')}-${part('month')}-${part('day')}`);
};

export const acquireGscDateCoverage = async (
  request: { site_url: string; start_date: string; end_date: string; country_filter?: 'TUR' },
  requester: ApiRequester,
  now: () => Date,
): Promise<JsonObject> => {
  const response = await requester({
    url: `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(request.site_url)}/searchAnalytics/query`,
    method: 'POST',
    body: { startDate: request.start_date, endDate: request.end_date, type: 'web', dimensions: ['date'], dataState: 'final', rowLimit: 25000, startRow: 0,
      ...(request.country_filter ? { dimensionFilterGroups: [{ groupType: 'and', filters: [{ dimension: 'country', operator: 'equals', expression: request.country_filter }] }] } : {}) },
  });
  const response_received_at = now().toISOString();
  if (response.status < 200 || response.status >= 300) throw new Error(`GSC date coverage provider error HTTP ${response.status}.`);
  const evidence: JsonObject = { schema_version: 1,
    request: { site_url: request.site_url, start_date: request.start_date, end_date: request.end_date,
      search_type: 'web', data_state: 'final', dimensions: ['date'], ...(request.country_filter ? { country_filter: request.country_filter } : {}) },
    response_received_at, response_received_at_origin: 'COLLECTOR_OBSERVED_RESPONSE_RECEIPT',
    raw_response: requireApiObject(response.body, 'GSC date coverage response') as JsonObject,
  };
  parseGscDateCoverage(evidence);
  // The positive incomplete boundary is independent of missing daily rows.
  const probeEnd = pacificDate(now());
  if (probeEnd < request.end_date) return evidence;
  let finality_probe: JsonObject;
  try {
    finality_probe = await acquireGscFinalityProbe({ ...request, end_date: probeEnd }, requester, now);
  } catch {
    finality_probe = { unavailable: 'REQUEST_FAILED' };
  }
  evidence.schema_version = 2;
  evidence.finality_probe = finality_probe;
  return evidence;
};

interface GscWindowFinality {
  status: 'MISSING_PROOF' | 'INVALID_PROOF' | 'MISSING_BOUNDARY' | 'CONTEXT_MISMATCH' | 'FUTURE_EVIDENCE' | 'INCOMPLETE_WINDOW' | 'SUPPORTED';
  first_incomplete_date?: string;
  response_received_at?: string;
}

export const inspectGscDateCoverage = (value: unknown, requested_context: unknown, reference_at?: string) => {
  const missing: GscWindowFinality = { status: 'MISSING_PROOF' };
  if (value === undefined) return { status: 'MISSING_EVIDENCE', observed_dates: [] as string[], missing_dates: [] as string[], finality: missing };
  const evidence = parseGscDateCoverage(value);
  const context = requireApiObject(requested_context, 'GSC requested context');
  const request = evidence.request;
  if (request.site_url !== context.site_url || request.search_type !== 'web' || request.search_type !== (context.search_type ?? 'web')
    || request.start_date !== context.requested_date_start || request.end_date !== context.requested_date_end
    || request.country_filter !== context.country_filter
    || !isGsc28DayWindow(request.start_date as string, request.end_date as string)) {
    return { status: 'CONTEXT_MISMATCH', observed_dates: evidence.observed_dates, missing_dates: [] as string[], response_received_at: evidence.response_received_at,
      finality: { status: 'CONTEXT_MISMATCH' } as GscWindowFinality };
  }
  if (reference_at !== undefined && Date.parse(evidence.response_received_at) > Date.parse(reference_at)) {
    return { status: 'FUTURE_EVIDENCE', observed_dates: evidence.observed_dates, missing_dates: [] as string[], response_received_at: evidence.response_received_at,
      finality: { status: 'FUTURE_EVIDENCE' } as GscWindowFinality };
  }
  const start = Date.parse(`${request.start_date}T00:00:00.000Z`);
  const dates = Array.from({ length: 28 }, (_, index) => new Date(start + index * day).toISOString().slice(0, 10));
  const observed = new Set(evidence.observed_dates);
  const missing_dates = dates.filter((date) => !observed.has(date));
  const probe = evidence.finality_probe;
  let finality: GscWindowFinality = evidence.invalid_probe ? { status: 'INVALID_PROOF' } : missing;
  if (probe) {
    finality = { status: 'MISSING_BOUNDARY', response_received_at: probe.response_received_at,
      ...(probe.first_incomplete_date === undefined ? {} : { first_incomplete_date: probe.first_incomplete_date }) };
    if (probe.request.site_url !== request.site_url || probe.request.search_type !== request.search_type
      || probe.request.country_filter !== request.country_filter || probe.request.start_date !== request.start_date
      || (probe.request.end_date as string) < (request.end_date as string)
      || probe.response_received_at < evidence.response_received_at) finality.status = 'CONTEXT_MISMATCH';
    else if (reference_at !== undefined && (Date.parse(probe.response_received_at) > Date.parse(reference_at)
      || evidence.query_page_request_started_at !== undefined && Date.parse(evidence.query_page_request_started_at) > Date.parse(reference_at))) finality.status = 'FUTURE_EVIDENCE';
    else if (evidence.query_page_request_started_at === undefined) finality.status = 'MISSING_PROOF';
    else if (evidence.query_page_request_started_at < probe.response_received_at
      || (probe.request.end_date as string) > pacificDate(new Date(probe.response_received_at))) finality.status = 'CONTEXT_MISMATCH';
    else if (probe.first_incomplete_date !== undefined) finality.status = probe.first_incomplete_date > (request.end_date as string) ? 'SUPPORTED' : 'INCOMPLETE_WINDOW';
  }
  return { status: finality.status === 'SUPPORTED' ? 'FINALIZED_28_DAY_WINDOW' : missing_dates.length === 0 ? 'OBSERVED_28_DATES' : 'MISSING_DATES',
    observed_dates: evidence.observed_dates, missing_dates, response_received_at: evidence.response_received_at, finality };
};

export const requireGscPropertySelection = (value: unknown, ...ranges: unknown[]): string => {
  if (typeof value !== 'string' || !value || /\s/u.test(value)) throw new Error('GSC Query × Page requires an explicitly selected property.');
  const domain = value.startsWith('sc-domain:') ? value.slice('sc-domain:'.length) : undefined;
  try {
    const url = new URL(domain === undefined ? value : `https://${domain}`);
    if (domain === undefined && !/^https?:\/\//iu.test(value) || !['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password
      || url.search || url.hash || domain !== undefined && (!domain || /[/:?#@]/u.test(domain)
        || url.hostname.split('.').some((label) => !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/iu.test(label)))) throw new Error('Invalid property');
  } catch {
    throw new Error('GSC property must be an exact URL-prefix or sc-domain: identity.');
  }
  for (const range of ranges) {
    if (range === undefined) continue;
    if (!Array.isArray(range) || range.some((entry: unknown) => typeof entry !== 'object' || entry === null || Array.isArray(entry)
      || Object.hasOwn(entry, 'site_url') && (entry as Record<string, unknown>).site_url !== value)) {
      throw new Error('GSC Job properties must agree with the explicit property selection.');
    }
  }
  return value;
};

export const requireGscPropertyBinding = (selected: unknown, connected: unknown, ...ranges: unknown[]): string => {
  const siteUrl = requireGscPropertySelection(selected, ...ranges);
  if (siteUrl !== connected) throw new Error('Selected GSC property changed or does not match the Workspace connection; Review again.');
  return siteUrl;
};

// Shared by selected-window v2 companions and the explicit discovery task.
export const acquireGscFinalityProbe = async (
  request: { site_url: string; start_date: string; end_date: string; country_filter?: 'TUR' },
  requester: ApiRequester, now: () => Date,
): Promise<JsonObject> => {
  const response = await requester({
    url: `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(request.site_url)}/searchAnalytics/query`, method: 'POST',
    body: { startDate: request.start_date, endDate: request.end_date, type: 'web', dimensions: ['date'], dataState: 'all', rowLimit: 25000, startRow: 0,
      ...(request.country_filter ? { dimensionFilterGroups: [{ groupType: 'and', filters: [{ dimension: 'country', operator: 'equals', expression: request.country_filter }] }] } : {}) },
  });
  const received = now().toISOString();
  if (response.status < 200 || response.status >= 300) throw new Error(`GSC finality probe HTTP ${response.status}.`);
  return { request: { site_url: request.site_url, start_date: request.start_date, end_date: request.end_date,
    search_type: 'web', data_state: 'all', dimensions: ['date'], ...(request.country_filter ? { country_filter: request.country_filter } : {}) },
    response_received_at: received, response_received_at_origin: 'COLLECTOR_OBSERVED_RESPONSE_RECEIPT',
    raw_response: response.body as JsonValue };
};
