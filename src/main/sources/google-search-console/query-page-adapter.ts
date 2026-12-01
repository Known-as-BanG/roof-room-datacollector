import { inspectGscDateCoverage } from './gsc-date-coverage';
import type { GscQueryPageRow, GscQueryRow } from '../../../shared/google-api';
import { requireApiObject, requireArray, requireNumberOrNull, type ApiRequester } from '../google-api/api-helpers';

// Fixed provider-native country scope for GSC requests.
const gscTurkeyCountryFilter = () => [{
  groupType: 'and',
  filters: [{
    dimension: 'country',
    operator: 'equals',
    expression: 'TUR',
  }],
}];


export class GscPaginationLimitError extends Error {
  constructor(readonly raw_pages: unknown[], readonly max_pages: number) { super('GSC page cap reached; extraction completeness is unverified.'); }
}

export interface GscQueryPageRequest { site_url: string; start_date: string; end_date: string; country_filter?: 'TUR'; }
export interface GscQueryPageResult { raw_pages: unknown[]; rows: GscQueryPageRow[]; }
export const normalizeGscRows = (body: unknown): GscQueryPageRow[] => requireArray(requireApiObject(body, 'GSC response').rows, 'GSC response.rows').map((entry, index) => { const row = requireApiObject(entry, `GSC rows[${index}]`); const keys = requireArray(row.keys, `GSC rows[${index}].keys`); if (keys.length < 2 || typeof keys[0] !== 'string' || typeof keys[1] !== 'string') throw new Error('GSC row keys must contain query and page.'); return { query: keys[0], page: keys[1], clicks: requireNumberOrNull(row.clicks, 'clicks'), impressions: requireNumberOrNull(row.impressions, 'impressions'), ctr: requireNumberOrNull(row.ctr, 'ctr'), position: requireNumberOrNull(row.position, 'position') }; });
// Keep raw metric presence separate from the normalizer's nullable result.
export const inspectGscQueryPageFields = (body: unknown, publication_at?: string, requested_context?: unknown, date_coverage?: unknown, reference_at?: string) => {
  const pages = requireArray(body, 'GSC accepted pages');
  const rows = pages.flatMap(normalizeGscRows);
  const presence = pages.flatMap((page) => requireArray(requireApiObject(page, 'GSC response').rows, 'GSC rows')
    .map((entry) => {
      const row = requireApiObject(entry, 'GSC row');
      for (const field of ['clicks', 'impressions', 'ctr', 'position']) {
        const value = row[field];
        if (Object.hasOwn(row, field) && value !== null && value !== undefined && value !== ''
          && (typeof value !== 'number' && typeof value !== 'string' || String(value).trim() === '')) {
          throw new Error('GSC metric field is not compatible with its source meaning.');
        }
      }
      return Object.fromEntries(['query', 'page', 'clicks', 'impressions', 'ctr', 'position'].map((field) => (
        [field, field === 'query' || field === 'page' || Object.hasOwn(row, field) && row[field] !== undefined]
      )));
    }));
  const coverage = inspectGscDateCoverage(date_coverage, requested_context, reference_at ?? publication_at);
  const coverage_issues = ['OBSERVED_28_DATES', 'FINALIZED_28_DAY_WINDOW'].includes(coverage.status) ? [] : [{ code: coverage.status === 'MISSING_EVIDENCE' ? 'SOURCE_CHANGE_REQUIRED' as const
    : coverage.status === 'MISSING_DATES' ? 'FIELD_OBSERVATION_REQUIRED' as const : 'EVIDENCE_INVALID' as const,
    requirement_id: 'gsc_date_coverage', actual: `Conservative GSC date coverage is ${coverage.status}; missing dates are not zero observations.` }];
  const contradicted = pages.some((page) => {
    const metadata = requireApiObject(page, 'GSC response').metadata;
    return metadata !== undefined && (Object.hasOwn(requireApiObject(metadata, 'GSC response metadata'), 'first_incomplete_date')
      || Object.hasOwn(requireApiObject(metadata, 'GSC response metadata'), 'first_incomplete_hour'));
  });
  const supported = coverage.finality.status === 'SUPPORTED' && !contradicted;
  const finality_issues = supported ? [] : [{ code: contradicted || ['CONTEXT_MISMATCH', 'FUTURE_EVIDENCE', 'INVALID_PROOF'].includes(coverage.finality.status) ? 'EVIDENCE_INVALID' as const
    : coverage.finality.status === 'INCOMPLETE_WINDOW' ? 'FIELD_OBSERVATION_REQUIRED' as const : 'SOURCE_CHANGE_REQUIRED' as const, requirement_id: 'gsc_finality',
    actual: `GSC selected-window finality is ${contradicted ? 'CONTRADICTORY_QUERY_PAGE_METADATA' : coverage.finality.status}; finalized returned rows or absent metadata alone are insufficient.` }];
  const context = requested_context === undefined ? undefined : requireApiObject(requested_context, 'GSC requested context');
  const cutoff = coverage.finality.first_incomplete_date;
  const latest_at_receipt = supported && cutoff !== undefined && typeof context?.requested_date_end === 'string'
    && Date.parse(`${cutoff}T00:00:00.000Z`) - Date.parse(`${context.requested_date_end}T00:00:00.000Z`) === 86400000;
  const latest_issues = supported && !latest_at_receipt ? [{ code: 'WINDOW_MISMATCH' as const, requirement_id: 'gsc_latest_window',
    actual: 'The selected final window does not end immediately before the provider-observed incomplete boundary; historical evidence cannot substitute for the latest supported interval.' }] : [];
  return { rows, presence, gsc_date_coverage: coverage, coverage_issues: [...coverage_issues, ...finality_issues, ...latest_issues], ...(publication_at === undefined ? {} : {
    publication_issues: supported ? [{ code: 'SOURCE_CHANGE_REQUIRED' as const, requirement_id: 'gsc_latest_window',
      actual: 'The captured cutoff supports selected-window finality, but does not establish the latest eligible interval at actual publication; no proof freshness lifetime is approved.' }] : [],
    publication_time_context: { reference_at: publication_at, finality: supported ? 'SELECTED_WINDOW_FINALIZED' : 'NOT_ESTABLISHED',
      latest_window: 'NOT_ESTABLISHED', ...(coverage.finality.first_incomplete_date ? { first_incomplete_date: coverage.finality.first_incomplete_date } : {}) },
  }) };
};

