import type { CollectingDataSourceModule, SourceCollectionContext, SourceCollectionResult } from '../../../shared/collection';
import type { SourceCapabilities, SourceReadinessResult } from '../../../shared/source';
import {
  GSC_QUERY_PAGE_SOURCE_ID,
  GSC_QUERY_SOURCE_ID,
} from '../../../shared/google-api';
import {
  GscPaginationLimitError,
  fetchGscQuery,
  fetchGscQueryPage,
  type GscQueryPageRequest,
  type GscQueryRequest,
} from './query-page-adapter';
import type { ApiRequester } from '../google-api/api-helpers';
import { acquireGscFinalityProbe, acquireGscDateCoverage, isGsc28DayWindow, requireGscPropertySelection } from './gsc-date-coverage';
import { GSC_FINALITY_DISCOVERY_TASK, GSC_FINALIZED_REPORTS_TASK, requireFrozenGscScope, requireScopedGscFinality } from './gsc-finality-discovery';
import { mapGoogleApiCollectionError } from '../google-api/google-api-error';
import type { JsonObject } from '../../../shared/run-job';

const requireDate = (value: unknown): string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) {
    throw new Error('Requires absolute calendar dates.');
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new Error('Requires valid calendar dates.');
  }
  return value;
};

const requireOptionalSiteUrl = (
  value: unknown,
): string | undefined => {
  if (value === undefined) {
    return undefined;
  }

  if (
    typeof value === 'string'
    && value.trim().length > 0
    && value === value.trim()
  ) {
    return value;
  }

  throw new Error(
    'Search Console reviewed site URL is invalid.',
  );
};

const requireOptionalCountryFilter = (
  value: unknown,
): 'TUR' | undefined => {
  if (value === undefined) return undefined;
  if (value === 'TUR') return 'TUR';

  throw new Error('Search Console reviewed country filter must be TUR.');
};

export class GoogleSearchConsoleSource implements CollectingDataSourceModule {
  readonly id = GSC_QUERY_PAGE_SOURCE_ID;
  readonly name = 'Google Search Console Query × Page';
  readonly sourceMode = 'OFFICIAL_API';
  readonly datasetTypes = ['QUERY_PAGE', 'FINALITY_DISCOVERY'];

  constructor(
    private readonly siteUrl: string | null,
    private readonly requester: ApiRequester,
    private readonly now: () => Date = () => new Date(),
  ) {}

  getCapabilities(): SourceCapabilities {
    return {
      requires_browser: false,
      requires_oauth: true,
      may_require_manual_login: true,
      supports_custom_date_range: true,
      supports_direct_export: false,
      supports_api: true,
      supports_resume: true,
      max_concurrency: 1
    };
  }

  async checkReadiness(): Promise<SourceReadinessResult> {
    return {
      source_id: this.id,
      readiness_status: this.siteUrl ? 'READY' : 'NOT_CONFIGURED',
      checked_at: new Date().toISOString(),
      message: this.siteUrl ? null : 'Search Console property is required.'
    };
  }