// An absent scope preserves historical unfiltered GSC requests.
const gscCountryFilterBody = (value: unknown) => {
  if (value === undefined) return {};

  if (value !== 'TUR') {
    throw new Error('GSC country filter must be TUR.');
  }

  return {
    dimensionFilterGroups: gscTurkeyCountryFilter(),
  };
};

export const fetchGscQueryPage = async (request: GscQueryPageRequest, requester: ApiRequester, maxPages = 100): Promise<GscQueryPageResult> => { const pages: unknown[] = []; const rows: GscQueryPageRow[] = []; for (let page = 0; page < maxPages; page += 1) { const response = await requester({ url: `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(request.site_url)}/searchAnalytics/query`, method: 'POST', body: { siteUrl: request.site_url, startDate: request.start_date, endDate: request.end_date, dimensions: ['query', 'page'], type: 'web', ...gscCountryFilterBody(request.country_filter), rowLimit: 25000, startRow: page * 25000 } }); if (response.status < 200 || response.status >= 300) throw new Error(`GSC provider error HTTP ${response.status}.`); pages.push(response.body); const normalized = normalizeGscRows(response.body); rows.push(...normalized); if (normalized.length < 25000) break; } if (pages.length === maxPages && rows.length === maxPages * 25000) throw new GscPaginationLimitError(pages, maxPages); return { raw_pages: pages, rows }; };

export interface GscQueryRequest {
  site_url: string;
  start_date: string;
  end_date: string;
  country_filter?: 'TUR';
}

export interface GscQueryResult {
  raw_pages: unknown[];
  rows: GscQueryRow[];
}

export const normalizeGscQueryRows = (
  body: unknown,
): GscQueryRow[] =>
  requireArray(
    requireApiObject(body, 'GSC response').rows,
    'GSC response.rows',
  ).map((entry, index) => {
    const row = requireApiObject(
      entry,
      `GSC rows[${index}]`,
    );
    const keys = requireArray(
      row.keys,
      `GSC rows[${index}].keys`,
    );

    if (
      keys.length < 1
      || typeof keys[0] !== 'string'
    ) {
      throw new Error(
        'GSC query row keys must contain query.',
      );
    }

    return {
      query: keys[0],
      clicks: requireNumberOrNull(
        row.clicks,
        'clicks',
      ),
      impressions: requireNumberOrNull(
        row.impressions,
        'impressions',
      ),
      ctr: requireNumberOrNull(
        row.ctr,
        'ctr',
      ),
      position: requireNumberOrNull(
        row.position,
        'position',
      ),
    };
  });

export const fetchGscQuery = async (
  request: GscQueryRequest,
  requester: ApiRequester,
  maxPages = 100,
): Promise<GscQueryResult> => {
  const pages: unknown[] = [];
  const rows: GscQueryRow[] = [];

  for (
    let page = 0;
    page < maxPages;
    page += 1
  ) {
    const response = await requester({
      url:
        `https://www.googleapis.com/webmasters/v3/sites/${
          encodeURIComponent(request.site_url)
        }/searchAnalytics/query`,
      method: 'POST',
      body: {
        siteUrl: request.site_url,
        startDate: request.start_date,
        endDate: request.end_date,
        dimensions: ['query'],
          ...gscCountryFilterBody(request.country_filter),
        rowLimit: 25000,
        startRow: page * 25000,
      },
    });

    if (
      response.status < 200
      || response.status >= 300
    ) {
      throw new Error(
        `GSC provider error HTTP ${response.status}.`,
      );
    }

    pages.push(response.body);

    const normalized =
      normalizeGscQueryRows(
        response.body,
      );

    rows.push(...normalized);

    if (normalized.length < 25000) {
      break;
    }
  }

  if (pages.length === maxPages && rows.length === maxPages * 25000) throw new GscPaginationLimitError(pages, maxPages);
  return {
    raw_pages: pages,
    rows,
  };
};