  async collect(context: SourceCollectionContext): Promise<SourceCollectionResult> {
    if (!this.siteUrl) {
      return { result_type: 'FAILED', error_code: 'CONFIGURATION_REQUIRED', message: 'Search Console property is not configured.' };
    }
    const sourceContext = context.source_context as Record<string, unknown> | undefined;
    if (!sourceContext) {
      return { result_type: 'FAILED', error_code: 'SOURCE_CONFIGURATION_INVALID', message: 'Source context is missing.' };
    }

    let siteUrl: string;
    let start: string;
    let end: string;
    let countryFilter: 'TUR' | undefined;
    try {
      const reviewedSiteUrl =
        requireOptionalSiteUrl(
          sourceContext.site_url,
        );

      if (
        reviewedSiteUrl === undefined
        && typeof sourceContext.task_id === 'string'
        && sourceContext.task_id.startsWith('gsc-')
      ) {
        throw new Error(
          'An explicitly selected Search Console property is required for desktop Query × Page Jobs.',
        );
      }

      if (reviewedSiteUrl !== undefined) requireGscPropertySelection(reviewedSiteUrl);

      if (
        reviewedSiteUrl === undefined
          ? false
          : reviewedSiteUrl === this.siteUrl
            ? false
            : true
      ) {
        throw new Error(
          'Search Console reviewed site does not match the active Workspace connection.',
        );
      }

      siteUrl =
        reviewedSiteUrl
        ?? this.siteUrl;

      if (sourceContext.search_type !== undefined && sourceContext.search_type !== 'web') throw new Error('Query × Page supports only web search type.');
      countryFilter = requireOptionalCountryFilter(sourceContext.country_filter);
      start = requireDate(sourceContext.requested_date_start);
      end = requireDate(sourceContext.requested_date_end);
      if (sourceContext.task_id === GSC_FINALIZED_REPORTS_TASK) requireFrozenGscScope(sourceContext, this.now());
      if (start > end) {
        throw new Error('Requested start date cannot be after end date.');
      }
    } catch (e) {
      return { result_type: 'FAILED', error_code: 'SOURCE_CONFIGURATION_INVALID', message: e instanceof Error ? e.message : 'Invalid dates in job context.' };
    }

    const request: GscQueryPageRequest = {
      site_url: siteUrl,
      start_date: start,
      end_date: end,
      country_filter: countryFilter,
    };
    let acquisition_metadata: JsonObject | undefined;
    try {
      if (sourceContext.task_id === GSC_FINALITY_DISCOVERY_TASK) {
        if (countryFilter !== 'TUR') throw new Error('GSC discovery requires TUR scope.');
        const probe = { schema_version: 1, ...await acquireGscFinalityProbe(request, this.requester, this.now) };
        // Invalid/absent metadata is retained as native candidate evidence for validation.
        return { result_type: 'ARTIFACT_PRODUCED', preferred_filename: 'gsc-finality-discovery.json', media_type: 'application/json',
          bytes: new TextEncoder().encode(JSON.stringify(probe)) };
      }
      if (sourceContext.site_url !== undefined && isGsc28DayWindow(start, end)) {
        try {
          const coverage = await acquireGscDateCoverage(request, this.requester, this.now);
          if (coverage.schema_version === 2) {
            coverage.query_page_request_started_at = this.now().toISOString();
            coverage.query_page_request_started_at_origin = 'COLLECTOR_OBSERVED_REQUEST_START';
          }
          acquisition_metadata = { gsc_date_coverage: coverage };
        } catch {
          // Supporting proof failure does not replace independent source collection.
          acquisition_metadata = { gsc_date_coverage_unavailable: 'REQUEST_FAILED' };
        }
      }
      if (sourceContext.task_id === GSC_FINALIZED_REPORTS_TASK) {
        const blocked = blockedGscFinalityEvidence(acquisition_metadata, sourceContext, this.now());
        if (blocked) return blocked;
      }
      const result = await fetchGscQueryPage(request, this.requester);
      return {
        result_type: 'ARTIFACT_PRODUCED',
        preferred_filename: 'gsc-query-page.json',
        media_type: 'application/json',
        bytes: new TextEncoder().encode(JSON.stringify(result.raw_pages)),
        ...(acquisition_metadata ? { acquisition_metadata } : {})
      };
    } catch (error) {
      return gscCollectionFailure(error, 'gsc-query-page.json', acquisition_metadata);
    }
  }
}

export class GoogleSearchConsoleQuerySource
  implements CollectingDataSourceModule {
  readonly id = GSC_QUERY_SOURCE_ID;
  readonly name = 'Google Search Console Query';
  readonly sourceMode = 'OFFICIAL_API';
  readonly datasetTypes = ['QUERY'];

  constructor(
    private readonly siteUrl: string | null,
    private readonly requester: ApiRequester,
    private readonly now: () => Date = () => new Date(),
  ) {}

  getCapabilities(): SourceCapabilities {
    return {
      requires_browser: false,
      requires_oauth: true,
      may_require_manual_login: true,
      supports_custom_date_range: true,
      supports_direct_export: false,
      supports_api: true,
      supports_resume: true,
      max_concurrency: 1,
    };
  }

  async checkReadiness(): Promise<SourceReadinessResult> {
    return {
      source_id: this.id,
      readiness_status:
        this.siteUrl ? 'READY' : 'NOT_CONFIGURED',
      checked_at: new Date().toISOString(),
      message:
        this.siteUrl
          ? null
          : 'Search Console property is required.',
    };
  }

  async collect(
    context: SourceCollectionContext,
  ): Promise<SourceCollectionResult> {
    if (!this.siteUrl) {
      return {
        result_type: 'FAILED',
        error_code: 'CONFIGURATION_REQUIRED',
        message:
          'Search Console property is not configured.',
      };
    }

    const sourceContext =
      context.source_context as
        | Record<string, unknown>
        | undefined;

    if (!sourceContext) {
      return {
        result_type: 'FAILED',
        error_code: 'SOURCE_CONFIGURATION_INVALID',
        message: 'Source context is missing.',
      };
    }

    let siteUrl: string;
    let start: string;
    let end: string;
    let countryFilter: 'TUR' | undefined;

    try {
      const reviewedSiteUrl =
        requireOptionalSiteUrl(
          sourceContext.site_url,
        );

      if (
        reviewedSiteUrl === undefined
          ? false
          : reviewedSiteUrl === this.siteUrl
            ? false
            : true
      ) {
        throw new Error(
          'Search Console reviewed site does not match the active Workspace connection.',
        );
      }

      if (sourceContext.task_id === GSC_FINALIZED_REPORTS_TASK && reviewedSiteUrl === undefined) throw new Error('Frozen GSC property is required.');
      siteUrl = reviewedSiteUrl ?? this.siteUrl;

      countryFilter = requireOptionalCountryFilter(sourceContext.country_filter);
      start = requireDate(
        sourceContext.requested_date_start,
      );
      end = requireDate(
        sourceContext.requested_date_end,
      );

      if (sourceContext.task_id === GSC_FINALIZED_REPORTS_TASK) requireFrozenGscScope(sourceContext, this.now());
      if (start > end) {
        throw new Error(
          'Requested start date cannot be after end date.',
        );
      }
    } catch (e) {
      return {
        result_type: 'FAILED',
        error_code: 'SOURCE_CONFIGURATION_INVALID',
        message:
          e instanceof Error
            ? e.message
            : 'Invalid dates in job context.',
      };
    }

    const request: GscQueryRequest = {
      site_url: siteUrl,
      start_date: start,
      end_date: end,
      country_filter: countryFilter,
    };

    // Both windows share one Run's raw directory, which never overwrites; the current window keeps its established name.
    const rawFilename = context.job_key === 'gsc-query-previous-28' ? 'gsc-query-previous-28.json' : 'gsc-query.json';
    let coverage: JsonObject | undefined;
    try {
      coverage = sourceContext.task_id === GSC_FINALIZED_REPORTS_TASK
        ? await acquireGscDateCoverage(request, this.requester, this.now) : undefined;
      if (coverage) {
        coverage.query_page_request_started_at = this.now().toISOString();
        coverage.query_page_request_started_at_origin = 'COLLECTOR_OBSERVED_REQUEST_START';
        const blocked = blockedGscFinalityEvidence({ gsc_date_coverage: coverage }, sourceContext, this.now());
        if (blocked) return blocked;
      }
      const result = await fetchGscQuery(
        request,
        this.requester,
      );

      return {
        result_type: 'ARTIFACT_PRODUCED',
        ...(coverage ? { acquisition_metadata: { gsc_date_coverage: coverage } } : {}),
        preferred_filename: rawFilename,
        media_type: 'application/json',
        bytes: new TextEncoder().encode(
          JSON.stringify(result.raw_pages),
        ),
      };
    } catch (error) {
      return gscCollectionFailure(error, rawFilename, coverage ? { gsc_date_coverage: coverage } : undefined);
    }
  }
}

const gscCollectionFailure = (error: unknown, filename: string, metadata?: JsonObject): SourceCollectionResult => {
  if (error instanceof GscPaginationLimitError) return {
    result_type: 'ARTIFACT_PRODUCED', preferred_filename: filename, media_type: 'application/json',
    bytes: new TextEncoder().encode(JSON.stringify(error.raw_pages)),
    acquisition_metadata: { ...metadata, gsc_pagination: { status: 'PAGE_CAP_REACHED', max_pages: error.max_pages } },
  };
  return mapGoogleApiCollectionError(error, 'GSC_API_FAILED', 'Search Console request failed.');
};

// A successful but inconclusive native proof must survive the failed report Attempt.
const blockedGscFinalityEvidence = (metadata: JsonObject | undefined, context: Record<string, unknown>, at: Date): SourceCollectionResult | undefined => {
  try { requireScopedGscFinality(metadata?.gsc_date_coverage, context, at); return undefined; }
  catch {
    return { result_type: 'ARTIFACT_PRODUCED', preferred_filename: 'gsc-finality-blocked.json', media_type: 'application/json',
      bytes: new TextEncoder().encode(JSON.stringify({ schema_version: 1, report_acquired: false, gsc_date_coverage: metadata?.gsc_date_coverage ?? null })),
      acquisition_metadata: { ...metadata, gsc_finality_status: 'NOT_ESTABLISHED' } };
  }
};
