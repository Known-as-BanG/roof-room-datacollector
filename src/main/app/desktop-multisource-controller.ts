import { ACTION_CONVERSIONS_TASK_ID, resolveActionConversionsReview, type AcceptedActionEvidence } from './desktop-action-conversions-review';
import { SEARCH_TERMS_PERIOD_TASK_ID, resolveSearchTermsPeriodReview } from './desktop-search-terms-period-review';
import { ADS_B_TRENDS_BINDING, ADS_B_TRENDS_GROUPS } from '../presets/bitkimark-ads-trends-binding';
import { createCurrentOrdersContext, requireAcceptedOrdersImport } from '../sources/orders/current-orders-csv-request';
import { findDesktopTask, isGoogleAdsSixReportsTask } from '../../desktop-task-catalog';
import { getPresetExecutionBlockers, type PresetTaskContext } from '../../shared/preset-task-configuration';
import type { IkasProductsSnapshotStore } from '../sources/ikas/ikas-products-snapshot-store';
import { ikasSnapshotLabel, type IkasProductsSnapshot, type IkasSnapshotStatus } from '../../shared/ikas-products-snapshot';
import { discoveryConfiguration, GSC_FINALITY_DISCOVERY_TASK, GSC_FINALIZED_REPORTS_TASK, type GscFinalityEvidence } from '../sources/google-search-console/gsc-finality-discovery';
import { resolveFinalizedGscSources } from './desktop-gsc-finalized-review';
import { reportingAdvertiserDate, resolveSixReportReview } from './desktop-ads-search-reporting-review';
import { isDeepStrictEqual } from 'node:util';
import { fileImportIdentity, readFileImportEvidence, requireFileImportIdentity, type FileImportIdentity } from '../sources/file-import/file-import-evidence';

// Sources whose reviewed file input is identity-checked at Review, Start and execution.
const FILE_IMPORT_REVIEW_SOURCE_IDS = ['current-orders-csv', 'google-keyword-planner-csv', 'ikas-products'] as const;
import { canExportRunEvidence } from '../core/run-export-eligibility';
import type { RunExportSnapshot } from '../export/production-data-package-loader';
import { pacificDate, requireGscPropertySelection, requireGscPropertyBinding } from '../sources/google-search-console/gsc-date-coverage';
import type {
  ReusableCollectionConfiguration,
  RunDraftOrigin,
} from '../../shared/collection-configuration';
import type {
  JobPlan,
  JsonObject,
  JsonValue,
} from '../../shared/run-job';
import type { AttemptRecord } from '../../shared/attempt';
import type {
  DesktopMultiSourceRepository,
  DesktopReadinessStatus,
  DesktopReview,
  DesktopReviewedRunDraft,
  DesktopRunDraft,
  DesktopRunState,
  DesktopDraftStartResult,
  DesktopSourceCard,
  DesktopWorkspaceConnectionView,
  DesktopWorkspaceView,
} from '../../shared/desktop-multisource';
import {
  DESKTOP_CREDENTIAL_MANAGED_SOURCE_IDS,
  SUPPORTED_DESKTOP_SOURCE_IDS,
} from '../../shared/desktop-multisource';
import {
  formatLocalReferenceDate,
  resolveDesktopDatePolicy,
} from '../../shared/desktop-run-resolution';
import { buildDataPackage, createRunExportFolderName, resolveDataPackageExportDirectory, writeDataPackage, type DataPackageInputDataset, type DataPackageRawEvidence } from '../export/data-package-exporter';
import type { DataPackage, DataPackageMode, DesktopDataPackageExportResult } from '../../shared/data-package';
import type { WorkspaceFreshnessResult } from '../../shared/freshness';
import type { ArtifactRecord } from '../../shared/artifact';
import { ResumePlanner } from '../core/resume-planner';
import { ReconciliationCoordinator } from '../core/reconciliation-coordinator';
import { RetryPolicy } from '../core/retry-policy';
import { RunManager } from '../core/run-manager';
import { createSearchTermsJobContext, requireSearchTermsCustomerId, requireSearchTermsAccountBinding, resolveSearchTermsDateRange } from '../sources/google-ads/search-terms-request';
import { GROWTH_SEARCH_TERMS_TASKS, GrowthSearchTermsPlanningError, isGrowthSearchTermsConfiguration,
  resolveGrowthAdsCustomerId, resolveGrowthSearchTermsConfiguration, type AdsCustomerMetadataEvidence } from '../sources/google-ads/growth-search-terms-planning';
import {
  createGoogleAdsReportingJobContext,
  googleAdsReportingContextAsJson,
  requireGoogleAdsReportingJobContext, googleAdsReportingJobKey,
} from '../sources/google-ads/search-reporting-request';
import {
  createGoogleAdsChangeHistoryJobContext,
  resolveGoogleAdsChangeHistoryConfiguration,
  assertGoogleAdsChangeHistoryPeriod,
} from '../sources/google-ads/google-ads-change-history-request';
import {
  createGoogleAdsConfigurationJobContext,
  googleAdsConfigurationContextAsJson,
} from '../sources/google-ads/configuration-request';
import {
  createKeywordPlannerJobContext,
  keywordPlannerContextAsJson,
  resolveKeywordPlannerHistoricalScope,
  KEYWORD_PLANNER_SOURCE_MODE,
  KEYWORD_PLANNER_TASK_ID,
} from '../sources/google-ads/keyword-planner-request';
import {
  createIkasProductsJobContext,
  ikasProductsContextAsJson,
  IKAS_PRODUCTS_SOURCE_MODE,
  IKAS_PRODUCTS_TASK_ID,
} from '../sources/ikas/ikas-products-request';
import {
  createKeywordPlannerCsvJobContext,
  keywordPlannerCsvContextAsJson,
  KEYWORD_PLANNER_CSV_SOURCE_MODE,
  KEYWORD_PLANNER_CSV_TASK_ID,
} from '../sources/google-ads/keyword-planner-csv-request';
import {
  BITKIMARK_EXPECTED_HOST,
  BITKIMARK_SITEMAP_SOURCE_MODE,
  BITKIMARK_SITEMAP_TASK_ID,
  bitkimarkSitemapContextAsJson,
  createBitkimarkSitemapJobContext,
} from '../sources/bitkimark/bitkimark-sitemap-request';
import {
  isTerminalRunStatus,
} from '../core/run-execution-state-machine';
import {
  requireSerpApiJobContext,
  serpApiContextAsJson,
  SERPAPI_TASK_ID,
} from '../sources/serpapi/serpapi-request';
import { createSerpApiJobPlans, createSerpApiV2JobPlans } from '../sources/serpapi/serpapi-job-plans';
import {
  createGoogleAnalytics4JobPlans,
} from '../sources/google-analytics-4/google-analytics-4-job-plans';
import { BLOG_AGENTIC_FINALIZE_PRESET_NAME, createBlogAgenticContentPreset } from '../presets/blog-agentic-content-preset';

const GOOGLE_ADS_CONVERSION_DATE_TASK_ID = 'google-ads-conversion-date-performance';
const GROWTH_ADS_ACCOUNT_SOURCE_IDS: readonly string[] = [
  'google-ads-search-reporting', 'google-ads-configuration', 'google-ads-change-history',
];
const GOOGLE_ADS_CONVERSION_DATE_DATASETS = [
  'CAMPAIGN_PERFORMANCE', 'AD_GROUP_PERFORMANCE', 'KEYWORD_PERFORMANCE',
] as const;

export interface DesktopReadinessReader {
  getReadiness(
    workspace_id: string,
    source_id: string,
    source_config?: Record<string, unknown>,
  ): Promise<{ readiness_status: DesktopReadinessStatus }>;
}

export interface DesktopFreshnessReader {
  getFreshness(
    workspace_id: string,
    source_id: string,
    source_config?: Record<string, unknown>,
  ): WorkspaceFreshnessResult;
}

export interface DesktopCredentialAvailabilityReader {
  hasCredential(
    credential_ref: string,
  ): Promise<boolean>;
}

export interface DesktopMultiSourceControllerDependencies {
  ikas_snapshots?: IkasProductsSnapshotStore;
  repository: DesktopMultiSourceRepository;
  readiness: DesktopReadinessReader;
  freshness?: DesktopFreshnessReader;
  credential_availability?: DesktopCredentialAvailabilityReader;
  application_version: string;
  google_trends_query_groups?:
    readonly {
      query_group_id: string;
      query_group_name: string;
      queries: readonly string[];
    }[];
  source_order?: readonly string[];
  source_names?: Record<string, string>;
  job_planner?: (source_id: string, source_config: Record<string, unknown>) => JobPlan[];
  now?: () => Date;
  execute_run?: (run_id: string) => Promise<void>;
  execute_retry?: (
    run_id: string,
    job_id: string,
    attempt: AttemptRecord,
  ) => Promise<void>;
  execute_continue?: (
    run_id: string,
    job_id: string,
    attempt: AttemptRecord,
  ) => Promise<void>;
  is_run_active?: (run_id: string) => boolean;
  can_cancel_run?: (
  run_id: string,
) => boolean;

cancel_active_run?: (
  run_id: string,
) => Promise<void>;
  package_directory?: string;
  load_datasets?: (run_id: string) => Promise<Parameters<typeof buildDataPackage>[0]['datasets']>;
  load_export?: (run_id: string) => Promise<{ datasets: DataPackageInputDataset[]; raw: DataPackageRawEvidence; snapshot?: RunExportSnapshot }>;
  load_ads_actions?: (workspace_id: string, customer_id: string, artifact_id: string) => Promise<AcceptedActionEvidence>;
  load_ads_customer_metadata?: (workspace_id: string, customer_id: string) => Promise<AdsCustomerMetadataEvidence[]>;
  load_ga4_property_timezone?: (workspace_id: string, property_id: string) => Promise<string>;
  load_gsc_finality?: (workspace_id: string, site_url: string) => Promise<GscFinalityEvidence[]>;
  authorize_gsc_discovery?: (input: {
    workspace_id: string; site_url: string; requested_date_start: string; requested_date_end: string;
  }) => Promise<boolean>;
  execute_gsc_discovery?: (input: {
    workspace_id: string; source_configuration: JsonObject; job_plans: JobPlan[];
  }) => Promise<string>;
  open_accepted_artifact?: (artifact: ArtifactRecord) => Promise<void>;
}

const asObject = (value: unknown): Record<string, unknown> => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
);


const hasGscFinalityScope = (config: Record<string, unknown>): boolean =>
  [GSC_FINALITY_DISCOVERY_TASK, GSC_FINALIZED_REPORTS_TASK].includes(String(config.task_id)) || Object.hasOwn(config, 'finality_evidence')
  || Array.isArray(config.date_ranges) && config.date_ranges.some(range => Object.hasOwn(asObject(range), 'finality_evidence')
    || [GSC_FINALITY_DISCOVERY_TASK, GSC_FINALIZED_REPORTS_TASK].includes(String(asObject(range).task_id)));

const includesConversionDateTask = (config: Record<string, unknown>): boolean => (
  Array.isArray(config.tasks)
  && config.tasks.some((task) => (
    task === GOOGLE_ADS_CONVERSION_DATE_TASK_ID
    || asObject(task).task_id === GOOGLE_ADS_CONVERSION_DATE_TASK_ID
  ))
);

const asJsonObjectValue = (
  value: JsonValue | undefined,
): JsonObject => (
  typeof value === 'object'
  && value !== null
  && !Array.isArray(value)
    ? value
    : {}
);

const sanitizeValue = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sanitizeValue);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .filter(([key]) => !/(credential|secret|token|api[_-]?key|password)/iu.test(key))
    .map(([key, nested]) => [key, sanitizeValue(nested)]));
};

const cloneConfiguration = (value: ReusableCollectionConfiguration): ReusableCollectionConfiguration =>
  sanitizeValue(JSON.parse(JSON.stringify(value))) as ReusableCollectionConfiguration;

const sourceConfig = (configuration: ReusableCollectionConfiguration, sourceId: string): Record<string, unknown> => {
  const sources = asObject(configuration.sources);
  return asObject(sources[sourceId]);
};

const included = (configuration: ReusableCollectionConfiguration, sourceId: string): boolean =>
  sourceConfig(configuration, sourceId).included === true;

const runScopedSourceConfig = (
  draft: DesktopRunDraft,
  sourceId: string,
): Record<string, unknown> => {
  const sources =
    asObject(
      draft.run_scoped_inputs?.sources,
    );

  return asObject(
    sources[sourceId],
  );
};

const sourceConfigForReview = (
  draft: DesktopRunDraft,
  sourceId: string,
): Record<string, unknown> => {
  const reusable =
    sourceConfig(
      draft.reusable_configuration,
      sourceId,
    );

  if (sourceId !== 'ikas-products') {
    return reusable;
  }

  const runScoped =
    runScopedSourceConfig(
      draft,
      sourceId,
    );

  return (
    typeof runScoped.file_path === 'string'
    && runScoped.file_path.trim().length > 0
  )
    ? {
        ...reusable,
        file_path:
          runScoped.file_path,
      }
    : reusable;
};

const resolveBitkimarkSitemapContexts = (
  config: Record<string, unknown>,
): JsonObject[] => {
  if (
    config.task_id !== undefined
    && config.task_id !== BITKIMARK_SITEMAP_TASK_ID
  ) {
    throw new Error('Bitkimark task identity is invalid.');
  }

  const rawContexts = Array.isArray(config.sitemaps)
    ? config.sitemaps
    : typeof config.sitemap_url === 'string'
      ? [{ requested_url: config.sitemap_url, parent_sitemap_url: null }]
      : [];

  if (rawContexts.length === 0) throw new Error('At least one Bitkimark sitemap URL is required.');

  const contexts = rawContexts.map((rawContext) => {
    const value = asObject(rawContext);
    return bitkimarkSitemapContextAsJson(createBitkimarkSitemapJobContext({
      task_id: value.task_id ?? BITKIMARK_SITEMAP_TASK_ID,
      source_id: value.source_id ?? 'bitkimark-sitemap',
      source_mode: value.source_mode ?? BITKIMARK_SITEMAP_SOURCE_MODE,
      requested_url: value.requested_url,
      expected_host: value.expected_host ?? BITKIMARK_EXPECTED_HOST,
      parent_sitemap_url: value.parent_sitemap_url ?? null,
    }));
  });

  const requestedUrls = contexts.map((context) => context.requested_url as string);
  if (new Set(requestedUrls).size !== requestedUrls.length) {
    throw new Error('Bitkimark sitemap URLs must be unique.');
  }
  return contexts;
};

const productionPlanner = (sourceId: string, config: Record<string, unknown>): JobPlan[] => {
  const plans = (items: unknown[], key: (item: Record<string, unknown>, index: number) => string): JobPlan[] => items.map((item, index) => {
    const value = asObject(item);
    return { source_id: sourceId, job_key: key(value, index), query_group_id: sourceId === 'google-trends' ? key(value, index) : null, source_context: value as JsonObject };
  });
  if (sourceId === 'google-analytics-4') {
    if (
      typeof config.start_date !== 'string'
      || typeof config.end_date !== 'string'
    ) {
      return [];
    }

    try {
      const jobPlans =
        createGoogleAnalytics4JobPlans({
          start_date: config.start_date,
          end_date: config.end_date,
          datasets:
            Array.isArray(config.datasets)
              ? config.datasets as never
              : undefined,
        });

      const propertyId =
        typeof config.property_id === 'string'
          ? config.property_id
          : null;

      return jobPlans.map(
        (plan) => ({
          ...plan,
          source_context: {
            ...plan.source_context,
            ...(propertyId === null
              ? {}
              : {
                  property_id:
                    propertyId,
                }),
          },
        }),
      );
    } catch {
      return [];
    }
  }

  if (sourceId === 'google-trends') {
    const groups =
      Array.isArray(config.query_groups)
        ? config.query_groups
        : [];

    return groups.map(
      (item, index) => {
        const value =
          asObject(item);

        const jobKey =
          typeof value.query_group_id
            === 'string'
            ? value.query_group_id
            : 'group-' + String(index + 1);

        return {
          source_id:
            sourceId,
          job_key:
            jobKey,
          query_group_id:
            jobKey,
          source_context: {
            query_group:
              value as JsonObject,
          },
        };
      },
    );
  }
  if (
    sourceId === 'google-search-console-query-page'
    || sourceId === 'google-search-console-query'
  ) {
    if (sourceId === 'google-search-console-query-page') {
      try { requireGscPropertySelection(config.site_url, config.date_ranges, config.tasks); } catch { return []; }
    }
    const jobPlans =
      plans(
        Array.isArray(config.date_ranges)
          ? config.date_ranges
          : [],
        (item, index) =>
          typeof item.job_key === 'string'
            ? item.job_key
            : `gsc-${index + 1}`,
      );

    const siteUrl =
      typeof config.site_url === 'string'
        ? config.site_url
        : null;

    if (
      config.country_filter !== undefined
      && config.country_filter !== 'TUR'
    ) {
      return [];
    }

    return jobPlans.map(
      (plan) => ({
        ...plan,
        source_context: {
          ...plan.source_context,
            ...(config.country_filter === 'TUR'
              ? { country_filter: 'TUR' }
              : {}),
          ...(siteUrl === null
            ? {}
            : {
                site_url:
                  siteUrl,
              }),
        },
      }),
    );
  }
  if (sourceId === 'serpapi') {
    if (!Array.isArray(config.queries)) return [];
    try {
      const contexts = config.queries.map((query) => {
        const value = asObject(query);
        return serpApiContextAsJson(
          requireSerpApiJobContext(value, typeof value.job_key === 'string' ? value.job_key : undefined),
        );
      });
      const jobKeys = contexts.map((context) => context.job_key as string);
      if (new Set(jobKeys).size !== jobKeys.length) return [];
      return contexts.map((context) => ({
        source_id: sourceId,
        job_key: context.job_key as string,
        query_group_id: null as string | null,
        source_context: context,
      }));
    } catch {
      return [];
    }
  }
  if (sourceId === 'google-keyword-planner') {
    if (!Array.isArray(config.groups) || typeof config.customer_id !== 'string'
      || !/^\d+$/u.test(config.customer_id) || config.dataset_type !== 'KEYWORD_HISTORICAL_METRICS') {
      return [];
    }

    try {
      const contexts =
        config.groups.map(
          (group) => {
            const context =
              keywordPlannerContextAsJson(
                createKeywordPlannerJobContext(
                  group,
                ),
              );

            if (context.customer_id !== config.customer_id) {
              throw new Error('Keyword Planner Job account does not match the reviewed source.');
            }
            return context;
          },
        );

      const groupIds =
        contexts.map(
          (context) =>
            context.group_id as string,
        );

      if (
        new Set(groupIds).size
          !== groupIds.length
      ) {
        return [];
      }

      return contexts.map(
        (context) => ({
          source_id:
            sourceId,
          job_key:
            context.group_id as string,
          query_group_id:
            null as string | null,
          source_context:
            context,
        }),
      );
    } catch {
      return [];
    }
  }

  if (sourceId === 'google-ads-search-reporting') {
    if (config.task_id === SEARCH_TERMS_PERIOD_TASK_ID) {
      if (!Array.isArray(config.jobs) || config.jobs.length !== 1) return [];
      try {
        const [context] = config.jobs.map(j => requireGoogleAdsReportingJobContext(j, config.customer_id as string));
        if (context.dataset_type !== 'SEARCH_TERMS' || context.dataset_schema_version !== 2 || !('period_time_zone' in context)) return [];
        return [{ source_id: sourceId, job_key: context.dataset_type, query_group_id: null as string | null, source_context: googleAdsReportingContextAsJson(context) }];
      } catch { return []; }
    }
    if (config.task_id === ACTION_CONVERSIONS_TASK_ID) {
      if (!Array.isArray(config.jobs) || !config.jobs.length) return [];
      try {
        const contexts = config.jobs.map(j => requireGoogleAdsReportingJobContext(j, config.customer_id as string));
        if (contexts.some(c => c.dataset_schema_version !== 4)
          || new Set(contexts.map(googleAdsReportingJobKey)).size !== contexts.length) return [];
        return contexts.map(context => ({ source_id: sourceId, job_key: googleAdsReportingJobKey(context), query_group_id: null as string | null, source_context: googleAdsReportingContextAsJson(context) }));
      } catch { return []; }
    }
    if (includesConversionDateTask(config)) return [];
    const conversionDateTask = config.task_id === GOOGLE_ADS_CONVERSION_DATE_TASK_ID;
    if (conversionDateTask && (
      config.dataset_schema_version !== 3
      || config.tasks !== undefined
      || !Array.isArray(config.datasets)
      || config.datasets.length !== GOOGLE_ADS_CONVERSION_DATE_DATASETS.length
      || config.datasets.some((dataset, index) => dataset !== GOOGLE_ADS_CONVERSION_DATE_DATASETS[index])
    )) return [];
    if (
      !Array.isArray(config.datasets)
      || typeof config.customer_id !== 'string'
      || typeof config.requested_date_start !== 'string'
      || typeof config.requested_date_end !== 'string'
    ) {
      return [];
    }

    const customerId =
      config.customer_id;

    const requestedDateStart =
      config.requested_date_start;

    const requestedDateEnd =
      config.requested_date_end;

    try {
      return config.datasets.map((dataset) => {
        const context =
          googleAdsReportingContextAsJson(
            createGoogleAdsReportingJobContext({
              dataset_type:
                dataset as never,
              customer_id:
                customerId as string,
              requested_date_start:
                requestedDateStart as string,
              requested_date_end:
                requestedDateEnd as string,
              dataset_schema_version: conversionDateTask ? 3 : 2,
            }),
          );

        return {
          source_id:
            sourceId,
          job_key:
            context.dataset_type as string,
          query_group_id:
            null as string | null,
          source_context:
            context,
        };
      });
    } catch {
      return [];
    }
  }

  if (sourceId === 'google-ads-change-history') {
    if (
      typeof config.customer_id !== 'string'
      || typeof config.requested_date_start !== 'string'
      || typeof config.requested_date_end !== 'string'
      || typeof config.dataset_type !== 'string'
    ) {
      return [];
    }

    try {
      const context =
        createGoogleAdsChangeHistoryJobContext({
          ...config,
          source_id:
            sourceId,
          dataset_type:
            config.dataset_type as never,
          customer_id:
            config.customer_id,
          requested_date_start:
            config.requested_date_start,
          requested_date_end:
            config.requested_date_end,
          dataset_schema_version:
            1,
        });

      return [{
        source_id:
          sourceId,
        job_key:
          context.dataset_type,
        query_group_id:
          null as string | null,
        source_context:
          { ...context },
      }];
    } catch {
      return [];
    }
  }

  if (sourceId === 'google-ads-configuration') {
    if (
      !Array.isArray(config.datasets)
      || typeof config.customer_id !== 'string'
    ) {
      return [];
    }

    try {
      return config.datasets.map((dataset) => {
        const context =
          googleAdsConfigurationContextAsJson(
            createGoogleAdsConfigurationJobContext({
              dataset_type:
                dataset as never,
              customer_id:
                config.customer_id as string,
            }),
          );

        return {
          source_id:
            sourceId,
          job_key:
            context.dataset_type as string,
          query_group_id:
            null as string | null,
          source_context:
            context,
        };
      });
    } catch {
      return [];
    }
  }

  if (sourceId === 'google-ads-search-terms') {
    if (isGrowthSearchTermsConfiguration(config)) {
      if (!Array.isArray(config.jobs) || config.jobs.length !== GROWTH_SEARCH_TERMS_TASKS.length) return [];
      return config.jobs.map((job, index) => ({ source_id: sourceId, job_key: GROWTH_SEARCH_TERMS_TASKS[index].task_id,
        query_group_id: null as string | null, source_context: job as JsonObject }));
    }
    const jobPlans =
      plans(
        Array.isArray(config.jobs)
          ? config.jobs
          : [{}],
        (_item, index) =>
          `search-terms-${index + 1}`,
      );

    let customerId: string;
    try { customerId = requireSearchTermsCustomerId(config.customer_id, config.jobs); }
    catch { return []; }
    return jobPlans.map(
          (plan) => ({
            ...plan,
            source_context: {
              ...plan.source_context,
              customer_id:
                customerId,
            },
          }),
        );
  }
  if (sourceId === 'current-orders-csv') {
    try { return [{ source_id: sourceId, job_key: 'current-orders-csv', query_group_id: null, source_context: createCurrentOrdersContext(config) }]; }
    catch { return []; }
  }
  if (sourceId === 'ikas-products') {
    if (config.active_snapshot !== undefined) return [];
    try {
      const context =
        ikasProductsContextAsJson(
          createIkasProductsJobContext(
            {
              ...config,
              task_id:
                config.task_id
                ?? IKAS_PRODUCTS_TASK_ID,
              source_id:
                config.source_id
                ?? sourceId,
              source_mode:
                config.source_mode
                ?? IKAS_PRODUCTS_SOURCE_MODE,
            },
          ),
        );

      return [{
        source_id:
          sourceId,
        job_key:
          'ikas-products-current',
        query_group_id:
          null as string | null,
        source_context:
          { ...context },
      }];
    } catch {
      return [];
    }
  }
  if (sourceId === 'google-keyword-planner-csv') {
    try {
      const context =
        keywordPlannerCsvContextAsJson(
          createKeywordPlannerCsvJobContext({
            ...config,
            task_id:
              config.task_id
              ?? KEYWORD_PLANNER_CSV_TASK_ID,
            source_id:
              config.source_id
              ?? sourceId,
            source_mode:
              config.source_mode
              ?? KEYWORD_PLANNER_CSV_SOURCE_MODE,
          }),
        );

      return [{
        source_id:
          sourceId,
        job_key:
          'keyword-planner-manual-current',
        query_group_id:
          null,
        source_context:
          context,
      }];
    } catch {
      return [];
    }
  }
  if (sourceId === 'bitkimark-sitemap') {
    try {
      return resolveBitkimarkSitemapContexts(config).map((context, index) => {
        const pathname = new URL(context.requested_url as string).pathname;
        const name = pathname.split('/').filter(Boolean).at(-1)?.replace(/\.xml$/i, '') ?? 'root';
        const safeName = name.replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '') || 'root';
        return {
          source_id: sourceId,
          job_key: `bitkimark-${index + 1}-${safeName}`,
          query_group_id: null as string | null,
          source_context: context,
        };
      });
    } catch {
      return [];
    }
  }
  return [];
};

export class DesktopMultiSourceController {
  private readonly ikasReviews = new Map<string, DesktopReviewedRunDraft>();
  private readonly gscReviews = new Map<string, { draft: DesktopRunDraft; reviewed: DesktopReviewedRunDraft }>();
  private readonly gscDiscoveries = new Map<string, Promise<boolean>>();
  private readonly exportingRuns = new Set<string>();

  private assertNotExporting(run_id: string): void {
    if (this.exportingRuns.has(run_id)) throw new Error(`Run ${run_id} evidence export is in progress.`);
  }

  private readonly sourceOrder: readonly string[];
  private readonly sourceNames: Record<string, string>;
  private readonly planner: (source_id: string, source_config: Record<string, unknown>) => JobPlan[];
  private readonly now: () => Date;
  private readinessEvaluator: DesktopReadinessReader;

  constructor(private readonly dependencies: DesktopMultiSourceControllerDependencies) {
    this.sourceOrder = dependencies.source_order ?? SUPPORTED_DESKTOP_SOURCE_IDS;
    this.sourceNames = dependencies.source_names ?? {};
    this.planner = dependencies.job_planner ?? productionPlanner;
    this.now = dependencies.now ?? (() => new Date());
    this.readinessEvaluator = dependencies.readiness;
  }

  setReadinessEvaluator(
    evaluator: (
      workspace_id: string,
      source_id: string,
      source_config?: Record<string, unknown>,
    ) => Promise<{ readiness_status: DesktopReadinessStatus }>,
  ): void {
    this.readinessEvaluator = {
      getReadiness: evaluator,
    };
  }

  listWorkspaces() {
    return this.dependencies.repository.listWorkspaces();
  }

  getWorkspaceView(selected_workspace_id: string | null = null): DesktopWorkspaceView {
    const workspaces =
      this.listWorkspaces();

    const defaultWorkspace =
      workspaces.find(
        (workspace) =>
          workspace.workspace_id !==
          'ws_development_migration',
      )
      ?? workspaces[0]
      ?? null;

    const selected =
      selected_workspace_id
      ?? defaultWorkspace?.workspace_id
      ?? null;

    return {
      workspaces,
      selected_workspace_id: selected,
      connections: selected
        ? this.dependencies.repository.listSourceConnections(selected).map((connection) => ({ source_id: connection.source_id, configured: connection.credential_ref !== null }))
        : [],
    };
  }

  async getWorkspaceConnections(
    workspace_id: string,
  ): Promise<DesktopWorkspaceConnectionView[]> {
    const workspace =
      this.dependencies.repository.getWorkspace(
        workspace_id,
      );

    if (!workspace) {
      throw new Error(
        `Unknown Workspace: ${workspace_id}`,
      );
    }

    const connectionBySource =
      new Map(
        this.dependencies.repository
          .listSourceConnections(
            workspace_id,
          )
          .map(
            (connection) => [
              connection.source_id,
              connection,
            ],
          ),
      );

    return Promise.all(
      DESKTOP_CREDENTIAL_MANAGED_SOURCE_IDS.map(
        async (source_id) => {
          const connection =
            connectionBySource.get(
              source_id,
            );

          let credential_status:
            DesktopWorkspaceConnectionView['credential_status'] =
              'NOT_CONFIGURED';

          if (connection?.credential_ref) {
            const credentialAvailability =
              this.dependencies
                .credential_availability;

            if (!credentialAvailability) {
              throw new Error(
                'Credential availability reader is not configured.',
              );
            }

            credential_status =
              await credentialAvailability
                .hasCredential(
                  connection.credential_ref,
                )
                ? 'AVAILABLE'
                : 'MISSING';
          }

          const readiness =
            await this.readinessEvaluator
              .getReadiness(
                workspace_id,
                source_id,
              );

          return {
            source_id,
            credential_status,
            readiness_status:
              readiness.readiness_status,
            ...(source_id === 'google-search-console-query-page' ? {
              site_url: typeof asObject(connection?.safe_metadata).site_url === 'string'
                ? String(asObject(connection?.safe_metadata).site_url) : null,
            } : {}),
            ...(['google-ads-search-reporting', 'google-ads-search-terms', 'google-ads-configuration'].includes(source_id) ? {
              customer_id: typeof asObject(connection?.safe_metadata).customer_id === 'string'
                ? String(asObject(connection?.safe_metadata).customer_id).replace(/-/gu, '')
                : null,
            } : {}),
          };
        },
      ),
    );
  }

  listPresets(workspace_id: string) {
    return this.dependencies.repository.listSavedCollectionPresets(workspace_id);
  }

  createPreset(input: {
    workspace_id: string;
    preset_name: string;
    reusable_configuration: ReusableCollectionConfiguration;
  }) {
    const workspace =
      this.dependencies.repository.getWorkspace(
        input.workspace_id,
      );

    if (!workspace) {
      throw new Error(
        `Unknown Workspace: ${input.workspace_id}`,
      );
    }

    const configuration = cloneConfiguration(input.reusable_configuration);
    const binding = asObject(sourceConfig(configuration, 'google-trends').query_group_binding);
    // A saved copy keeps the approved input version, not its parent's identity.
    if (binding.id === ADS_B_TRENDS_BINDING) delete binding.preset_id;
    return this.dependencies.repository.createSavedCollectionPreset({
      workspace_id: input.workspace_id,
      preset_name: input.preset_name,
      reusable_configuration: configuration,
    });
  }

  createBlogSixPlusOnePreset(workspace_id: string) {
    if (!this.dependencies.repository.getWorkspace(workspace_id)) throw new Error(`Unknown Workspace: ${workspace_id}`);
    const existing = this.listPresets(workspace_id).find((preset) => preset.preset_name === BLOG_AGENTIC_FINALIZE_PRESET_NAME);
    const reusable_configuration = createBlogAgenticContentPreset();
    if (existing) {
      const expectedGa4 = { ...sourceConfig(reusable_configuration, 'google-analytics-4') };
      delete expectedGa4.task_id;
      if (isDeepStrictEqual(sourceConfig(existing.reusable_configuration, 'google-analytics-4'), expectedGa4)) {
        const repaired = cloneConfiguration(existing.reusable_configuration);
        repaired.sources = {
          ...asJsonObjectValue(repaired.sources),
          'google-analytics-4': { ...expectedGa4, task_id: 'google-analytics-4' },
        };
        return this.dependencies.repository.updateSavedCollectionPreset({
          workspace_id,
          preset_id: existing.preset_id,
          preset_name: existing.preset_name,
          reusable_configuration: repaired,
        });
      }
      return existing;
    }
    return this.createPreset({ workspace_id, preset_name: BLOG_AGENTIC_FINALIZE_PRESET_NAME, reusable_configuration });
  }

  updatePreset(input: {
    workspace_id: string;
    preset_id: string;
    preset_name: string;
    reusable_configuration: ReusableCollectionConfiguration;
    ikas_products_file?: string | null;
  }) {
    const workspace = this.dependencies.repository.getWorkspace(
      input.workspace_id,
    );

    if (!workspace) {
      throw new Error(
        `Unknown Workspace: ${input.workspace_id}`,
      );
    }

    const previous = this.dependencies.repository.getSavedCollectionPreset(input.workspace_id, input.preset_id);
    if (!previous) throw new Error('Saved preset is unavailable.');
    const configuration = cloneConfiguration(input.reusable_configuration);
    const previousIkas = sourceConfig(previous.reusable_configuration, 'ikas-products');
    const save = (snapshot?: IkasProductsSnapshot | null) => {
      const sources = asJsonObjectValue(configuration.sources);
      const ikas = { ...sourceConfig(configuration, 'ikas-products') };
      delete ikas.saved_snapshot;
      if (snapshot !== undefined) ikas.saved_snapshot = snapshot;
      else if (Object.hasOwn(previousIkas, 'saved_snapshot')) ikas.saved_snapshot = previousIkas.saved_snapshot;
      if (Object.keys(ikas).length) configuration.sources = { ...sources, 'ikas-products': ikas as JsonObject };
      return this.dependencies.repository.updateSavedCollectionPreset({ workspace_id: input.workspace_id,
        preset_id: input.preset_id, preset_name: input.preset_name, reusable_configuration: configuration });
    };
    if (typeof input.ikas_products_file === 'string') {
      if (!this.dependencies.ikas_snapshots || !this.dependencies.execute_run || !included(configuration, 'ikas-products')) {
        throw new Error('Products import is unavailable for this preset.');
      }
      return this.dependencies.ikas_snapshots.importFile(input.workspace_id, input.ikas_products_file,
        this.dependencies.application_version, this.dependencies.execute_run).then(save);
    }
    return save(input.ikas_products_file === null ? null : undefined);
  }

  deletePreset(
    workspace_id: string,
    preset_id: string,
  ): void {
    const workspace =
      this.dependencies.repository.getWorkspace(
        workspace_id,
      );

    if (!workspace) {
      throw new Error(
        `Unknown Workspace: ${workspace_id}`,
      );
    }

    this.dependencies.repository
      .deleteSavedCollectionPreset(
        workspace_id,
        preset_id,
      );
  }


  getLastRunSettings(workspace_id: string) {
    return this.dependencies.repository.getLastRunSettings(workspace_id);
  }

  listRuns(workspace_id: string) {
    return this.dependencies.repository.listRuns?.(workspace_id) ?? [];
  }

  async createDraft(input: { workspace_id: string; origin: RunDraftOrigin }): Promise<DesktopRunDraft> {
    const workspace = this.dependencies.repository.getWorkspace(input.workspace_id);
    if (!workspace) throw new Error(`Unknown Workspace: ${input.workspace_id}`);
    let configuration: ReusableCollectionConfiguration = {};
    if (input.origin.kind === 'SAVED_PRESET') {
      const preset = this.dependencies.repository.getSavedCollectionPreset(input.workspace_id, input.origin.preset_id);
      if (!preset) throw new Error(`Saved Preset ${input.origin.preset_id} is not available in Workspace ${input.workspace_id}.`);
      configuration = cloneConfiguration(preset.reusable_configuration);
    } else if (input.origin.kind === 'LAST_RUN_SETTINGS') {
      const lastRunSettings =
        this.dependencies.repository.getLastRunSettings(
          input.workspace_id,
        );

      if (!lastRunSettings) {
        throw new Error(
          `Last Run Settings are not available in Workspace ${input.workspace_id}.`,
        );
      }

      configuration =
        cloneConfiguration(
          lastRunSettings.reusable_configuration,
        );
    }
    if (this.dependencies.ikas_snapshots && input.origin.kind !== 'BLANK' && included(configuration, 'ikas-products')) {
      const ikas = sourceConfig(configuration, 'ikas-products');
      configuration = { ...configuration, sources: { ...asJsonObjectValue(configuration.sources),
        'ikas-products': { ...ikas as JsonObject, file_path: null } } };
    }
    const statuses = await Promise.all(this.sourceOrder.map(async source_id => ({
      source_id, ...await this.sourceReadiness(input.workspace_id, source_id, sourceConfig(configuration, source_id)),
    })));

    return {
      workspace_id: input.workspace_id,
      origin: input.origin,
      reusable_configuration: configuration,
      source_cards: this.buildCards(
        input.workspace_id,
        configuration,
        statuses,
      ),
    };
  }

  private gscProperty(draft: DesktopRunDraft): string {
    const page = 'google-search-console-query-page';
    const config = sourceConfig(draft.reusable_configuration, page);
    const includedGscSources = Object.entries(asObject(draft.reusable_configuration.sources))
      .filter(([sourceId, value]) => sourceId.startsWith('google-search-console-') && asObject(value).included === true);
    if (includedGscSources.length !== 1 || includedGscSources[0][0] !== page
      || config.included !== true || Object.keys(config).some(key => !['included', 'task_id', 'site_url'].includes(key))) throw new Error('GSC finality tasks require an unsaved Review with an exact property selection.');
    return requireGscPropertyBinding(config.site_url, asObject(this.dependencies.repository.listSourceConnections(draft.workspace_id)
      .find(entry => entry.source_id === page)?.safe_metadata).site_url);
  }

  private async gscSources(draft: DesktopRunDraft, at: Date): Promise<JsonObject> {
    const page = 'google-search-console-query-page';
    const config = sourceConfig(draft.reusable_configuration, page);
    const siteUrl = this.gscProperty(draft);
    let sources: JsonObject;
    if (config.task_id === GSC_FINALITY_DISCOVERY_TASK) sources = { [page]: discoveryConfiguration(siteUrl, at) };
    else if (config.task_id === GSC_FINALIZED_REPORTS_TASK && this.dependencies.load_gsc_finality) {
      sources = resolveFinalizedGscSources(draft.workspace_id, siteUrl, await this.dependencies.load_gsc_finality(draft.workspace_id, siteUrl), at);
    } else throw new Error('Accepted GSC finality reader or task is unavailable.');
    this.gscProperty(draft);
    if (pacificDate(at) !== pacificDate(this.now())) throw new Error('Pacific calendar day changed; discover and Review again.');
    return sources;
  }

  // Every Review (Quick Run, Home preset, editor preset, Start re-Review) enforces the same preset validation.
  async reviewDraft(draft: DesktopRunDraft): Promise<DesktopReview> {
    const blockers = this.presetExecutionBlockers(draft);
    let review: DesktopReview;
    try {
      review = await this.reviewDraftPlan(draft);
    } catch (error) {
      if (blockers.length === 0) throw error;
      review = {
        workspace: this.dependencies.repository.getWorkspace(draft.workspace_id) ?? { workspace_id: draft.workspace_id } as DesktopReview['workspace'],
        origin: draft.origin, included_sources: [], source_cards: [], job_count: 0, can_start: false,
        blocking_sources: [], planning_blocking_sources: [], reviewed_draft: null,
      };
    }
    if (review.reviewed_draft !== null) {
      // File inputs: capture each file's identity at Review so Start and execution refuse a changed or unavailable file.
      const reviewedSources = asObject(review.reviewed_draft.resolved_configuration.sources);
      let sources: JsonObject = reviewedSources as JsonObject;
      const unavailable: string[] = [];
      for (const sourceId of FILE_IMPORT_REVIEW_SOURCE_IDS) {
        const config = asObject(sources[sourceId]);
        if (typeof config.file_path !== 'string') continue;
        try {
          sources = { ...sources, [sourceId]: { ...config, file_evidence: await this.fileIdentity(config.file_path) } } as JsonObject;
        } catch (error) {
          unavailable.push(`${sourceId} file unavailable: ${error instanceof Error ? error.message : 'could not be read'}`);
        }
      }
      if (unavailable.length > 0) {
        review = { ...review, can_start: false, reviewed_draft: null,
          planning_blocking_sources: [...new Set([...review.planning_blocking_sources, ...FILE_IMPORT_REVIEW_SOURCE_IDS.filter((id) => unavailable.some((reason) => reason.startsWith(id)))])],
          planning_blocking_reasons: [...(review.planning_blocking_reasons ?? []), ...unavailable] };
      } else if (sources !== reviewedSources) {
        const reviewed: DesktopReviewedRunDraft = { ...review.reviewed_draft, resolved_configuration: { ...review.reviewed_draft.resolved_configuration, sources } };
        review = { ...review, reviewed_draft: reviewed };
        // The İkas Review snapshot is compared at Start; keep it identical to the reviewed object that is returned.
        if (included(draft.reusable_configuration, 'ikas-products') && this.dependencies.ikas_snapshots) {
          this.ikasReviews.set(draft.workspace_id, structuredClone(reviewed));
        }
      }
    }
    if (review.reviewed_draft !== null && draft.origin.kind === 'SAVED_PRESET') {
      review = { ...review, reviewed_draft: { ...review.reviewed_draft, origin: draft.origin } };
    }
    if (blockers.length === 0) return review;
    return {
      ...review,
      can_start: false,
      reviewed_draft: null,
      planning_blocking_sources: [...new Set([...review.planning_blocking_sources, ...blockers.map((blocker) => blocker.source_id)])],
      planning_blocking_reasons: blockers.map((blocker) => `${blocker.task_id}: ${blocker.reason}`),
    };
  }

  private async fileIdentity(filePath: string): Promise<FileImportIdentity> {
    return fileImportIdentity((await readFileImportEvidence(filePath)).bytes);
  }

  private presetExecutionBlockers(draft: DesktopRunDraft) {
    return this.configurationBlockers(draft.workspace_id, draft.reusable_configuration);
  }

  // Same validator for every Review and every reviewed Start, so a crafted or stale reviewed draft cannot bypass readiness.
  private configurationBlockers(workspaceId: string, configuration: ReusableCollectionConfiguration) {
    const connections = this.dependencies.repository.listSourceConnections(workspaceId).map((entry) => ({
      source_id: entry.source_id,
      customer_id: typeof asObject(entry.safe_metadata).customer_id === 'string'
        ? String(asObject(entry.safe_metadata).customer_id).replace(/-/gu, '') : null,
      site_url: typeof asObject(entry.safe_metadata).site_url === 'string' ? String(asObject(entry.safe_metadata).site_url) : null,
    }));
    const ctx: PresetTaskContext = {
      connections,
      query_group_ids: this.dependencies.google_trends_query_groups?.map((group) => group.query_group_id) ?? null,
    };
    const entries = Object.values(asObject(configuration.sources)).flatMap((value) => {
      const config = asObject(value);
      const task = typeof config.task_id === 'string' ? findDesktopTask(config.task_id) : undefined;
      return task?.task_kind === 'COLLECTION' && config.included === true
        ? [{ task: { task_id: task.task_id, source_id: task.source_id, date_policy: task.date_policy ?? null }, config: config as JsonObject }] : [];
    });
    return getPresetExecutionBlockers(entries, ctx);
  }

  private async reviewDraftPlan(draft: DesktopRunDraft): Promise<DesktopReview> {
    const requestedDraft = structuredClone(draft);
    const original = draft.reusable_configuration;
    const managesIkas = included(original, 'ikas-products') && this.dependencies.ikas_snapshots !== undefined;
    if (managesIkas) {
      const config = { ...sourceConfigForReview(draft, 'ikas-products') };
      if (Object.hasOwn(config, 'saved_snapshot')) {
        config.file_path = null;
        draft = { ...draft, run_scoped_inputs: { sources: {
          ...asJsonObjectValue(draft.run_scoped_inputs?.sources), 'ikas-products': {},
        } } };
      }
      if (draft.origin.kind !== 'BLANK' && !runScopedSourceConfig(draft, 'ikas-products').file_path) config.file_path = null;
      const status = await this.ikasSnapshotStatus(draft.workspace_id, config);
      const resolved = { ...config };
      delete resolved.active_snapshot;
      if (draft.origin.kind === 'SAVED_PRESET' && Object.hasOwn(config, 'saved_snapshot')) resolved.saved_preset_id = draft.origin.preset_id;
      if (!(typeof config.file_path === 'string' && config.file_path.trim()) && status.status === 'READY') {
        resolved.active_snapshot = status.snapshot;
      }
      draft = { ...draft, reusable_configuration: { ...original, sources: {
        ...asJsonObjectValue(original.sources), 'ikas-products': resolved as JsonObject,
      } } };
    }
    const review = await this.reviewDraftWithScope(draft);
    if (managesIkas) {
      if (review.reviewed_draft) review.reviewed_draft.reusable_configuration = cloneConfiguration(original);
      if (review.reviewed_draft) this.ikasReviews.set(draft.workspace_id, structuredClone(review.reviewed_draft));
      else this.ikasReviews.delete(draft.workspace_id);
    }
    if (this.isFinalizedGsc(requestedDraft.reusable_configuration)) {
      if (review.reviewed_draft) this.gscReviews.set(draft.workspace_id, { draft: requestedDraft, reviewed: structuredClone(review.reviewed_draft) });
      else this.gscReviews.delete(draft.workspace_id);
    } else this.gscReviews.delete(draft.workspace_id);
    return review;
  }

  private isFinalizedGsc(configuration: ReusableCollectionConfiguration): boolean {
    const config = sourceConfig(configuration, 'google-search-console-query-page');
    return config.included === true && config.task_id === GSC_FINALIZED_REPORTS_TASK;
  }

  private async ensureGscFinality(draft: DesktopRunDraft): Promise<boolean> {
    if (!this.isFinalizedGsc(draft.reusable_configuration)) return false;
    const siteUrl = this.gscProperty(draft);
    const page = 'google-search-console-query-page';
    const key = JSON.stringify([draft.workspace_id, siteUrl]);
    const existing = this.gscDiscoveries.get(key);
    if (existing) return existing;
    const operation = (async () => {
      try { await this.gscSources(draft, this.now()); return false; }
      catch (error) {
        if (!this.dependencies.authorize_gsc_discovery || !this.dependencies.execute_gsc_discovery) throw error;
      }
      const at = this.now();
      const support = { ...draft, reusable_configuration: { sources: {
        [page]: { ...sourceConfig(draft.reusable_configuration, page), task_id: GSC_FINALITY_DISCOVERY_TASK } as JsonObject,
      } } };
      const sources = await this.gscSources(support, at);
      const config = sources[page] as JsonObject;
      if ((await this.sourceReadiness(draft.workspace_id, page, config)).readiness_status !== 'READY') {
        throw new Error('GSC discovery prerequisite is not ready; check the Workspace connection.');
      }
      const period = (config.date_ranges as JsonObject[])[0];
      if (!await this.dependencies.authorize_gsc_discovery!({ workspace_id: draft.workspace_id, site_url: siteUrl,
        requested_date_start: period.requested_date_start as string, requested_date_end: period.requested_date_end as string })) {
        throw new Error('GSC discovery authorization was declined; finalized preset planning remains blocked.');
      }
      // Consent may outlive the selected property, connection readiness or Pacific day.
      await this.gscSources(support, at);
      if ((await this.sourceReadiness(draft.workspace_id, page, config)).readiness_status !== 'READY') {
        throw new Error('GSC discovery readiness changed during authorization; Review again.');
      }
      await this.gscSources(support, at);
      // Another accepted discovery may have arrived while consent was pending.
      try { await this.gscSources(draft, this.now()); return false; } catch { /* Discovery is still required. */ }
      this.gscProperty(support);
      if (pacificDate(at) !== pacificDate(this.now())) throw new Error('GSC discovery authorization expired with the Pacific day; Review again.');
      let runId: string;
      try {
        runId = await this.dependencies.execute_gsc_discovery!({ workspace_id: draft.workspace_id,
          source_configuration: config, job_plans: this.buildPlans({ sources }, [page]) });
      } catch (error) { throw new Error(`GSC discovery prerequisite failed: ${error instanceof Error ? error.message : 'execution unavailable'}`); }
      try { await this.gscSources(draft, this.now()); }
      catch { throw new Error(`GSC discovery ${runId} did not establish fresh accepted positive finality for this scope; planning remains blocked. Inspect its preserved Attempt/Validation evidence.`); }
      return true;
    })();
    this.gscDiscoveries.set(key, operation);
    try { return await operation; }
    finally { if (this.gscDiscoveries.get(key) === operation) this.gscDiscoveries.delete(key); }
  }

  private async sourceReadiness(workspaceId: string, sourceId: string, config: Record<string, unknown>) {
    if (sourceId === 'current-orders-csv') {
      try {
        const context = createCurrentOrdersContext(config);
        if (typeof context.accepted_import_artifact_id === 'string') requireAcceptedOrdersImport(this.dependencies.repository, workspaceId, context.accepted_import_artifact_id);
        return { readiness_status: 'READY' as DesktopReadinessStatus };
      } catch {
        return { readiness_status: (config.file_path === undefined && config.accepted_import_artifact_id === undefined ? 'FILE_REQUIRED' : 'CONFIGURATION_REQUIRED') as DesktopReadinessStatus };
      }
    }
    if (sourceId === 'ikas-products' && this.dependencies.ikas_snapshots
      && !(typeof config.file_path === 'string' && config.file_path.trim())) {
      const status = await this.ikasSnapshotStatus(workspaceId, config);
      return { readiness_status: (status.status === 'READY' ? 'READY' : status.status === 'INVALID'
        ? 'CONFIGURATION_REQUIRED' : 'FILE_REQUIRED') as DesktopReadinessStatus,
        ...(status.status === 'READY' ? { active_import: status.snapshot } : {}) };
    }
    return this.readinessEvaluator.getReadiness(workspaceId, sourceId, config);
  }

  private async ikasSnapshotStatus(workspaceId: string, config: Record<string, unknown>): Promise<IkasSnapshotStatus> {
    if (!Object.hasOwn(config, 'saved_snapshot')) return this.dependencies.ikas_snapshots!.status(workspaceId);
    if (config.saved_snapshot === null) return { status: 'NOT_ACTIVATED', snapshot: null };
    try {
      const snapshot = await this.dependencies.ikas_snapshots!.verify(workspaceId, config.saved_snapshot as IkasProductsSnapshot);
      if (!isDeepStrictEqual(snapshot, config.saved_snapshot)) throw new Error('Saved Products reference changed.');
      return { status: 'READY', snapshot };
    } catch { return { status: 'INVALID', snapshot: null }; }
  }

  private async reviewDraftWithScope(draft: DesktopRunDraft): Promise<DesktopReview> {
    const task = sourceConfig(draft.reusable_configuration, 'google-search-console-query-page').task_id;
    if (!included(draft.reusable_configuration, 'google-search-console-query-page')
      || !hasGscFinalityScope(sourceConfig(draft.reusable_configuration, 'google-search-console-query-page'))) return this.reviewResolvedDraft(draft);
    try {
      await this.ensureGscFinality(draft);
      const at = this.now();
      const gscSources = await this.gscSources(draft, at);
      const sources = { ...asJsonObjectValue(draft.reusable_configuration.sources), ...gscSources };
      const result = await this.reviewResolvedDraft({ ...draft, reusable_configuration: { ...draft.reusable_configuration, sources } });
      requireGscPropertyBinding(sourceConfig(draft.reusable_configuration, 'google-search-console-query-page').site_url,
        asObject(this.dependencies.repository.listSourceConnections(draft.workspace_id).find(entry => entry.source_id === 'google-search-console-query-page')?.safe_metadata).site_url);
      if (pacificDate(at) !== pacificDate(this.now())) throw new Error('Pacific day changed during readiness; Review again.');
      return { ...result, reviewed_draft: result.can_start ? {
        ...result.reviewed_draft,
        workspace_id: draft.workspace_id,
        resolved_configuration: result.reviewed_draft?.resolved_configuration
          ?? cloneConfiguration({ ...draft.reusable_configuration, sources }),
        task_id: task === GSC_FINALITY_DISCOVERY_TASK ? GSC_FINALITY_DISCOVERY_TASK : null,
        source_id: task === GSC_FINALITY_DISCOVERY_TASK ? 'google-search-console-query-page' : null,
        included_sources: result.included_sources,
        reference_date: pacificDate(at),
        resolved_at: at.toISOString(),
        reusable_configuration: cloneConfiguration(draft.reusable_configuration),
      } : null };
    } catch (error) {
      const result = await this.reviewResolvedDraft(draft);
      return { ...result, can_start: false, reviewed_draft: null, planning_blocking_sources: ['google-search-console-query-page'],
        planning_blocking_reasons: [error instanceof Error ? error.message : 'GSC finality Review is unavailable.'] };
    }
  }

  private async verifyGscIntent(reviewed: DesktopReviewedRunDraft): Promise<void> {
    const input = sourceConfig(reviewed.reusable_configuration, 'google-search-console-query-page');
    if (!(input.included === true && hasGscFinalityScope(input)) && !Object.values(asObject(reviewed.resolved_configuration.sources)).some(value => asObject(value).included === true && hasGscFinalityScope(asObject(value)))) return;
    const at = new Date(reviewed.resolved_at);
    if (reviewed.reference_date !== pacificDate(at) || at.getTime() > this.now().getTime()) throw new Error('Invalid GSC Review clock.');
    const expected = await this.gscSources({ workspace_id: reviewed.workspace_id, origin: { kind: 'BLANK' }, source_cards: [], reusable_configuration: reviewed.reusable_configuration }, at);
    const actualGscSources = Object.fromEntries(Object.entries(asObject(reviewed.resolved_configuration.sources))
      .filter(([sourceId, value]) => sourceId.startsWith('google-search-console-') && asObject(value).included === true));
    if (!isDeepStrictEqual(expected, actualGscSources) || Object.keys(expected).some(sourceId => !reviewed.included_sources.includes(sourceId))
      || reviewed.source_id !== (input.task_id === GSC_FINALITY_DISCOVERY_TASK ? 'google-search-console-query-page' : null)
      || reviewed.task_id !== (input.task_id === GSC_FINALITY_DISCOVERY_TASK ? GSC_FINALITY_DISCOVERY_TASK : null)) throw new Error('GSC property, proof, dates or Job identities changed; Review again.');
  }

  private async reviewResolvedDraft(draft: DesktopRunDraft): Promise<DesktopReview> {
    const workspace = this.dependencies.repository.getWorkspace(draft.workspace_id);
    if (!workspace) throw new Error(`Unknown Workspace: ${draft.workspace_id}`);
    const statuses = await Promise.all(this.sourceOrder.map(async source_id => ({
      source_id, ...(included(draft.reusable_configuration, source_id)
        ? await this.sourceReadiness(draft.workspace_id, source_id, sourceConfigForReview(draft, source_id))
        : { readiness_status: 'READY' as DesktopReadinessStatus }),
    })));
    const cards = this.buildCards(draft.workspace_id, draft.reusable_configuration, statuses);
    const includedSources = cards.filter((card) => card.included).map((card) => card.source_id);
    const blockingSources = cards.filter((card) => card.included && card.readiness_status !== 'READY').map((card) => card.source_id);
    if (includedSources.includes('google-ads-search-terms')) {
      const connection = this.dependencies.repository.listSourceConnections(draft.workspace_id)
        .find((entry) => entry.source_id === 'google-ads-search-terms');
      try {
        requireSearchTermsAccountBinding(sourceConfig(draft.reusable_configuration, 'google-ads-search-terms').customer_id,
          asObject(connection?.safe_metadata).customer_id, sourceConfig(draft.reusable_configuration, 'google-ads-search-terms').jobs);
      } catch {
        if (!blockingSources.includes('google-ads-search-terms')) blockingSources.push('google-ads-search-terms');
      }
    }
    if (includedSources.includes('google-search-console-query-page')) {
      const config = sourceConfig(draft.reusable_configuration, 'google-search-console-query-page');
      const connection = this.dependencies.repository.listSourceConnections(draft.workspace_id)
        .find((entry) => entry.source_id === 'google-search-console-query-page');
      try { requireGscPropertyBinding(config.site_url, asObject(connection?.safe_metadata).site_url, config.date_ranges, config.tasks); }
      catch { if (!blockingSources.includes('google-search-console-query-page')) blockingSources.push('google-search-console-query-page'); }
    }
    const resolvedAt =
      this.now();

    const referenceDate =
      formatLocalReferenceDate(
        resolvedAt,
      );

    const reviewedDraft =
      this.resolveReviewedDraft(
        draft,
        resolvedAt,
      );

    let executionConfiguration =
      reviewedDraft
        ?.resolved_configuration
      ?? this
        .resolveMultiSourceExecutionConfiguration(
          draft,
          resolvedAt,
        );

    let growthSearchTermsBlocker: string | null = null;
    const growthAdsConfig = sourceConfig(draft.reusable_configuration, 'google-ads-search-terms');
    const growthSearchTerms = includedSources.includes('google-ads-search-terms') && isGrowthSearchTermsConfiguration(growthAdsConfig);
    if (growthSearchTerms) {
      let resolvedAds: JsonObject;
      try { resolvedAds = await this.resolveGrowthSearchTerms(draft.workspace_id, growthAdsConfig, resolvedAt); }
      catch (error) {
        growthSearchTermsBlocker = error instanceof GrowthSearchTermsPlanningError ? error.message
          : 'Growth Search Terms customer metadata or explicit account scope could not be verified.';
        resolvedAds = { ...growthAdsConfig as JsonObject, jobs: [] };
      }
      executionConfiguration = { ...executionConfiguration, sources: {
        ...asJsonObjectValue(executionConfiguration.sources), 'google-ads-search-terms': resolvedAds,
      } };
    }

    const calendarWindowBlockers: string[] = [];
    const blogAdsConfig = sourceConfig(draft.reusable_configuration, 'google-ads-search-terms');
    if (includedSources.includes('google-ads-search-terms') && !growthSearchTerms
      && blogAdsConfig.task_id === 'google-ads-search-terms-30-days') {
      let resolvedAds: JsonObject;
      try { resolvedAds = await this.resolveBlogSearchTerms(draft.workspace_id, blogAdsConfig, resolvedAt); }
      catch (error) {
        calendarWindowBlockers.push(error instanceof Error ? error.message : 'Advertiser timezone could not be resolved.');
        resolvedAds = { ...asJsonObjectValue(asJsonObjectValue(executionConfiguration.sources)['google-ads-search-terms']), jobs: [] };
      }
      executionConfiguration = { ...executionConfiguration, sources: {
        ...asJsonObjectValue(executionConfiguration.sources), 'google-ads-search-terms': resolvedAds,
      } };
    }
    const blogGa4Config = sourceConfig(draft.reusable_configuration, 'google-analytics-4');
    if (includedSources.includes('google-analytics-4') && blogGa4Config.date_policy !== undefined) {
      let resolvedGa4: JsonObject;
      try { resolvedGa4 = await this.resolveBlogGa4Window(draft.workspace_id,
        sourceConfig(executionConfiguration, 'google-analytics-4'), resolvedAt); }
      catch (error) {
        calendarWindowBlockers.push(error instanceof Error ? error.message : 'GA4 property timezone could not be resolved.');
        resolvedGa4 = { ...sourceConfig(executionConfiguration, 'google-analytics-4'), start_date: null, end_date: null };
      }
      executionConfiguration = { ...executionConfiguration, sources: {
        ...asJsonObjectValue(executionConfiguration.sources), 'google-analytics-4': resolvedGa4,
      } };
    }

    const reportingId = 'google-ads-search-reporting';
    const actionTask = includedSources.includes(reportingId)
      && sourceConfig(draft.reusable_configuration, reportingId).task_id === ACTION_CONVERSIONS_TASK_ID;
    let actionBlocker: string | null = null;
    if (actionTask) {
      let actionConfig: JsonObject;
      try {
        if (includedSources.length !== 1) throw new Error('Action-specific reporting must be the only source in its Review.');
        actionConfig = await this.resolveActionReports(draft.workspace_id, sourceConfig(draft.reusable_configuration, reportingId), resolvedAt);
      } catch (error) {
        actionBlocker = error instanceof Error ? error.message : 'Accepted action evidence could not be verified.';
        actionConfig = { included: true, task_id: ACTION_CONVERSIONS_TASK_ID, jobs: [] };
      }
      executionConfiguration = { ...executionConfiguration, sources: { ...asJsonObjectValue(executionConfiguration.sources), [reportingId]: actionConfig } };
    }
    const sixReportTask = includedSources.includes(reportingId)
      && isGoogleAdsSixReportsTask(sourceConfig(draft.reusable_configuration, reportingId).task_id);
    let sixReportBlocker: string | null = null;
    if (sixReportTask) {
      let reporting: JsonObject;
      try {
        if (includedSources.length !== 1) throw new Error('Six SEARCH reports require a separate unsaved Review.');
        reporting = await this.resolveSixReports(draft.workspace_id, sourceConfig(draft.reusable_configuration, reportingId), resolvedAt);
      } catch (error) {
        sixReportBlocker = error instanceof Error ? error.message : 'Six SEARCH reports could not be verified; Review again.';
        reporting = { included: true, jobs: [] };
      }
      executionConfiguration = { ...executionConfiguration, sources: {
        ...asJsonObjectValue(executionConfiguration.sources), [reportingId]: reporting,
      } };
    }

    const periodTask = includedSources.includes(reportingId)
      && sourceConfig(draft.reusable_configuration, reportingId).task_id === SEARCH_TERMS_PERIOD_TASK_ID;
    let periodBlocker: string | null = null;
    if (periodTask) {
      let period: JsonObject;
      try {
        if (includedSources.length !== 1) throw new Error('Search Terms explicit period must be the only source in its Review.');
        period = await this.resolveSearchTermsPeriodReports(draft.workspace_id, sourceConfig(draft.reusable_configuration, reportingId), resolvedAt);
      } catch (error) {
        periodBlocker = error instanceof Error ? error.message : 'Search Terms explicit period could not be verified; Review again.';
        period = { included: true, task_id: SEARCH_TERMS_PERIOD_TASK_ID, jobs: [] };
      }
      executionConfiguration = { ...executionConfiguration, sources: {
        ...asJsonObjectValue(executionConfiguration.sources), [reportingId]: period,
      } };
    }

    const changeHistoryId = 'google-ads-change-history';
    let changeHistoryBlocker: string | null = null;
    if (includedSources.includes(changeHistoryId)) {
      let history: JsonObject;
      try { history = await this.resolveChangeHistory(draft.workspace_id, sourceConfig(draft.reusable_configuration, changeHistoryId), resolvedAt); }
      catch (error) {
        changeHistoryBlocker = error instanceof Error ? error.message : 'Change History metadata or dates could not be verified; Review again.';
        history = { included: true, jobs: [] };
      }
      executionConfiguration = { ...executionConfiguration, sources: {
        ...asJsonObjectValue(executionConfiguration.sources), [changeHistoryId]: history,
      } };
    }

    const plans =
      this.buildPlans(
        executionConfiguration,
        includedSources,
      );

    const plannedSourceIds =
      new Set(
        plans.map(
          (plan) =>
            plan.source_id,
        ),
      );
    if (sourceConfig(executionConfiguration, 'ikas-products').active_snapshot !== undefined) plannedSourceIds.add('ikas-products');

    const growthSourceIds = [
      'google-ads-search-reporting',
      'google-ads-search-terms',
      'google-ads-change-history',
      'google-ads-configuration',
      'google-analytics-4',
      'google-keyword-planner',
      'google-search-console-query',
      'google-search-console-query-page',
      'google-trends',
    ];

    const isGoogleAdsGrowthConfiguration =
      growthSourceIds.every(
        (sourceId) =>
          included(
            draft.reusable_configuration,
            sourceId,
          ),
      );

    const executionSources =
      asJsonObjectValue(
        executionConfiguration.sources,
      );

    const growthProviderTargetFieldBySource =
      new Map<string, string>([
        ['google-ads-search-reporting', 'customer_id'],
        ['google-ads-search-terms', 'customer_id'],
        ['google-ads-change-history', 'customer_id'],
        ['google-ads-configuration', 'customer_id'],
        ['google-keyword-planner', 'customer_id'],
        ['google-analytics-4', 'property_id'],
        ['google-search-console-query', 'site_url'],
        ['google-search-console-query-page', 'site_url'],
      ]);

    const missingGrowthProviderTargetSources =
      isGoogleAdsGrowthConfiguration
        ? includedSources.filter(
            (sourceId) => {
              const targetField =
                growthProviderTargetFieldBySource
                  .get(
                    sourceId,
                  );

              if (targetField === undefined) {
                return false;
              }

              const value =
                asJsonObjectValue(
                  executionSources[sourceId],
                )[targetField];

              return typeof value === 'string'
                ? value.trim().length === 0
                : true;
            },
          )
        : [];

    const planningBlockingSources =
      includedSources.filter(
        (sourceId) =>
          plannedSourceIds.has(
            sourceId,
          ) === false
          || (sourceId === 'google-ads-search-terms' && includedSources.length === 1
            && typeof sourceConfig(draft.reusable_configuration, sourceId).task_id === 'string'
            && reviewedDraft === null)
          || (sourceId === 'google-ads-search-reporting'
            && includedSources.length > 1
            && sourceConfig(draft.reusable_configuration, sourceId).task_id
              === GOOGLE_ADS_CONVERSION_DATE_TASK_ID)
          || missingGrowthProviderTargetSources
            .includes(
              sourceId,
            ),
      );

    const reportingConfig = sourceConfig(
      draft.reusable_configuration,
      'google-ads-search-reporting',
    );
    let conversionDateBlocker: string | null = null;
    if (planningBlockingSources.includes('google-ads-search-reporting')) {
      if (includesConversionDateTask(reportingConfig)) {
        conversionDateBlocker = 'Google Ads standard and conversion-date tasks cannot share the same Run because their Jobs collide.';
      } else if (reportingConfig.task_id === GOOGLE_ADS_CONVERSION_DATE_TASK_ID
        && includedSources.length > 1) {
        conversionDateBlocker = 'Conversion-Date Performance is a separate task; multi-source presets are not supported.';
      }
    }

    const canStart =
      blockingSources.length === 0
      && planningBlockingSources.length === 0
      && plans.length > 0;

    const multiSourceReviewedDraft:
      DesktopReviewedRunDraft | null =
        includedSources.length > 1
        && canStart
          ? {
              workspace_id:
                draft.workspace_id,
              task_id:
                null,
              source_id:
                null,
              included_sources: [
                ...includedSources,
              ],
              reference_date:
                referenceDate,
              resolved_at:
                resolvedAt.toISOString(),
              reusable_configuration:
                cloneConfiguration(
                  draft.reusable_configuration,
                ),
              resolved_configuration:
                cloneConfiguration(
                  executionConfiguration,
                ),
            }
          : null;

    return {
      workspace,
      origin:
        draft.origin,
      included_sources:
        includedSources,
      source_cards:
        cards,
      job_count:
        plans.length,
      can_start:
        canStart,
      blocking_sources:
        blockingSources,
      planning_blocking_sources:
        planningBlockingSources,
      ...(conversionDateBlocker === null ? {} : {
        planning_blocking_reasons: [conversionDateBlocker],
      }),
      ...(growthSearchTermsBlocker === null ? {} : {
        planning_blocking_reasons: [...(conversionDateBlocker === null ? [] : [conversionDateBlocker]), growthSearchTermsBlocker],
      }),
      ...(changeHistoryBlocker === null ? {} : {
        planning_blocking_reasons: [conversionDateBlocker, growthSearchTermsBlocker, changeHistoryBlocker].filter((reason): reason is string => reason !== null),
      }),
      ...(sixReportBlocker === null ? {} : { planning_blocking_reasons: [sixReportBlocker] }),
      ...(calendarWindowBlockers.length === 0 ? {} : { planning_blocking_reasons: [
        ...(growthSearchTermsBlocker === null ? [] : [growthSearchTermsBlocker]),
        ...(changeHistoryBlocker === null ? [] : [changeHistoryBlocker]),
        ...(sixReportBlocker === null ? [] : [sixReportBlocker]), ...calendarWindowBlockers,
      ] }),
      ...(actionBlocker === null ? {} : { planning_blocking_reasons: [actionBlocker] }),
      ...(periodBlocker === null ? {} : { planning_blocking_reasons: [periodBlocker] }),
      reviewed_draft:
        actionTask ? actionBlocker === null && canStart ? {
          workspace_id: draft.workspace_id, task_id: ACTION_CONVERSIONS_TASK_ID, source_id: reportingId,
          included_sources: includedSources, reference_date: sourceConfig(executionConfiguration, reportingId).reference_date as string,
          resolved_at: resolvedAt.toISOString(), reusable_configuration: cloneConfiguration(draft.reusable_configuration),
          resolved_configuration: cloneConfiguration(executionConfiguration),
        } : null : sixReportTask ? sixReportBlocker === null ? {
          workspace_id: draft.workspace_id, task_id: sourceConfig(draft.reusable_configuration, reportingId).task_id as string, source_id: reportingId,
          included_sources: includedSources, reference_date: sourceConfig(executionConfiguration, reportingId).reference_date as string,
          resolved_at: resolvedAt.toISOString(), reusable_configuration: cloneConfiguration(draft.reusable_configuration),
          resolved_configuration: cloneConfiguration(executionConfiguration),
        } : null : periodTask ? periodBlocker === null && canStart ? {
          workspace_id: draft.workspace_id, task_id: SEARCH_TERMS_PERIOD_TASK_ID, source_id: reportingId,
          included_sources: includedSources, reference_date: sourceConfig(executionConfiguration, reportingId).reference_date as string,
          resolved_at: resolvedAt.toISOString(), reusable_configuration: cloneConfiguration(draft.reusable_configuration),
          resolved_configuration: cloneConfiguration(executionConfiguration),
        } : null : includedSources.length > 1
          ? multiSourceReviewedDraft
          : growthSearchTerms && canStart ? {
              workspace_id: draft.workspace_id, task_id: null, source_id: 'google-ads-search-terms',
              included_sources: includedSources, reference_date: sourceConfig(executionConfiguration, 'google-ads-search-terms').reference_date as string,
              resolved_at: resolvedAt.toISOString(), reusable_configuration: cloneConfiguration(draft.reusable_configuration),
              resolved_configuration: cloneConfiguration(executionConfiguration),
            }
          : includedSources.includes(changeHistoryId) ? canStart ? {
              workspace_id: draft.workspace_id, task_id: changeHistoryId, source_id: changeHistoryId,
              included_sources: includedSources, reference_date: sourceConfig(executionConfiguration, changeHistoryId).reference_date as string,
              resolved_at: resolvedAt.toISOString(), reusable_configuration: cloneConfiguration(draft.reusable_configuration),
              resolved_configuration: cloneConfiguration(executionConfiguration),
            } : null : reviewedDraft,
    };
  }

  private async renewGscReviewAtStart(draft: DesktopReviewedRunDraft): Promise<DesktopReview | null> {
    if (!this.dependencies.authorize_gsc_discovery || !this.dependencies.execute_gsc_discovery) return null;
    const issued = this.gscReviews.get(draft.workspace_id);
    if (!issued && !this.isFinalizedGsc(draft.reusable_configuration)) return null;
    // The saved-preset origin is additive Run metadata, not reviewed scope; it is excluded from the frozen-intent comparison.
    const withoutOrigin = (value: DesktopReviewedRunDraft): DesktopReviewedRunDraft => ({ ...value, origin: undefined });
    if (!issued || !isDeepStrictEqual(withoutOrigin(issued.reviewed), withoutOrigin(draft))) throw new Error('GSC frozen Review intent changed or was not issued in this session; Review again.');
    const refreshed = await this.ensureGscFinality(issued.draft);
    const expected = await this.gscSources(issued.draft, this.now());
    const actual = Object.fromEntries(Object.entries(asObject(draft.resolved_configuration.sources))
      .filter(([id, value]) => id.startsWith('google-search-console-') && asObject(value).included === true));
    return refreshed || !isDeepStrictEqual(expected, actual) ? this.reviewDraft(issued.draft) : null;
  }

  async startDraft(
    draft:
      DesktopRunDraft
      | DesktopReviewedRunDraft,
  ): Promise<DesktopDraftStartResult> {
    if (
      'resolved_configuration'
      in draft
    ) {
      const renewed = await this.renewGscReviewAtStart(draft);
      if (renewed) return { review_required: renewed };
      return this.startReviewedDraft(
        draft,
      );
    }

    if (this.gscReviews.has(draft.workspace_id) && this.dependencies.authorize_gsc_discovery && this.dependencies.execute_gsc_discovery
      && Object.entries(asObject(draft.reusable_configuration.sources)).some(([id, value]) => id.startsWith('google-search-console-') && asObject(value).included === true)) {
      throw new Error('GSC requires the issued frozen Review intent before Start; Review again.');
    }
    if (Object.values(asObject(draft.reusable_configuration.sources)).some(value => asObject(value).included === true && hasGscFinalityScope(asObject(value)))) throw new Error('GSC requires the exact frozen Review intent before Start.');
    const review = await this.reviewDraft(draft);
    if (!review.can_start) throw new Error(`Run cannot start; included sources are not ready: ${review.blocking_sources.join(', ') || 'no source selected'}.`);
    if (review.reviewed_draft?.task_id === ACTION_CONVERSIONS_TASK_ID
      || isGoogleAdsSixReportsTask(review.reviewed_draft?.task_id)
      || sourceConfig(review.reviewed_draft?.resolved_configuration ?? {}, 'ikas-products').active_snapshot !== undefined
      || review.included_sources.includes('google-keyword-planner')
      || review.included_sources.includes('google-ads-change-history')
      || review.included_sources.length > 1 && review.included_sources.some(id => GROWTH_ADS_ACCOUNT_SOURCE_IDS.includes(id))
      || review.included_sources.includes('google-ads-search-terms')
        && isGrowthSearchTermsConfiguration(sourceConfig(draft.reusable_configuration, 'google-ads-search-terms'))) {
      if (review.reviewed_draft === null) throw new Error('Managed source planning requires a valid reviewed account and scope.');
      return this.startReviewedDraft(review.reviewed_draft);
    }

    const executionConfiguration =
      this.resolveMultiSourceExecutionConfiguration(
        draft,
        this.now(),
      );

    const plans =
      this.buildPlans(
        executionConfiguration,
        review.included_sources,
      );

    // Additive: records which saved collection started this Run so Collections can list its Runs after reopening.
    const collectionOrigin = review.origin.kind === 'SAVED_PRESET'
      ? { collection_origin: { kind: 'SAVED_PRESET', preset_id: review.origin.preset_id } }
      : {};
    const configurationSnapshot = {
      ...cloneConfiguration(
        executionConfiguration,
      ),
      ...collectionOrigin,
      resolved_at:
        this.now().toISOString(),
      workspace_id:
        draft.workspace_id,
    };
    const reserved = this.dependencies.repository.reserveRunFromJobPlans({
      workspace_id: draft.workspace_id,
      application_version: this.dependencies.application_version,
      configuration_snapshot: configurationSnapshot,
      reusable_configuration: cloneConfiguration(draft.reusable_configuration),
      job_plans: plans,
    });
    if (this.dependencies.execute_run) {
      void this.dependencies.execute_run(reserved.run.run_id).catch((error: unknown) => {
        console.error('Run execution stopped.', reserved.run.run_id, error instanceof Error ? error.name : 'UnknownError');
        // Core persistence remains authoritative; renderer reads persisted state.
      });
    }
    return {
      run: reserved.run,
      jobs: reserved.jobs,
      completed_jobs: 0,
      failed_jobs: 0,
      can_resume: false,
      can_retry: false,
      can_cancel: false,
    };
  }

  private async startReviewedDraft(
    reviewedDraft:
      DesktopReviewedRunDraft,
  ): Promise<DesktopDraftStartResult> {
    const workspace =
      this.dependencies.repository
        .getWorkspace(
          reviewedDraft.workspace_id,
        );

    if (!workspace) {
      throw new Error(
        `Unknown Workspace: ${reviewedDraft.workspace_id}`,
      );
    }

    const reusableTrends = asJsonObjectValue(asJsonObjectValue(reviewedDraft.reusable_configuration.sources)['google-trends']);
    const resolvedTrends = sourceConfig(reviewedDraft.resolved_configuration, 'google-trends');
    if (included(reviewedDraft.resolved_configuration, 'google-trends')
      && (reviewedDraft.task_id === 'google-trends-interest-over-time'
        || reusableTrends.task_id === 'google-trends-interest-over-time'
        || resolvedTrends.task_id === 'google-trends-interest-over-time')) {
      const singleSource = reviewedDraft.included_sources.length === 1;
      const expected = this.resolveReviewedDraft({
        workspace_id: reviewedDraft.workspace_id,
        origin: typeof asObject(resolvedTrends.query_group_binding).preset_id === 'string'
          ? { kind: 'SAVED_PRESET', preset_id: asObject(resolvedTrends.query_group_binding).preset_id as string }
          : { kind: 'BLANK' },
        source_cards: [],
        reusable_configuration: singleSource ? reviewedDraft.reusable_configuration
          : { sources: { 'google-trends': reusableTrends } },
      }, new Date(reviewedDraft.resolved_at));
      const expectedScope = singleSource ? expected?.resolved_configuration
        : expected && sourceConfig(expected.resolved_configuration, 'google-trends');
      const reviewedScope = singleSource ? reviewedDraft.resolved_configuration : resolvedTrends;
      if (expected === null || !isDeepStrictEqual(expectedScope, reviewedScope)) {
        throw new Error('Reviewed Google Trends scope changed or is invalid; Review again before Start.');
      }
    }

    const statuses = await Promise.all(this.sourceOrder.map(async source_id => ({
      source_id, ...(included(reviewedDraft.resolved_configuration, source_id)
        ? await this.sourceReadiness(reviewedDraft.workspace_id, source_id, sourceConfig(reviewedDraft.resolved_configuration, source_id))
        : { readiness_status: 'READY' as DesktopReadinessStatus }),
    })));

    const cards =
      this.buildCards(
        reviewedDraft.workspace_id,
        reviewedDraft
          .resolved_configuration,
        statuses,
      );

    const resolvedIncludedSources =
      cards
        .filter(
          (card) =>
            card.included,
        )
        .map(
          (card) =>
            card.source_id,
        );

    const includedSources = [
      ...reviewedDraft
        .included_sources,
    ];

    const includedSourceSet =
      new Set(
        includedSources,
      );

    if (includedSources.length > 1
      && sourceConfig(reviewedDraft.resolved_configuration, 'google-ads-search-reporting').task_id
        === GOOGLE_ADS_CONVERSION_DATE_TASK_ID) {
      throw new Error('Conversion-Date Performance must be reviewed as a separate task.');
    }

    const missingResolvedSources =
      includedSources.filter(
        (sourceId) =>
          !resolvedIncludedSources
            .includes(
              sourceId,
            ),
      );

    const unexpectedResolvedSources =
      resolvedIncludedSources.filter(
        (sourceId) =>
          !includedSourceSet.has(
            sourceId,
          ),
      );

    if (
      missingResolvedSources.length > 0
      || unexpectedResolvedSources.length > 0
    ) {
      throw new Error(
        'Reviewed Run source set does not match resolved configuration.',
      );
    }

    const blockingSources =
      cards
        .filter(
          (card) =>
            includedSourceSet.has(
              card.source_id,
            )
            && card.readiness_status
              !== 'READY',
        )
        .map(
          (card) =>
            card.source_id,
        );

    const kwpSourceId = 'google-keyword-planner';
    if (included(reviewedDraft.resolved_configuration, kwpSourceId)
      || included(reviewedDraft.reusable_configuration, kwpSourceId)
      || reviewedDraft.task_id === KEYWORD_PLANNER_TASK_ID) {
      const expected = this.resolveReviewedDraft({
        workspace_id: reviewedDraft.workspace_id,
        origin: { kind: 'BLANK' },
        source_cards: [],
        reusable_configuration: { sources: {
          [kwpSourceId]: asJsonObjectValue(asJsonObjectValue(reviewedDraft.reusable_configuration.sources)[kwpSourceId]),
        } },
      }, new Date(reviewedDraft.resolved_at));
      if (expected === null || !reviewedDraft.included_sources.includes(kwpSourceId)
        || !isDeepStrictEqual(sourceConfig(expected.resolved_configuration, kwpSourceId),
          sourceConfig(reviewedDraft.resolved_configuration, kwpSourceId))) {
        throw new Error('Reviewed Keyword Planner account or scope changed or is invalid; Review again before Start.');
      }
    }

    const adsSourceId = 'google-ads-search-terms';
    const reusableAds = asJsonObjectValue(asJsonObjectValue(reviewedDraft.reusable_configuration.sources)[adsSourceId]);
    const resolvedAds = sourceConfig(reviewedDraft.resolved_configuration, adsSourceId);
    if ((included(reviewedDraft.reusable_configuration, adsSourceId) || includedSources.includes(adsSourceId))
      && (isGrowthSearchTermsConfiguration(reusableAds) || isGrowthSearchTermsConfiguration(resolvedAds))) {
      const expected = await this.resolveGrowthSearchTerms(reviewedDraft.workspace_id, reusableAds, new Date(reviewedDraft.resolved_at));
      if (!includedSources.includes(adsSourceId) || !isDeepStrictEqual(expected, resolvedAds)) {
        throw new Error('Reviewed Growth Search Terms metadata, account or scope changed; Review again before Start.');
      }
    } else if (includedSources.includes(adsSourceId) && reusableAds.task_id === 'google-ads-search-terms-30-days') {
      const expected = await this.resolveBlogSearchTerms(reviewedDraft.workspace_id, reusableAds, new Date(reviewedDraft.resolved_at));
      if (!isDeepStrictEqual(expected, resolvedAds)
        || reportingAdvertiserDate(this.now(), expected.time_zone as string) !== expected.reference_date) {
        throw new Error('Reviewed Blog Search Terms account, advertiser timezone or 30-day scope changed; Review again.');
      }
    } else if (included(reviewedDraft.resolved_configuration, adsSourceId)
      && (typeof reusableAds.task_id === 'string' || typeof resolvedAds.task_id === 'string'
        || reviewedDraft.source_id === adsSourceId && reviewedDraft.task_id !== null)) {
      const expected = this.resolveReviewedDraft({
        workspace_id: reviewedDraft.workspace_id, origin: { kind: 'BLANK' }, source_cards: [],
        reusable_configuration: { sources: { [adsSourceId]: reusableAds } },
      }, new Date(reviewedDraft.resolved_at));
      const singleSource = reviewedDraft.included_sources.length === 1;
      if (expected === null
        || !isDeepStrictEqual(sourceConfig(expected.resolved_configuration, adsSourceId), resolvedAds)
        || singleSource && (reviewedDraft.source_id !== adsSourceId
          || reviewedDraft.task_id !== expected.task_id || reviewedDraft.reference_date !== expected.reference_date)) {
        throw new Error('Reviewed Search Terms account or scope changed or is invalid; Review again before Start.');
      }
    }

    const reusableGa4 = sourceConfig(reviewedDraft.reusable_configuration, 'google-analytics-4');
    if (includedSources.includes('google-analytics-4') && reusableGa4.date_policy !== undefined) {
      const expected = await this.resolveBlogGa4Window(reviewedDraft.workspace_id,
        sourceConfig(reviewedDraft.resolved_configuration, 'google-analytics-4'), new Date(reviewedDraft.resolved_at));
      const resolvedGa4 = sourceConfig(reviewedDraft.resolved_configuration, 'google-analytics-4');
      if (expected.time_zone !== resolvedGa4.time_zone || expected.reference_date !== resolvedGa4.reference_date
        || expected.start_date !== resolvedGa4.start_date || expected.end_date !== resolvedGa4.end_date
        || reportingAdvertiserDate(this.now(), expected.time_zone as string) !== expected.reference_date) {
        throw new Error('Reviewed GA4 property timezone or 28-day scope changed; Review again before Start.');
      }
    }

    const reportingId = 'google-ads-search-reporting';
    const reusableReporting = sourceConfig(reviewedDraft.reusable_configuration, reportingId);
    const resolvedReporting = sourceConfig(reviewedDraft.resolved_configuration, reportingId);
    const actionTask = [reviewedDraft.task_id, reusableReporting.task_id, resolvedReporting.task_id].includes(ACTION_CONVERSIONS_TASK_ID);
    if (actionTask) {
      const expected = await this.resolveActionReports(reviewedDraft.workspace_id, reusableReporting, new Date(reviewedDraft.resolved_at));
      if (includedSources.length !== 1 || includedSources[0] !== reportingId || reviewedDraft.source_id !== reportingId
        || reviewedDraft.task_id !== ACTION_CONVERSIONS_TASK_ID || reviewedDraft.reference_date !== expected.reference_date
        || !isDeepStrictEqual(expected, resolvedReporting)) throw new Error('Reviewed action metadata, account, windows, actions or date basis changed; Review again before Start.');
    }
    const readinessBlockers = this.configurationBlockers(reviewedDraft.workspace_id, reviewedDraft.reusable_configuration);
    if (readinessBlockers.length > 0) {
      throw new Error(`Run cannot start: ${readinessBlockers.map((blocker) => `${blocker.task_id}: ${blocker.reason}`).join('; ')}. Review again.`);
    }
    for (const sourceId of FILE_IMPORT_REVIEW_SOURCE_IDS) {
      const config = sourceConfig(reviewedDraft.resolved_configuration, sourceId);
      if (typeof config.file_path !== 'string' || config.file_evidence === undefined) continue;
      const expected = requireFileImportIdentity(config.file_evidence);
      const current = await this.fileIdentity(config.file_path).catch(() => {
        throw new Error(`Reviewed ${sourceId} file is unavailable; Review again before Start.`);
      });
      if (!isDeepStrictEqual(current, expected)) throw new Error(`Reviewed ${sourceId} file changed after Review; Review again before Start.`);
    }
    const sixReportTask = isGoogleAdsSixReportsTask(reviewedDraft.task_id)
      || isGoogleAdsSixReportsTask(reusableReporting.task_id)
      || isGoogleAdsSixReportsTask(resolvedReporting.task_id)
      || resolvedReporting.metadata_evidence !== undefined;
    if (sixReportTask) {
      const expected = await this.resolveSixReports(reviewedDraft.workspace_id, reusableReporting, new Date(reviewedDraft.resolved_at));
      if (includedSources.length !== 1 || includedSources[0] !== reportingId || reviewedDraft.source_id !== reportingId
        || reviewedDraft.task_id !== expected.task_id || reviewedDraft.reference_date !== expected.reference_date
        || !isDeepStrictEqual(expected, resolvedReporting)) {
        throw new Error('Reviewed six SEARCH reports account, dates, queries or Job identities changed; Review again before Start.');
      }
    }

    if (
      [reviewedDraft.task_id, reusableReporting.task_id, resolvedReporting.task_id].includes(SEARCH_TERMS_PERIOD_TASK_ID)
    ) {
      const expected = await this.resolveSearchTermsPeriodReports(reviewedDraft.workspace_id, reusableReporting, new Date(reviewedDraft.resolved_at));
      if (includedSources.length !== 1 || includedSources[0] !== reportingId || reviewedDraft.source_id !== reportingId
        || reviewedDraft.task_id !== SEARCH_TERMS_PERIOD_TASK_ID || reviewedDraft.reference_date !== expected.reference_date
        || !isDeepStrictEqual(expected, resolvedReporting)) throw new Error('Reviewed Search Terms explicit period changed; Review again before Start.');
      if (resolvedReporting.customer_id !== this.reportingAccount(reviewedDraft.workspace_id)
        || reportingAdvertiserDate(this.now(), resolvedReporting.time_zone as string) !== reviewedDraft.reference_date) {
        throw new Error('Reviewed Search Terms period account or advertiser day expired; Review again before Start.');
      }
    }

    let changeHistoryContext: ReturnType<typeof createGoogleAdsChangeHistoryJobContext> | null = null;
    if (includedSources.includes('google-ads-change-history')) {
      const id = 'google-ads-change-history';
      const expected = await this.resolveChangeHistory(reviewedDraft.workspace_id,
        sourceConfig(reviewedDraft.reusable_configuration, id), new Date(reviewedDraft.resolved_at));
      if (!isDeepStrictEqual(expected, sourceConfig(reviewedDraft.resolved_configuration, id))) {
        throw new Error('Reviewed Change History dates, metadata or account changed; Review again before Start.');
      }
      changeHistoryContext = createGoogleAdsChangeHistoryJobContext(sourceConfig(reviewedDraft.resolved_configuration, id));
    }

    const plans =
      this.buildPlans(
        reviewedDraft
          .resolved_configuration,
        includedSources,
      );

    if (includedSources.includes('google-ads-search-terms')) {
      const connection = this.dependencies.repository.listSourceConnections(reviewedDraft.workspace_id)
        .find((entry) => entry.source_id === 'google-ads-search-terms');
      requireSearchTermsAccountBinding(sourceConfig(reviewedDraft.resolved_configuration, 'google-ads-search-terms').customer_id,
        asObject(connection?.safe_metadata).customer_id, sourceConfig(reviewedDraft.resolved_configuration, 'google-ads-search-terms').jobs);
      requireSearchTermsAccountBinding(sourceConfig(reviewedDraft.reusable_configuration, 'google-ads-search-terms').customer_id,
        asObject(connection?.safe_metadata).customer_id, sourceConfig(reviewedDraft.reusable_configuration, 'google-ads-search-terms').jobs);
    }

    if (includedSources.includes('google-search-console-query-page')) {
      const connection = this.dependencies.repository.listSourceConnections(reviewedDraft.workspace_id)
        .find((entry) => entry.source_id === 'google-search-console-query-page');
      for (const configuration of [reviewedDraft.resolved_configuration, reviewedDraft.reusable_configuration]) {
        const config = sourceConfig(configuration, 'google-search-console-query-page');
        requireGscPropertyBinding(config.site_url, asObject(connection?.safe_metadata).site_url, config.date_ranges, config.tasks);
      }
    }

    if (reviewedDraft.task_id === GOOGLE_ADS_CONVERSION_DATE_TASK_ID) {
      const reviewedCustomerId = sourceConfig(
        reviewedDraft.resolved_configuration,
        'google-ads-search-reporting',
      ).customer_id;
      const connection = this.dependencies.repository.listSourceConnections(
        reviewedDraft.workspace_id,
      ).find((entry) => entry.source_id === 'google-ads-search-reporting');
      const currentCustomerId = asObject(connection?.safe_metadata).customer_id;
      if (typeof currentCustomerId !== 'string'
        || currentCustomerId.replace(/-/gu, '') !== reviewedCustomerId) {
        throw new Error('Reviewed Google Ads account changed; Review again before Start.');
      }
    }

    const plannedSourceIds =
      new Set(
        plans.map(
          (plan) =>
            plan.source_id,
        ),
      );

    const planningBlockingSources =
      includedSources.filter(
        (sourceId) =>
          !plannedSourceIds.has(
            sourceId,
          ) && !(sourceId === 'ikas-products' && sourceConfig(reviewedDraft.resolved_configuration, sourceId).active_snapshot !== undefined),
      );

    const startBlockingSources = [
      ...new Set([
        ...blockingSources,
        ...planningBlockingSources,
      ]),
    ];

    if (
      startBlockingSources.length > 0
      || plans.length === 0
    ) {
      throw new Error(
        `Run cannot start; included sources are not ready: ${startBlockingSources.join(', ') || 'no source selected'}.`,
      );
    }

    let configurationSnapshot:
      JsonObject;

    if (
      reviewedDraft.source_id === null
    ) {
      if (
        reviewedDraft.task_id !== null
      ) {
        throw new Error(
          'Reviewed Run root task/source identity is inconsistent.',
        );
      }

      if (includedSources.length <= 1) {
        throw new Error(
          'Multi-source reviewed Run must contain more than one included source.',
        );
      }

      configurationSnapshot = {
        ...cloneConfiguration(
          reviewedDraft
            .resolved_configuration,
        ),
        workspace_id:
          reviewedDraft.workspace_id,
        task_id:
          null,
        source_id:
          null,
        reference_date:
          reviewedDraft.reference_date,
        resolved_at:
          reviewedDraft.resolved_at,
      };
    } else if (
      reviewedDraft.task_id === null
    ) {
      if (
        includedSources.length !== 1
        || includedSources[0]
          !== reviewedDraft.source_id
      ) {
        throw new Error(
          'Reviewed Run root task/source identity is inconsistent.',
        );
      }

      configurationSnapshot = {
        ...cloneConfiguration(
          reviewedDraft
            .resolved_configuration,
        ),
        workspace_id:
          reviewedDraft.workspace_id,
        task_id:
          null,
        source_id:
          reviewedDraft.source_id,
        reference_date:
          reviewedDraft.reference_date,
        resolved_at:
          reviewedDraft.resolved_at,
      };
    } else {
      const reusableSource =
        sourceConfig(
          reviewedDraft
            .reusable_configuration,
          reviewedDraft.source_id,
        );

      const resolvedSource =
        sourceConfig(
          reviewedDraft
            .resolved_configuration,
          reviewedDraft.source_id,
        );

      const dateRanges =
        Array.isArray(
          resolvedSource.date_ranges,
        )
          ? resolvedSource.date_ranges
          : [];

      const firstDateRange =
        asObject(
          dateRanges[0],
        );

      const requestedDateStart =
        typeof resolvedSource
          .requested_date_start === 'string'
          ? resolvedSource
              .requested_date_start
          : typeof firstDateRange
              .requested_date_start === 'string'
            ? firstDateRange
                .requested_date_start
            : null;

      const requestedDateEnd =
        typeof resolvedSource
          .requested_date_end === 'string'
          ? resolvedSource
              .requested_date_end
          : typeof firstDateRange
              .requested_date_end === 'string'
            ? firstDateRange
                .requested_date_end
            : null;

      configurationSnapshot = {
        ...cloneConfiguration(
          reviewedDraft
            .resolved_configuration,
        ),
        workspace_id:
          reviewedDraft.workspace_id,
        task_id:
          reviewedDraft.task_id,
        source_id:
          reviewedDraft.source_id,
        reference_date:
          reviewedDraft.reference_date,
        resolved_at:
          reviewedDraft.resolved_at,
        date_policy:
          reviewedDraft.source_id === 'google-ads-search-terms' && resolvedSource.date_policy === 'EXPLICIT'
            ? 'EXPLICIT'
            : typeof reusableSource
            .date_policy === 'string'
            ? reusableSource.date_policy
            : null,
        requested_date_start:
          requestedDateStart,
        requested_date_end:
          requestedDateEnd,
      };
    }

    if (
      reviewedDraft.source_id
        === 'google-trends'
      && configurationSnapshot.search_type
        === 'WEB_SEARCH'
      && configurationSnapshot.selection_type
        === 'SEARCH_TERM'
    ) {
      configurationSnapshot.search_type =
        'Web Search';

      configurationSnapshot.selection_type =
        'Search Term';
    }

    if (includedSources.length > 1) {
      for (const sourceId of includedSources.filter(id => GROWTH_ADS_ACCOUNT_SOURCE_IDS.includes(id))) {
        const expected = this.resolveGrowthAdsAccount(reviewedDraft.workspace_id,
          sourceConfig(reviewedDraft.reusable_configuration, sourceId).customer_id);
        if (sourceConfig(reviewedDraft.resolved_configuration, sourceId).customer_id !== expected) {
          throw new Error('Reviewed Growth Ads account changed or does not match the Workspace connection; Review again before Start.');
        }
      }
    }

    if (changeHistoryContext !== null) {
      if (changeHistoryContext.customer_id !== this.resolveGrowthAdsAccount(reviewedDraft.workspace_id,
        sourceConfig(reviewedDraft.reusable_configuration, 'google-ads-change-history').customer_id)) {
        throw new Error('Reviewed Change History account changed; Review again before Start.');
      }
      assertGoogleAdsChangeHistoryPeriod(changeHistoryContext, this.now());
    }

    if (actionTask && (resolvedReporting.customer_id !== this.reportingAccount(reviewedDraft.workspace_id)
      || reportingAdvertiserDate(this.now(), resolvedReporting.time_zone as string) !== reviewedDraft.reference_date)) {
      throw new Error('Reviewed action-report advertiser day or account changed; Review again before Start.');
    }
    if (sixReportTask && (resolvedReporting.customer_id !== this.reportingAccount(reviewedDraft.workspace_id)
      || reportingAdvertiserDate(this.now(), resolvedReporting.time_zone as string) !== reviewedDraft.reference_date)) {
      throw new Error('Reviewed six SEARCH reports account or advertiser day expired; Review again before Start.');
    }

    // The saved-preset origin is additive Run metadata stamped after the İkas Review is stored; compare scope without it.
    const withoutOrigin = (value: DesktopReviewedRunDraft | undefined) => (value === undefined ? undefined : { ...value, origin: undefined as unknown });
    if (included(reviewedDraft.reusable_configuration, 'ikas-products') && this.dependencies.ikas_snapshots
      && !isDeepStrictEqual(withoutOrigin(this.ikasReviews.get(reviewedDraft.workspace_id)), withoutOrigin(reviewedDraft))) {
      throw new Error('Products import Review changed or is unavailable; Review again.');
    }
    const reusedIkas = sourceConfig(reviewedDraft.resolved_configuration, 'ikas-products').active_snapshot;
    if (reusedIkas !== undefined) {
      const config = sourceConfig(reviewedDraft.resolved_configuration, 'ikas-products');
      const status = await this.ikasSnapshotStatus(reviewedDraft.workspace_id, config);
      if (status.status !== 'READY' || !isDeepStrictEqual(status.snapshot, reusedIkas)) throw new Error('Saved Products import changed or is unavailable; Review again.');
      if (typeof config.saved_preset_id === 'string') {
        const preset = this.dependencies.repository.getSavedCollectionPreset(reviewedDraft.workspace_id, config.saved_preset_id);
        if (!preset || !isDeepStrictEqual(sourceConfig(preset.reusable_configuration, 'ikas-products').saved_snapshot, config.saved_snapshot)) {
          throw new Error('Preset Products selection changed; Review again.');
        }
      }
    }
    const renewedGsc = await this.renewGscReviewAtStart(reviewedDraft);
    if (renewedGsc) return { review_required: renewedGsc };
    await this.verifyGscIntent(reviewedDraft);
    const reserved =
      this.dependencies.repository
        .reserveRunFromJobPlans({
          workspace_id:
            reviewedDraft.workspace_id,
          application_version:
            this.dependencies
              .application_version,
          configuration_snapshot:
            reviewedDraft.origin?.kind === 'SAVED_PRESET'
              && this.dependencies.repository.getSavedCollectionPreset(reviewedDraft.workspace_id, reviewedDraft.origin.preset_id)
              ? { ...configurationSnapshot, collection_origin: { kind: 'SAVED_PRESET', preset_id: reviewedDraft.origin.preset_id } }
              : configurationSnapshot,
          reusable_configuration:
            cloneConfiguration(
              reviewedDraft
                .reusable_configuration,
            ),
          job_plans:
            plans,
        });

    if (
      this.dependencies.execute_run
    ) {
      void this.dependencies
        .execute_run(
          reserved.run.run_id,
        )
        .catch((error: unknown) => {
          console.error('Run execution stopped.', reserved.run.run_id, error instanceof Error ? error.name : 'UnknownError');
          // Core persistence remains authoritative;
          // renderer reads persisted state.
        });
    }

    return {
  run: reserved.run,
  jobs: reserved.jobs,
  completed_jobs: 0,
  failed_jobs: 0,
  can_resume: false,
  can_retry: false,
  can_cancel: false,
};
  }
  getRunState(run_id: string): DesktopRunState {
    const run =
      this.dependencies.repository
        .getRun(
          run_id,
        );

    if (!run) {
      throw new Error(
        'Unknown Run: ' + run_id,
      );
    }

    const jobs =
      this.dependencies.repository
        .listJobs(
          run_id,
        );

    const job_attempts =
      jobs.flatMap((job) => (
        this.dependencies.repository.listAttempts?.(job.job_id) ?? []
      )).map((attempt) => ({
        job_id: attempt.job_id,
        attempt_number: attempt.attempt_number,
        execution_status: attempt.execution_status,
        error_code: attempt.error_code,
        started_at: attempt.started_at,
        completed_at: attempt.completed_at,
      }));

    const plan =
      new ResumePlanner(
        this.dependencies.repository as never,
      ).planRun(
        run.workspace_id,
        run_id,
      );

    const isActive = this.exportingRuns.has(run_id) ||
      this.dependencies
        .is_run_active?.(
          run_id,
        ) === true;

    const retryPolicy =
      new RetryPolicy({
        max_attempts: 2,
      });

    const can_resume =
      isActive === false
      && (
        plan?.jobs.some(
          (jobPlan) =>
            jobPlan.action
              === 'RECONCILE_REQUIRED'
            && jobPlan.candidate_artifact
              === null
            && (
              jobPlan.job.execution_status
                === 'RUNNING'
              || jobPlan.job.execution_status
                === 'VALIDATING'
            ),
        ) ?? false
      );

    const can_retry =
      isActive === false
      && (
        plan?.jobs.some(
          (jobPlan) =>
            jobPlan.action
              === 'RETRY_CANDIDATE'
            && retryPolicy
              .canStartAnotherAttempt(
                jobPlan.job,
              ),
        ) ?? false
      );

      const can_cancel =
  !isTerminalRunStatus(
    run.run_status,
  )
  && (
    isActive
      ? this.dependencies
          .can_cancel_run?.(
            run_id,
          ) === true
      : true
  );

    return {
      run,
      jobs,
      job_attempts,
      completed_jobs:
        jobs.filter(
          (job) =>
            job.execution_status
              === 'COMPLETED',
        ).length,
      failed_jobs:
        jobs.filter(
          (job) =>
            job.execution_status
              === 'FAILED',
        ).length,
      can_resume,
      can_retry,
      can_cancel,
      can_export: !isActive && this.dependencies.package_directory !== undefined
        && canExportRunEvidence(run.run_status, jobs, job_attempts)
        && (isTerminalRunStatus(run.run_status) || this.dependencies.load_export !== undefined),
    };
  }

  async cancelRun(
  run_id: string,
): Promise<DesktopRunState> {
  this.assertNotExporting(run_id);
  const run =
    this.dependencies.repository
      .getRun(
        run_id,
      );

  if (!run) {
    throw new Error(
      `Unknown Run: ${run_id}`,
    );
  }

  if (
    isTerminalRunStatus(
      run.run_status,
    )
  ) {
    throw new Error(
      `Run ${run_id} cannot be cancelled from ${run.run_status}.`,
    );
  }

  const isActive =
    this.dependencies
      .is_run_active?.(
        run_id,
      ) === true;

  if (
    isActive
    && this.dependencies
      .can_cancel_run?.(
        run_id,
      ) !== true
  ) {
    throw new Error(
      `Run ${run_id} is active but has no safe physical cancellation capability.`,
    );
  }

  if (
    isActive
    && !this.dependencies
      .cancel_active_run
  ) {
    throw new Error(
      'Active Run cancellation is unavailable.',
    );
  }

  const repository =
    this.dependencies.repository as
      DesktopMultiSourceRepository & {
        transitionJobExecution(
          job_id: string,
          next_status:
            'CANCELLED',
          options?: {
            error_code?:
              string;
            error_message?:
              string;
          },
        ): unknown;
      };

  let jobs: ReturnType<
    DesktopMultiSourceRepository['listJobs']
  >;

  if (isActive) {
    await this.dependencies
      .cancel_active_run!(
        run_id,
      );

    const persistedRun =
      repository.getRun(
        run_id,
      );

    jobs = repository.listJobs(
      run_id,
    );

    if (!persistedRun) {
      throw new Error(
        `Unknown Run: ${run_id}`,
      );
    }

    if (
      isTerminalRunStatus(
        persistedRun.run_status,
      )
    ) {
      return this.getRunState(
        run_id,
      );
    }
  } else {
    jobs = repository.listJobs(
      run_id,
    );
  }

  const cancellableStatuses =
    new Set([
      'PENDING',
      'RUNNING',
      'VALIDATING',
      'MANUAL_ACTION_REQUIRED',
      'RETRY_PENDING',
    ]);

  for (const job of jobs) {
    if (
      !cancellableStatuses.has(
        job.execution_status,
      )
    ) {
      continue;
    }

    repository
      .transitionJobExecution(
        job.job_id,
        'CANCELLED',
      );
  }

  new RunManager(
  this.dependencies.repository as never,
).cancelRun(
  run_id,
);

  return this.getRunState(
    run_id,
  );
}
  async openAcceptedArtifact(
    run_id: string,
    job_id: string,
  ): Promise<void> {
    const run = this.dependencies.repository.getRun(run_id);
    if (!run) throw new Error(`Unknown Run: ${run_id}`);

    const job = this.dependencies.repository
      .listJobs(run_id)
      .find((candidate) => candidate.job_id === job_id);
    if (!job) throw new Error(`Unknown Job ${job_id} in Run ${run_id}.`);
    if (job.accepted_artifact_id === null) {
      throw new Error(`Job ${job_id} has no accepted artifact.`);
    }

    const artifact = this.dependencies.repository
      .getArtifact(job.accepted_artifact_id);
    if (
      artifact === null
      || artifact.run_id !== run_id
      || artifact.job_id !== job_id
      || artifact.source_id !== job.source_id
      || artifact.artifact_kind !== 'RAW_SOURCE_FILE'
      || (
        artifact.artifact_state !== 'ACCEPTED'
        && artifact.artifact_state !== 'ACCEPTED_WITH_WARNING'
      )
    ) {
      throw new Error(`Job ${job_id} accepted artifact is invalid.`);
    }

    if (!this.dependencies.open_accepted_artifact) {
      throw new Error('Accepted evidence opening is unavailable.');
    }

    await this.dependencies.open_accepted_artifact(artifact);
  }
  async retryFailed(run_id: string): Promise<DesktopRunState> {
    this.assertNotExporting(run_id);
    const run = this.dependencies.repository.getRun(run_id);
    if (!run) throw new Error(`Unknown Run: ${run_id}`);

    const plan = new ResumePlanner(
      this.dependencies.repository as never,
    ).planRun(
      run.workspace_id,
      run_id,
    );

    if (!plan) {
      throw new Error(
        `Run ${run_id} is not retryable in its Workspace.`,
      );
    }

    if (!this.dependencies.execute_retry) {
      throw new Error(
        'Core retry execution is unavailable.',
      );
    }

    const retryCandidate = plan.jobs.find(
      (jobPlan) =>
        jobPlan.action === 'RETRY_CANDIDATE',
    );

    if (!retryCandidate) {
      throw new Error(
        `Run ${run_id} has no retry candidate.`,
      );
    }

    const coordinator =
      new ReconciliationCoordinator(
        this.dependencies.repository as never,
        new RetryPolicy({
          max_attempts: 2,
        }),
      );

    const retry =
      coordinator.apply(
        retryCandidate,
      );

    if (
      retry.outcome !== 'RETRY_STARTED' ||
      retry.attempt === null
    ) {
      throw new Error(
        `Run ${run_id} retry could not start: ${retry.outcome}.`,
      );
    }

    void this.dependencies.execute_retry(
      run_id,
      retryCandidate.job.job_id,
      retry.attempt,
    ).catch(() => {
      // Core persistence remains authoritative;
      // renderer reads persisted state.
    });

    return this.getRunState(run_id);
  }

  async resumeInterrupted(
    run_id: string,
  ): Promise<DesktopRunState> {
    this.assertNotExporting(run_id);
    const run =
      this.dependencies.repository
        .getRun(
          run_id,
        );

    if (!run) {
      throw new Error(
        'Unknown Run: ' + run_id,
      );
    }

    if (
      this.dependencies
        .is_run_active?.(
          run_id,
        ) === true
    ) {
      throw new Error(
        'Run '
        + run_id
        + ' is still owned by active in-process execution.',
      );
    }

    const plan =
      new ResumePlanner(
        this.dependencies.repository as never,
      ).planRun(
        run.workspace_id,
        run_id,
      );

    if (!plan) {
      throw new Error(
        'Run '
        + run_id
        + ' is not resumable in its Workspace.',
      );
    }

    const interruptedPlans =
      plan.jobs.filter(
        (jobPlan) =>
          jobPlan.action ===
            'RECONCILE_REQUIRED',
      );

    if (
      interruptedPlans.length === 0
    ) {
      throw new Error(
        'Run '
        + run_id
        + ' has no interrupted work to reconcile.',
      );
    }

    const unsafePlan =
      interruptedPlans.find(
        (jobPlan) =>
          jobPlan.candidate_artifact
            !== null
          || (
            jobPlan.job
              .execution_status
              !== 'RUNNING'
            && jobPlan.job
              .execution_status
              !== 'VALIDATING'
          ),
      );

    if (unsafePlan) {
      throw new Error(
        'Run '
        + run_id
        + ' has interrupted work requiring manual reconciliation.',
      );
    }

    const coordinator =
      new ReconciliationCoordinator(
        this.dependencies.repository as never,
        new RetryPolicy({
          max_attempts: 2,
        }),
      );

    for (
      const jobPlan
      of interruptedPlans
    ) {
      const reconciliation =
        coordinator.apply(
          jobPlan,
        );

      if (
        reconciliation.outcome
          !== 'RETRY_PENDING'
        && reconciliation.outcome
          !== 'RETRY_EXHAUSTED'
      ) {
        throw new Error(
          'Run '
          + run_id
          + ' could not reconcile interrupted Job '
          + jobPlan.job.job_id
          + ': '
          + reconciliation.outcome
          + '.',
        );
      }
    }

    new RunManager(
      this.dependencies.repository as never,
    ).refreshRunStatus(
      run_id,
    );

    return this.getRunState(
      run_id,
    );
  }

  async continueManual(
    run_id: string,
  ): Promise<DesktopRunState> {
    this.assertNotExporting(run_id);
    const run =
      this.dependencies.repository
        .getRun(
          run_id,
        );

    if (!run) {
      throw new Error(
        `Unknown Run: ${run_id}`,
      );
    }

    const plan =
      new ResumePlanner(
        this.dependencies.repository as never,
      ).planRun(
        run.workspace_id,
        run_id,
      );

    if (!plan) {
      throw new Error(
        `Run ${run_id} is not resumable in its Workspace.`,
      );
    }

    if (!this.dependencies.execute_continue) {
      throw new Error(
        'Core continuation execution is unavailable.',
      );
    }

    const manualJob =
      plan.jobs.find(
        (jobPlan) =>
          jobPlan.action ===
            'BLOCKED_MANUAL_ACTION',
      );

    if (!manualJob) {
      throw new Error(
        `Run ${run_id} has no manual-action Job to continue.`,
      );
    }

    const continuationRepository =
      this.dependencies.repository as
        DesktopMultiSourceRepository & {
          transitionJobExecution(
            job_id: string,
            next_status: 'RUNNING',
          ): unknown;
          listAttempts(
            job_id: string,
          ): AttemptRecord[];
        };

    continuationRepository
      .transitionJobExecution(
        manualJob.job.job_id,
        'RUNNING',
      );

    new RunManager(
      this.dependencies.repository as never,
    ).refreshRunStatus(
      run_id,
    );

    const continuedAttempt =
      continuationRepository
        .listAttempts(
          manualJob.job.job_id,
        )
        .at(-1);

    if (
      continuedAttempt === undefined
      || continuedAttempt
        .execution_status !==
          'RUNNING'
    ) {
      throw new Error(
        `Run ${run_id} manual continuation has no active attempt for Job ${manualJob.job.job_id}.`,
      );
    }

    void this.dependencies
      .execute_continue(
        run_id,
        manualJob.job.job_id,
        continuedAttempt,
      )
      .catch(() => {
        // Core persistence remains authoritative;
        // renderer reads persisted state.
      });

    return this.getRunState(
      run_id,
    );
  }

  buildPackage(run_id: string, mode: DataPackageMode, datasets: Parameters<typeof buildDataPackage>[0]['datasets']): DataPackage {
    const state = this.getRunState(run_id);
    return buildDataPackage({ run: state.run, jobs: state.jobs, datasets, mode });
  }

  async exportRun(run_id: string, mode: DataPackageMode): Promise<DesktopDataPackageExportResult>;
  async exportRun(run_id: string, mode: DataPackageMode, select_parent: () => Promise<string | null>): Promise<DesktopDataPackageExportResult | null>;
  async exportRun(run_id: string, mode: DataPackageMode, select_parent?: () => Promise<string | null>): Promise<DesktopDataPackageExportResult | null> {
    if (!this.dependencies.package_directory) throw new Error('Data Package export is unavailable.');
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(run_id) || !['ALL', 'SUCCESSFUL_ONLY'].includes(mode)) throw new Error('Unsafe Data Package export path or mode.');
    this.assertNotExporting(run_id);
    const run = structuredClone(this.dependencies.repository.getRun(run_id));
    if (run === null) throw new Error(`Unknown Run: ${run_id}`);
    const jobs = structuredClone(this.dependencies.repository.listJobs(run_id));
    if (this.dependencies.is_run_active?.(run_id) || !canExportRunEvidence(run.run_status, jobs)) {
      throw new Error(`Run ${run_id} is not terminal or stable for evidence export.`);
    }
    const partial = run.run_status === 'RETRY_REQUIRED';
    if (partial && !this.dependencies.load_export) throw new Error('Partial export requires verified raw evidence and a stable snapshot.');
    if (select_parent && !this.dependencies.load_export) throw new Error('Native Run export requires verified raw evidence and provenance.');
    this.exportingRuns.add(run_id);
    try {
      // Desktop IPC always supplies native selection; internal legacy callers retain their storage root.
      const parent = select_parent ? await select_parent() : undefined;
      if (parent === null) return null;
      const exportRoot = parent === undefined ? `${this.dependencies.package_directory}/${run_id}/exports`
        : await resolveDataPackageExportDirectory(parent, `${createRunExportFolderName(run)}/exports`, this.dependencies.package_directory);
      const loaded = this.dependencies.load_export ? await this.dependencies.load_export(run_id) : undefined;
      if (!loaded && !this.dependencies.load_datasets) throw new Error('Data Package dataset loading is unavailable.');
      const datasets = loaded?.datasets ?? await this.dependencies.load_datasets!(run_id);
      if (this.dependencies.is_run_active?.(run_id) || !isDeepStrictEqual(run, this.dependencies.repository.getRun(run_id))
        || !isDeepStrictEqual(jobs, this.dependencies.repository.listJobs(run_id))
        || loaded?.snapshot && (!isDeepStrictEqual(run, loaded.snapshot.run) || !isDeepStrictEqual(jobs, loaded.snapshot.jobs))) {
        throw new Error('Run evidence changed during export; a stable snapshot is required.');
      }
      if (partial && (!loaded?.snapshot || !/^[a-f0-9]{64}$/u.test(loaded.snapshot.snapshot_id) || loaded.raw.files.length === 0)) {
        throw new Error('Partial export requires accepted raw evidence and a verified snapshot.');
      }
      const dataPackage = buildDataPackage({ run, jobs, datasets, mode });
      if (loaded?.snapshot) dataPackage.manifest.snapshot_id = loaded.snapshot.snapshot_id;
      const destination = partial ? `partial/${dataPackage.manifest.snapshot_id}/${mode.toLowerCase()}` : `${loaded ? 'raw/' : ''}${mode.toLowerCase()}`;
      const directory = `${exportRoot}/${destination}`;
      await writeDataPackage(directory, dataPackage, loaded?.raw);
      const result: DesktopDataPackageExportResult = {
        export_directory: directory,
        dataset_count: dataPackage.datasets.length,
        failed_count: dataPackage.manifest.failed_jobs,
      };
      if (!loaded) return result;
      const files = loaded.raw.files;
      const unavailable = loaded.raw.jobs.length - files.length;
      const noData = files.filter((file) => file.validation_status === 'NO_DATA').length;
      const lowData = files.filter((file) => file.validation_status === 'LOW_DATA').length;
      return {
        ...result,
        raw_file_count: files.length,
        normalized_file_count: dataPackage.datasets.length,
        unavailable_evidence_count: unavailable,
        normalization_unavailable_count: files.filter((file) => file.normalization_status === 'UNAVAILABLE').length,
        no_data_file_count: noData,
        low_data_file_count: lowData,
        collection_status: unavailable > 0 || !['COMPLETED', 'COMPLETED_WITH_WARNINGS'].includes(run.run_status)
          ? 'INCOMPLETE'
          : run.run_status === 'COMPLETED_WITH_WARNINGS' || noData > 0 || lowData > 0
            ? 'COMPLETE_WITH_WARNINGS'
            : 'COMPLETE',
      };
    } finally {
      this.exportingRuns.delete(run_id);
    }
  }

  private reportingAccount(workspaceId: string): string {
    const connection = this.dependencies.repository.listSourceConnections(workspaceId)
      .find(entry => entry.source_id === 'google-ads-search-reporting');
    return resolveGrowthAdsCustomerId(undefined, asObject(connection?.safe_metadata).customer_id);
  }

  private async resolveActionReports(workspaceId: string, config: Record<string, unknown>, at: Date): Promise<JsonObject> {
    const customerId = resolveGrowthAdsCustomerId(config.customer_id, this.reportingAccount(workspaceId));
    if (!this.dependencies.load_ads_actions || !this.dependencies.load_ads_customer_metadata
      || typeof config.action_artifact_id !== 'string') throw new Error('Accepted action and advertiser metadata readers are required.');
    const metadata = await this.dependencies.load_ads_customer_metadata(workspaceId, customerId);
    const actions = await this.dependencies.load_ads_actions(workspaceId, customerId, config.action_artifact_id);
    if (customerId !== this.reportingAccount(workspaceId)) throw new Error('Advertiser account changed during Review; Review again.');
    return resolveActionConversionsReview(workspaceId, config, customerId, at, metadata, actions);
  }

  private async resolveSearchTermsPeriodReports(workspaceId: string, config: Record<string, unknown>, at: Date): Promise<JsonObject> {
    const customerId = this.reportingAccount(workspaceId);
    if (!this.dependencies.load_ads_customer_metadata) throw new Error('ACCEPTED customer metadata reader is unavailable.');
    const evidence = await this.dependencies.load_ads_customer_metadata(workspaceId, customerId);
    if (customerId !== this.reportingAccount(workspaceId)) throw new Error('Advertiser account changed during Review; Review again.');
    return resolveSearchTermsPeriodReview(workspaceId, config, customerId, at, evidence);
  }

  private async resolveSixReports(workspaceId: string, config: Record<string, unknown>, at: Date): Promise<JsonObject> {
    const customerId = this.reportingAccount(workspaceId);
    if (!this.dependencies.load_ads_customer_metadata) throw new Error('ACCEPTED customer metadata reader is unavailable.');
    const evidence = await this.dependencies.load_ads_customer_metadata(workspaceId, customerId);
    return resolveSixReportReview(workspaceId, config, customerId, at, evidence);
  }

  private resolveGrowthAdsAccount(workspaceId: string, selected: unknown): string {
    const connection = this.dependencies.repository.listSourceConnections(workspaceId)
      .find(entry => entry.source_id === 'google-ads-search-terms');
    return resolveGrowthAdsCustomerId(selected, asObject(connection?.safe_metadata).customer_id);
  }

  private async resolveGrowthSearchTerms(workspaceId: string, config: Record<string, unknown>, resolvedAt: Date): Promise<JsonObject> {
    const connection = this.dependencies.repository.listSourceConnections(workspaceId)
      .find(entry => entry.source_id === 'google-ads-search-terms');
    const customerId = requireSearchTermsAccountBinding(config.customer_id, asObject(connection?.safe_metadata).customer_id, config.jobs);
    if (!this.dependencies.load_ads_customer_metadata) throw new GrowthSearchTermsPlanningError('Accepted customer metadata reader is unavailable; Growth Review is blocked.');
    const evidence = await this.dependencies.load_ads_customer_metadata(workspaceId, customerId);
    if (evidence.some(item => item.workspace_id !== workspaceId)) throw new GrowthSearchTermsPlanningError('Customer metadata belongs to another Workspace.');
    return resolveGrowthSearchTermsConfiguration(config, resolvedAt, evidence);
  }

  private async resolveBlogSearchTerms(workspaceId: string, config: Record<string, unknown>, resolvedAt: Date): Promise<JsonObject> {
    const connection = this.dependencies.repository.listSourceConnections(workspaceId)
      .find(entry => entry.source_id === 'google-ads-search-terms');
    const customerId = requireSearchTermsAccountBinding(config.customer_id, asObject(connection?.safe_metadata).customer_id);
    if (config.task_id !== 'google-ads-search-terms-30-days' || config.date_policy !== 'TODAY_MINUS_30_TO_YESTERDAY'
      || config.requested_date_start !== undefined || config.requested_date_end !== undefined || config.jobs !== undefined) {
      throw new Error('Blog Search Terms requires the fixed 30 completed-day task without supplied dates or Jobs.');
    }
    if (!this.dependencies.load_ads_customer_metadata) throw new Error('Accepted advertiser timezone metadata is unavailable.');
    const evidence = await this.dependencies.load_ads_customer_metadata(workspaceId, customerId);
    if (evidence.length === 0 || evidence.some(item => item.workspace_id !== workspaceId
      || item.customer_id !== customerId || item.validation_status !== 'VALID')
      || new Set(evidence.map(item => item.time_zone)).size !== 1) {
      throw new Error('Accepted advertiser timezone metadata is missing, inconsistent or belongs to another scope.');
    }
    const timeZone = evidence[0].time_zone;
    const referenceDate = reportingAdvertiserDate(resolvedAt, timeZone);
    const range = resolveSearchTermsDateRange(config, 'TODAY_MINUS_30_TO_YESTERDAY', referenceDate);
    const frozenEvidence = structuredClone(evidence) as unknown as JsonObject[];
    const job = { ...createSearchTermsJobContext(range, customerId), time_zone: timeZone, metadata_evidence: frozenEvidence };
    return { ...config as JsonObject, ...range, customer_id: customerId, task_id: 'google-ads-search-terms',
      source_id: 'google-ads-search-terms', source_mode: 'search_term_view', campaign_type: 'SEARCH',
      reference_date: referenceDate, time_zone: timeZone, jobs: [job] };
  }

  private async resolveBlogGa4Window(workspaceId: string, config: Record<string, unknown>, resolvedAt: Date): Promise<JsonObject> {
    if (config.date_policy !== 'TODAY_MINUS_28_TO_YESTERDAY' && config.date_policy !== 'TODAY_MINUS_30_TO_YESTERDAY') {
      throw new Error('Blog GA4 requires a supported completed-day date policy.');
    }
    const connection = this.dependencies.repository.listSourceConnections(workspaceId)
      .find(entry => entry.source_id === 'google-analytics-4');
    const connectedProperty = asObject(connection?.safe_metadata).property_id;
    if (typeof config.property_id !== 'string' || !/^\d+$/u.test(config.property_id)
      || config.property_id !== connectedProperty) throw new Error('Selected GA4 property does not match the Workspace connection.');
    if (!this.dependencies.load_ga4_property_timezone) throw new Error('GA4 property timezone metadata is unavailable.');
    const suppliedTimeZone = await this.dependencies.load_ga4_property_timezone(workspaceId, config.property_id);
    const timeZone = new Intl.DateTimeFormat('en', { timeZone: suppliedTimeZone }).resolvedOptions().timeZone;
    const referenceDate = reportingAdvertiserDate(resolvedAt, timeZone);
    const range = resolveDesktopDatePolicy(config.date_policy, referenceDate);
    return { ...config as JsonObject, time_zone: timeZone, reference_date: referenceDate,
      start_date: range.requested_date_start, end_date: range.requested_date_end };
  }

  private async resolveChangeHistory(workspaceId: string, config: Record<string, unknown>, resolvedAt: Date): Promise<JsonObject> {
    const customerId = this.resolveGrowthAdsAccount(workspaceId, config.customer_id);
    if (!this.dependencies.load_ads_customer_metadata) throw new Error('Change History ACCEPTED customer metadata reader is unavailable.');
    const evidence = await this.dependencies.load_ads_customer_metadata(workspaceId, customerId);
    if (evidence.some(item => item.workspace_id !== workspaceId)) throw new Error('Change History customer metadata belongs to another Workspace.');
    return resolveGoogleAdsChangeHistoryConfiguration({ ...config, customer_id: customerId }, resolvedAt, evidence);
  }

  private resolveMultiSourceExecutionConfiguration(
    draft: DesktopRunDraft,
    resolvedAt: Date,
  ): ReusableCollectionConfiguration {
    const reusableConfiguration =
      cloneConfiguration(
        draft.reusable_configuration,
      );

    const includedSourceIds =
      this.sourceOrder.filter(
        (sourceId) =>
          included(
            reusableConfiguration,
            sourceId,
          ),
      );

    if (includedSourceIds.length === 1 && includedSourceIds[0] === 'google-keyword-planner') {
      const reviewed = this.resolveReviewedDraft(draft, resolvedAt);
      if (reviewed !== null) return reviewed.resolved_configuration;
      const sources = asJsonObjectValue(reusableConfiguration.sources);
      sources['google-keyword-planner'] = { ...sourceConfig(reusableConfiguration, 'google-keyword-planner'), groups: [] };
      return { ...reusableConfiguration, sources };
    }

    if (includedSourceIds.length <= 1) {
      const trends = sourceConfig(reusableConfiguration, 'google-trends');
      if (includedSourceIds[0] === 'google-trends'
        && trends.task_id === 'google-trends-interest-over-time'
        && this.resolveReviewedDraft(draft, resolvedAt) === null) {
        const sources = asJsonObjectValue(reusableConfiguration.sources);
        sources['google-trends'] = { ...trends, query_groups: [] };
        reusableConfiguration.sources = sources;
      }
      return reusableConfiguration;
    }

    const resolvedConfiguration =
      cloneConfiguration(
        reusableConfiguration,
      );

    const resolvedSources =
      asJsonObjectValue(
        resolvedConfiguration.sources,
      );

    for (
      const sourceId
      of includedSourceIds
    ) {
      const reusableSources =
        asJsonObjectValue(
          reusableConfiguration.sources,
        );

      const sourceConfiguration = {
        ...asJsonObjectValue(
          reusableSources[sourceId],
        ),
      };

      if (GROWTH_ADS_ACCOUNT_SOURCE_IDS.includes(sourceId)) {
        try { sourceConfiguration.customer_id = this.resolveGrowthAdsAccount(draft.workspace_id, sourceConfiguration.customer_id); }
        catch {
          resolvedSources[sourceId] = { ...sourceConfiguration, customer_id: null };
          continue;
        }
      }

      if (
        sourceId === 'google-analytics-4'
      ) {
        const ga4Connection =
          this.dependencies.repository
            .listSourceConnections(
              draft.workspace_id,
            )
            .find(
              (connection) =>
                connection.source_id
                  === 'google-analytics-4',
            );

        const propertyId =
          asObject(
            ga4Connection?.safe_metadata,
          ).property_id;

        if (
          typeof propertyId === 'string'
          && propertyId.trim().length > 0
        ) {
          sourceConfiguration.property_id =
            propertyId.trim();
        }
      }

      if (
        sourceId === 'google-search-console-query'
        || sourceId
          === 'google-search-console-query-page'
      ) {
        const gscConnection =
          this.dependencies.repository
            .listSourceConnections(
              draft.workspace_id,
            )
            .find(
              (connection) =>
                connection.source_id
                  === 'google-search-console-query-page',
            );

        const siteUrl =
          asObject(
            gscConnection?.safe_metadata,
          ).site_url;

        if (
          sourceId === 'google-search-console-query'
          && typeof siteUrl === 'string'
          && siteUrl.trim().length > 0
        ) {
          sourceConfiguration.site_url =
            siteUrl.trim();
        }
        sourceConfiguration.country_filter = 'TUR';
      }

      const datePolicy = sourceConfiguration.date_policy;
      if (
        (sourceId === 'google-ads-search-reporting'
          && datePolicy === 'TODAY_MINUS_30_TO_YESTERDAY')
      ) {
        const range =
          resolveDesktopDatePolicy(
            datePolicy,
            formatLocalReferenceDate(
              resolvedAt,
            ),
          );

        sourceConfiguration.requested_date_start = range.requested_date_start;
        sourceConfiguration.requested_date_end = range.requested_date_end;
      }

      const singleSourceConfiguration:
        ReusableCollectionConfiguration = {
          sources: {
            [sourceId]:
              sourceConfiguration,
          },
        };

      const reviewedSource =
        this.resolveReviewedDraft(
          {
            ...draft,
            reusable_configuration:
              singleSourceConfiguration,
          },
          resolvedAt,
        );

      if (reviewedSource === null) {
        if (sourceId === 'google-keyword-planner') {
          resolvedSources[sourceId] = { ...sourceConfiguration, groups: [] };
        }
        if (sourceId === 'google-trends' && sourceConfiguration.task_id === 'google-trends-interest-over-time') {
          resolvedSources[sourceId] = { ...sourceConfiguration, query_groups: [] };
        }
        continue;
      }

      const reviewedSources =
        asJsonObjectValue(
          reviewedSource
            .resolved_configuration
            .sources,
        );

      resolvedSources[sourceId] =
        asJsonObjectValue(
          reviewedSources[sourceId],
        );
    }

    resolvedConfiguration.sources =
      resolvedSources;

    return resolvedConfiguration;
  }

  private getKeywordPlannerCustomerId(workspaceId: string): string | null {
    const connections = this.dependencies.repository.listSourceConnections(workspaceId)
      .filter((connection) => connection.workspace_id === workspaceId
        && connection.source_id === 'google-keyword-planner');
    if (connections.length !== 1 || !connections[0].credential_ref) return null;
    const value = asObject(connections[0].safe_metadata).customer_id;
    if (typeof value !== 'string') return null;
    const customerId = value.replace(/-/gu, '');
    return /^\d+$/u.test(customerId) ? customerId : null;
  }

  private resolveReviewedDraft(
    draft: DesktopRunDraft,
    resolvedAt: Date,
  ): DesktopReviewedRunDraft | null {
    const includedSourceIds =
      this.sourceOrder.filter(
        (sourceId) =>
          included(
            draft.reusable_configuration,
            sourceId,
          ),
      );

    if (
      includedSourceIds.length !== 1
    ) {
      return null;
    }

    const sourceId =
      includedSourceIds[0];

    const config =
      sourceConfig(
        draft.reusable_configuration,
        sourceId,
      );

    if (sourceId === 'current-orders-csv') {
      try {
        const context = createCurrentOrdersContext(config);
        if (typeof context.accepted_import_artifact_id === 'string') {
          requireAcceptedOrdersImport(this.dependencies.repository, draft.workspace_id, context.accepted_import_artifact_id);
        }
        const resolved = cloneConfiguration(draft.reusable_configuration);
        resolved.sources = { ...asJsonObjectValue(resolved.sources), [sourceId]: { ...config as JsonObject, ...context } };
        return { workspace_id: draft.workspace_id, task_id: 'current-orders-csv-import', source_id: sourceId,
          included_sources: [sourceId], reference_date: formatLocalReferenceDate(resolvedAt), resolved_at: resolvedAt.toISOString(),
          reusable_configuration: cloneConfiguration(draft.reusable_configuration), resolved_configuration: resolved };
      } catch { return null; }
    }

    if (sourceId === 'serpapi') {
      if (
        config.task_id !== SERPAPI_TASK_ID
        || !Array.isArray(config.queries)
        || config.queries.length === 0
      ) {
        return null;
      }
      const versionTwo = config.contract_version === 2;
      const entries = config.queries.map((query) => {
        const value = asObject(query);
        return {
          job_key: value.job_key,
          query: value.query,
          query_id: value.query_id,
        };
      });
      if (entries.some((entry) => typeof entry.job_key !== 'string' || typeof entry.query !== 'string')) {
        return null;
      }
      const referenceDate = formatLocalReferenceDate(resolvedAt);
      let contexts: JsonObject[];
      if (versionTwo) {
        // Version 2 refusals are surfaced exactly: an unsupported request must not appear as a generic blocked review.
        try {
          contexts = createSerpApiV2JobPlans({
            queries: entries.map((entry) => ({ job_key: entry.job_key as string, query: entry.query as string, query_id: entry.query_id as string })),
            devices: config.devices as never,
            ...(typeof config.location === 'string' ? { location: config.location } : {}),
            requested_sections: config.requested_sections as never,
            ...(Array.isArray(config.optional_sections) ? { optional_sections: config.optional_sections as never } : {}),
          }, referenceDate).map((plan) => plan.source_context);
        } catch (error) {
          throw new Error(`SerpApi Review blocked: ${error instanceof Error ? error.message : 'request contract is invalid.'}`);
        }
      } else {
        try {
          contexts = createSerpApiJobPlans(
            entries as { job_key: string; query: string }[],
            referenceDate,
          ).map((plan) => plan.source_context);
        } catch {
          return null;
        }
      }
      const reusableConfiguration = cloneConfiguration(draft.reusable_configuration);
      const resolvedConfiguration = cloneConfiguration(draft.reusable_configuration);
      const sources = asJsonObjectValue(resolvedConfiguration.sources);
      sources[sourceId] = {
        ...asJsonObjectValue(sources[sourceId]),
        task_id: SERPAPI_TASK_ID,
        queries: contexts,
      };
      resolvedConfiguration.sources = sources;
      return {
        workspace_id: draft.workspace_id,
        task_id: SERPAPI_TASK_ID,
        source_id: sourceId,
        included_sources: [
          sourceId,
        ],
        reference_date: referenceDate,
        resolved_at: resolvedAt.toISOString(),
        reusable_configuration: reusableConfiguration,
        resolved_configuration: resolvedConfiguration,
      };
    }

    if (sourceId === 'google-ads-search-terms') {
      const taskId =
        typeof config.task_id === 'string'
          ? config.task_id
          : null;

      const expectedDatePolicy =
        taskId === 'google-ads-search-terms'
          ? 'TODAY_MINUS_17_TO_YESTERDAY'
          : taskId === 'google-ads-search-terms-7-days'
            ? 'TODAY_MINUS_7_TO_YESTERDAY'
            : taskId === 'google-ads-search-terms-14-days'
              ? 'TODAY_MINUS_14_TO_YESTERDAY'
              : taskId === 'google-ads-search-terms-30-days'
                ? 'TODAY_MINUS_30_TO_YESTERDAY'
                : null;

      if (
        taskId === null
        || expectedDatePolicy === null
      ) {
        return null;
      }

      let range;
      try { range = resolveSearchTermsDateRange(config, expectedDatePolicy, formatLocalReferenceDate(resolvedAt)); }
      catch { return null; }
      const reusableConfiguration = cloneConfiguration(draft.reusable_configuration);
      const resolvedConfiguration = cloneConfiguration(draft.reusable_configuration);
      const sources = asJsonObjectValue(resolvedConfiguration.sources);
      let jobContext: JsonObject;
      try { jobContext = createSearchTermsJobContext(range, requireSearchTermsCustomerId(config.customer_id, config.jobs)); }
      catch { return null; }
      sources[sourceId] = { ...asJsonObjectValue(sources[sourceId]), ...jobContext, jobs: [jobContext] };
      resolvedConfiguration.sources = sources;
      return {
        workspace_id: draft.workspace_id,
        task_id: taskId,
        source_id: sourceId,
        included_sources: [
          sourceId,
        ],
        reference_date: range.reference_date,
        resolved_at: resolvedAt.toISOString(),
        reusable_configuration: reusableConfiguration,
        resolved_configuration: resolvedConfiguration,
      };
    }

    if (sourceId === 'google-ads-search-reporting') {
      if (isGoogleAdsSixReportsTask(config.task_id) || config.task_id === SEARCH_TERMS_PERIOD_TASK_ID) return null;
      const conversionDateTask = config.task_id === GOOGLE_ADS_CONVERSION_DATE_TASK_ID;
      if (conversionDateTask && (
        config.tasks !== undefined
        || config.datasets !== undefined
        || config.dataset_schema_version !== undefined
        || config.customer_id !== undefined
      )) return null;
      if (conversionDateTask) {
        const connection = this.dependencies.repository.listSourceConnections(
          draft.workspace_id,
        ).find((entry) => entry.source_id === sourceId);
        const rawCustomerId = asObject(connection?.safe_metadata).customer_id;
        if (typeof rawCustomerId !== 'string') return null;
        const customerId = rawCustomerId.replace(/-/gu, '');
        try {
          const jobs = GOOGLE_ADS_CONVERSION_DATE_DATASETS.map((dataset_type) =>
            googleAdsReportingContextAsJson(createGoogleAdsReportingJobContext({
              dataset_type,
              customer_id: customerId,
              requested_date_start: config.requested_date_start as string,
              requested_date_end: config.requested_date_end as string,
              dataset_schema_version: 3,
            })),
          );
          const reusableConfiguration = cloneConfiguration(draft.reusable_configuration);
          const resolvedConfiguration = cloneConfiguration(draft.reusable_configuration);
          const sources = asJsonObjectValue(resolvedConfiguration.sources);
          sources[sourceId] = {
            ...asJsonObjectValue(sources[sourceId]),
            customer_id: customerId,
            datasets: [...GOOGLE_ADS_CONVERSION_DATE_DATASETS],
            dataset_schema_version: 3,
            jobs,
          };
          resolvedConfiguration.sources = sources;
          return {
            workspace_id: draft.workspace_id,
            task_id: GOOGLE_ADS_CONVERSION_DATE_TASK_ID,
            source_id: sourceId,
            included_sources: [sourceId],
            reference_date: formatLocalReferenceDate(resolvedAt),
            resolved_at: resolvedAt.toISOString(),
            reusable_configuration: reusableConfiguration,
            resolved_configuration: resolvedConfiguration,
          };
        } catch { return null; }
      }
      if (
        !Array.isArray(config.datasets)
        || typeof config.customer_id !== 'string'
        || typeof config.requested_date_start !== 'string'
        || typeof config.requested_date_end !== 'string'
      ) {
        return null;
      }

      try {
        const jobs = config.datasets.map(
          (dataset) =>
            googleAdsReportingContextAsJson(
              createGoogleAdsReportingJobContext({
                dataset_type:
                  dataset as never,
                customer_id:
                  config.customer_id as string,
                requested_date_start:
                  config.requested_date_start as string,
                requested_date_end:
                  config.requested_date_end as string,
              }),
            ),
        );

        const reusableConfiguration =
          cloneConfiguration(
            draft.reusable_configuration,
          );

        const resolvedConfiguration =
          cloneConfiguration(
            draft.reusable_configuration,
          );

        const sources =
          asJsonObjectValue(
            resolvedConfiguration.sources,
          );

        sources[sourceId] = {
          ...asJsonObjectValue(
            sources[sourceId],
          ),
          jobs,
        };

        resolvedConfiguration.sources =
          sources;

        return {
          workspace_id:
            draft.workspace_id,
          task_id:
            sourceId,
          source_id:
            sourceId,
          included_sources: [
            sourceId,
          ],
          reference_date:
            formatLocalReferenceDate(
              resolvedAt,
            ),
          resolved_at:
            resolvedAt.toISOString(),
          reusable_configuration:
            reusableConfiguration,
          resolved_configuration:
            resolvedConfiguration,
        };
      } catch {
        return null;
      }
    }

    // Change History Review requires asynchronous ACCEPTED metadata verification.
    if (sourceId === 'google-ads-change-history') return null;

    if (sourceId === 'google-ads-configuration') {
      if (
        !Array.isArray(config.datasets)
        || config.datasets.length === 0
        || typeof config.customer_id !== 'string'
      ) {
        return null;
      }

      try {
        const jobs =
          config.datasets.map(
            (dataset) =>
              googleAdsConfigurationContextAsJson(
                createGoogleAdsConfigurationJobContext({
                  dataset_type:
                    dataset as never,
                  customer_id:
                    config.customer_id as string,
                }),
              ),
          );

        const reusableConfiguration =
          cloneConfiguration(
            draft.reusable_configuration,
          );

        const resolvedConfiguration =
          cloneConfiguration(
            draft.reusable_configuration,
          );

        const sources =
          asJsonObjectValue(
            resolvedConfiguration.sources,
          );

        sources[sourceId] = {
          ...asJsonObjectValue(
            sources[sourceId],
          ),
          jobs,
        };

        resolvedConfiguration.sources =
          sources;

        return {
          workspace_id:
            draft.workspace_id,
          task_id:
            sourceId,
          source_id:
            sourceId,
          included_sources: [
            sourceId,
          ],
          reference_date:
            formatLocalReferenceDate(
              resolvedAt,
            ),
          resolved_at:
            resolvedAt.toISOString(),
          reusable_configuration:
            reusableConfiguration,
          resolved_configuration:
            resolvedConfiguration,
        };
      } catch {
        return null;
      }
    }


    if (
      sourceId === 'google-analytics-4'
    ) {
      if (
        typeof config.start_date !== 'string'
        || typeof config.end_date !== 'string'
      ) {
        return null;
      }

      try {
        createGoogleAnalytics4JobPlans({
          start_date: config.start_date,
          end_date: config.end_date,
          datasets:
            Array.isArray(config.datasets)
              ? config.datasets as never
              : undefined,
        });


        return {
          workspace_id:
            draft.workspace_id,
          task_id:
            sourceId,
          source_id:
            sourceId,
          included_sources: [
            sourceId,
          ],
          reference_date:
            formatLocalReferenceDate(
              resolvedAt,
            ),
          resolved_at:
            resolvedAt.toISOString(),
          reusable_configuration:
            cloneConfiguration(
              draft.reusable_configuration,
            ),
          resolved_configuration:
            cloneConfiguration(
              draft.reusable_configuration,
            ),
        };
      } catch {
        return null;
      }
    }

    if (
      sourceId === 'google-keyword-planner'
    ) {
      if (
        config.task_id
          !== KEYWORD_PLANNER_TASK_ID
        || !Array.isArray(
          config.groups,
        )
        || config.groups.length === 0
      ) {
        return null;
      }


      const customerId = this.getKeywordPlannerCustomerId(draft.workspace_id);
      if (customerId === null || (config.customer_id !== undefined && config.customer_id !== customerId)) return null;

      const keywordPlannerScope =
        resolveKeywordPlannerHistoricalScope(
          resolvedAt,
        );

      let resolvedGroups:
        JsonObject[];

      try {
        resolvedGroups =
          config.groups.map(
            (group) => {
              const value =
                asObject(group);

              if (value.customer_id !== undefined && value.customer_id !== customerId) {
                throw new Error('Keyword Planner group account conflicts with the Workspace connection.');
              }
              return keywordPlannerContextAsJson(
                createKeywordPlannerJobContext({
                  customer_id: customerId,
                  task_id:
                    KEYWORD_PLANNER_TASK_ID,
                  source_id:
                    sourceId,
                  source_mode:
                    KEYWORD_PLANNER_SOURCE_MODE,
                  group_id:
                    value.group_id,
                  group_name:
                    value.group_name,
                  keywords:
                    value.keywords,
                  ...keywordPlannerScope,
                }),
              );
            },
          );
      } catch {
        return null;
      }

      const groupIds =
        resolvedGroups.map(
          (group) => group.group_id,
        );

      if (
        new Set(groupIds).size
          !== groupIds.length
      ) {
        return null;
      }

      const reusableConfiguration =
        cloneConfiguration(
          draft.reusable_configuration,
        );

      const resolvedConfiguration =
        cloneConfiguration(
          draft.reusable_configuration,
        );

      const sources =
        asJsonObjectValue(
          resolvedConfiguration.sources,
        );

      sources[sourceId] = {
        ...asJsonObjectValue(
          sources[sourceId],
        ),
        customer_id: customerId,
        dataset_type: 'KEYWORD_HISTORICAL_METRICS',
        groups:
          resolvedGroups,
      };

      resolvedConfiguration.sources =
        sources;

      return {
        workspace_id:
          draft.workspace_id,
        task_id:
          KEYWORD_PLANNER_TASK_ID,
        source_id:
          sourceId,
        included_sources: [
          sourceId,
        ],
        reference_date:
          formatLocalReferenceDate(
            resolvedAt,
          ),
        resolved_at:
          resolvedAt.toISOString(),
        reusable_configuration:
          reusableConfiguration,
        resolved_configuration:
          resolvedConfiguration,
      };
    }

    if (
      sourceId === 'ikas-products'
    ) {
      if (config.active_snapshot !== undefined) return {
        workspace_id: draft.workspace_id, task_id: IKAS_PRODUCTS_TASK_ID, source_id: sourceId,
        included_sources: [sourceId], reference_date: formatLocalReferenceDate(resolvedAt), resolved_at: resolvedAt.toISOString(),
        reusable_configuration: cloneConfiguration(draft.reusable_configuration),
        resolved_configuration: cloneConfiguration(draft.reusable_configuration),
      };
      if (
        config.task_id !== undefined
        && config.task_id
          !== IKAS_PRODUCTS_TASK_ID
      ) {
        return null;
      }

      const runScopedConfig =
        runScopedSourceConfig(
          draft,
          sourceId,
        );

      const filePath =
        typeof runScopedConfig.file_path === 'string'
        && runScopedConfig.file_path.trim().length > 0
          ? runScopedConfig.file_path
          : config.file_path;

      let jobContext;

      try {
        jobContext =
          ikasProductsContextAsJson(
            createIkasProductsJobContext({
              task_id:
                IKAS_PRODUCTS_TASK_ID,
              source_id:
                sourceId,
              source_mode:
                IKAS_PRODUCTS_SOURCE_MODE,
              file_path:
                filePath,
            }),
          );
      } catch {
        return null;
      }


      const reusableConfiguration =
        cloneConfiguration(
          draft.reusable_configuration,
        );

      const resolvedConfiguration =
        cloneConfiguration(
          draft.reusable_configuration,
        );

      const sources =
        asJsonObjectValue(
          resolvedConfiguration.sources,
        );

      sources[sourceId] = {
        ...asJsonObjectValue(
          sources[sourceId],
        ),
        ...jobContext,
      };

      resolvedConfiguration.sources =
        sources;

      return {
        workspace_id:
          draft.workspace_id,
        task_id:
          IKAS_PRODUCTS_TASK_ID,
        source_id:
          sourceId,
        included_sources: [
          sourceId,
        ],
        reference_date:
          formatLocalReferenceDate(
            resolvedAt,
          ),
        resolved_at:
          resolvedAt.toISOString(),
        reusable_configuration:
          reusableConfiguration,
        resolved_configuration:
          resolvedConfiguration,
      };
    }

    if (
      sourceId === 'google-keyword-planner-csv'
    ) {
      if (
        config.task_id !== undefined
        && config.task_id
          !== KEYWORD_PLANNER_CSV_TASK_ID
      ) {
        return null;
      }

      let jobContext;

      try {
        jobContext =
          keywordPlannerCsvContextAsJson(
            createKeywordPlannerCsvJobContext({
              task_id:
                KEYWORD_PLANNER_CSV_TASK_ID,
              source_id:
                sourceId,
              source_mode:
                KEYWORD_PLANNER_CSV_SOURCE_MODE,
              file_path:
                config.file_path,
            }),
          );
      } catch {
        return null;
      }

      const reusableConfiguration =
        cloneConfiguration(
          draft.reusable_configuration,
        );
      const resolvedConfiguration =
        cloneConfiguration(
          draft.reusable_configuration,
        );
      const sources =
        asJsonObjectValue(
          resolvedConfiguration.sources,
        );

      sources[sourceId] = {
        ...asJsonObjectValue(
          sources[sourceId],
        ),
        ...jobContext,
      };
      resolvedConfiguration.sources =
        sources;

      return {
        workspace_id:
          draft.workspace_id,
        task_id:
          KEYWORD_PLANNER_CSV_TASK_ID,
        source_id:
          sourceId,
        included_sources: [
          sourceId,
        ],
        reference_date:
          formatLocalReferenceDate(
            resolvedAt,
          ),
        resolved_at:
          resolvedAt.toISOString(),
        reusable_configuration:
          reusableConfiguration,
        resolved_configuration:
          resolvedConfiguration,
      };
    }

    if (sourceId === 'bitkimark-sitemap') {
      let sitemapContexts: JsonObject[];
      try {
        sitemapContexts = resolveBitkimarkSitemapContexts(config);
      } catch {
        return null;
      }
      const reusableConfiguration = cloneConfiguration(draft.reusable_configuration);
      const resolvedConfiguration = cloneConfiguration(draft.reusable_configuration);
      const sources = asJsonObjectValue(resolvedConfiguration.sources);
      sources[sourceId] = {
        ...asJsonObjectValue(sources[sourceId]),
        task_id: BITKIMARK_SITEMAP_TASK_ID,
        source_id: sourceId,
        source_mode: BITKIMARK_SITEMAP_SOURCE_MODE,
        sitemaps: sitemapContexts,
      };
      delete sources[sourceId].sitemap_url;
      resolvedConfiguration.sources = sources;
      return {
        workspace_id: draft.workspace_id,
        task_id: BITKIMARK_SITEMAP_TASK_ID,
        source_id: sourceId,
        included_sources: [
          sourceId,
        ],
        reference_date: formatLocalReferenceDate(resolvedAt),
        resolved_at: resolvedAt.toISOString(),
        reusable_configuration: reusableConfiguration,
        resolved_configuration: resolvedConfiguration,
      };
    }

    if (
      sourceId === 'google-trends'
    ) {
      if (config.task_id !== 'google-trends-interest-over-time') return null;
      const mode = config.date_mode === undefined ? 'ROLLING' : config.date_mode;
      if (mode !== 'ROLLING' && mode !== 'EXPLICIT') return null;
      if (mode === 'ROLLING' && (config.date_policy !== 'TODAY_MINUS_24_CALENDAR_MONTHS_TO_YESTERDAY'
        || config.requested_date_start !== undefined || config.requested_date_end !== undefined)) return null;
      if (mode === 'EXPLICIT' && config.date_policy !== undefined) return null;

      let trustedGroups = this.dependencies.google_trends_query_groups ?? [];
      let bindingPresetId: string | undefined;
      if (config.query_group_binding !== undefined) {
        const binding = asObject(config.query_group_binding);
        if (binding.id !== ADS_B_TRENDS_BINDING
          || binding.preset_id !== undefined && typeof binding.preset_id !== 'string'
          || draft.origin.kind !== 'SAVED_PRESET'
          || mode !== 'ROLLING'
          || !isDeepStrictEqual(config.query_group_ids, ADS_B_TRENDS_GROUPS.map(group => group.query_group_id))) return null;
        const preset = this.dependencies.repository.getSavedCollectionPreset(draft.workspace_id, draft.origin.preset_id);
        if (!preset
          || !isDeepStrictEqual(sourceConfig(preset.reusable_configuration, 'google-trends').query_group_binding, binding)) return null;
        trustedGroups = ADS_B_TRENDS_GROUPS;
        bindingPresetId = preset.preset_id;
      }
      const selectedIds = config.query_group_ids === undefined
        ? trustedGroups.map((group) => group.query_group_id) : config.query_group_ids;
      if (!Array.isArray(selectedIds) || selectedIds.length === 0
        || selectedIds.some((id) => typeof id !== 'string')
        || new Set(selectedIds).size !== selectedIds.length
        || selectedIds.some((id) => !trustedGroups.some((group) => group.query_group_id === id))) return null;
      const selectedQueryGroups = selectedIds.map((id) => {
        const group = trustedGroups.find((entry) => entry.query_group_id === id)!;
        return { query_group_id: group.query_group_id, query_group_name: group.query_group_name, queries: [...group.queries] };
      });
      const referenceDate = formatLocalReferenceDate(resolvedAt);
      let range = resolveDesktopDatePolicy('TODAY_MINUS_24_CALENDAR_MONTHS_TO_YESTERDAY', referenceDate);
      if (mode === 'EXPLICIT') {
        const start = config.requested_date_start;
        const end = config.requested_date_end;
        if (typeof start !== 'string' || typeof end !== 'string'
          || ![start, end].every((date) => /^\d{4}-\d{2}-\d{2}$/u.test(date)
            && !Number.isNaN(Date.parse(`${date}T00:00:00.000Z`))
            && new Date(`${date}T00:00:00.000Z`).toISOString().slice(0, 10) === date)
          || start > end) return null;
        range = { ...range, requested_date_start: start, requested_date_end: end };
      }

      const reusableConfiguration =
        cloneConfiguration(
          draft.reusable_configuration,
        );

      const resolvedConfiguration =
        cloneConfiguration(
          draft.reusable_configuration,
        );

      const resolvedSources =
        asJsonObjectValue(
          resolvedConfiguration.sources,
        );

      const resolvedSource =
        asJsonObjectValue(
          resolvedSources[sourceId],
        );

      resolvedSources[sourceId] = {
        ...resolvedSource,
        // Multi-source Runs have no run-level request: freeze the Trends request (fixed TR / Web Search scope)
        // in the source snapshot so validation and dataset metadata read the same values.
        source_mode: 'GOOGLE_TRENDS_UI',
        country_code: 'TR',
        language_code: null,
        category_id: null,
        category_name: 'All Categories',
        search_type: 'Web Search',
        selection_type: 'Search Term',
        dataset_type:
          'INTEREST_OVER_TIME',
        requested_date_start:
          range.requested_date_start,
        requested_date_end:
          range.requested_date_end,
        query_groups:
          selectedQueryGroups,
        ...(bindingPresetId === undefined ? {} : {
          query_group_binding: { ...asObject(resolvedSource.query_group_binding), preset_id: bindingPresetId },
        }),
      };

      Object.assign(
        resolvedConfiguration,
        {
          config_version:
            1,
          source_id:
            sourceId,
          source_mode:
            'GOOGLE_TRENDS_UI',
          country_code:
            'TR',
          language_code:
            null,
          requested_date_start:
            range.requested_date_start,
          requested_date_end:
            range.requested_date_end,
          category_id:
            null,
          category_name:
            'All Categories',
          search_type:
            'WEB_SEARCH',
          selection_type:
            'SEARCH_TERM',
          dataset_type:
            'INTEREST_OVER_TIME',
          selected_query_groups:
            selectedQueryGroups,
          sources:
            resolvedSources,
        },
      );

      return {
        workspace_id:
          draft.workspace_id,
        task_id:
          'google-trends-interest-over-time',
        source_id:
          sourceId,
        included_sources: [
          sourceId,
        ],
        reference_date:
          range.reference_date,
        resolved_at:
          resolvedAt.toISOString(),
        reusable_configuration:
          reusableConfiguration,
        resolved_configuration:
          resolvedConfiguration,
      };
    }

    if (
      sourceId
        === 'google-search-console-query'
    ) {
      const taskId =
        config.task_id
          === 'gsc-query-current-previous-28-days'
          ? config.task_id
          : null;

      if (taskId === null) {
        return null;
      }


      const referenceDate =
        formatLocalReferenceDate(
          resolvedAt,
        );

      const currentRange =
        resolveDesktopDatePolicy(
          'TODAY_MINUS_28_TO_YESTERDAY',
          referenceDate,
        );

      const previousRange =
        resolveDesktopDatePolicy(
          'TODAY_MINUS_56_TO_TODAY_MINUS_29',
          referenceDate,
        );

      const reusableConfiguration =
        cloneConfiguration(
          draft.reusable_configuration,
        );

      const resolvedConfiguration =
        cloneConfiguration(
          draft.reusable_configuration,
        );

      const resolvedSources =
        asJsonObjectValue(
          resolvedConfiguration.sources,
        );

      const resolvedSource =
        asJsonObjectValue(
          resolvedSources[sourceId],
        );

      resolvedSources[sourceId] = {
        ...resolvedSource,
        country_filter: 'TUR',
        date_ranges: [
          {
            job_key:
              'gsc-query-current-28',
            task_id:
              taskId,
            period:
              'CURRENT_28_DAYS',
            requested_date_start:
              currentRange.requested_date_start,
            requested_date_end:
              currentRange.requested_date_end,
          },
          {
            job_key:
              'gsc-query-previous-28',
            task_id:
              taskId,
            period:
              'PREVIOUS_28_DAYS',
            requested_date_start:
              previousRange.requested_date_start,
            requested_date_end:
              previousRange.requested_date_end,
          },
        ],
      };

      resolvedConfiguration.sources =
        resolvedSources;

      return {
        workspace_id:
          draft.workspace_id,
        task_id:
          taskId,
        source_id:
          sourceId,
        included_sources: [
          sourceId,
        ],
        reference_date:
          referenceDate,
        resolved_at:
          resolvedAt.toISOString(),
        reusable_configuration:
          reusableConfiguration,
        resolved_configuration:
          resolvedConfiguration,
      };
    }

    if (
      sourceId
        !== 'google-search-console-query-page'
    ) {
      return null;
    }

    if (Array.isArray(config.tasks)) {
      if (config.tasks.length === 0) {
        return null;
      }

      const supportedTaskPolicies =
        new Map<string, string>([
          [
            'gsc-query-page-current-28-days',
            'TODAY_MINUS_28_TO_YESTERDAY',
          ],
          [
            'gsc-current-90-days',
            'TODAY_MINUS_90_TO_YESTERDAY',
          ],
          [
            'gsc-long-16-months',
            'TODAY_MINUS_16_CALENDAR_MONTHS_TO_YESTERDAY',
          ],
        ]);

      const requestedTasks =
        config.tasks.map(
          (task) =>
            asObject(task),
        );

      const taskIds =
        requestedTasks.map(
          (task) =>
            task.task_id,
        );

      if (
        taskIds.some(
          (taskId) =>
            typeof taskId !== 'string',
        )
        || new Set(taskIds).size
          !== taskIds.length
        || requestedTasks.some(
          (task) =>
            typeof task.task_id !== 'string'
            || supportedTaskPolicies.get(
              task.task_id,
            ) !== task.date_policy,
        )
      ) {
        return null;
      }

      const referenceDate =
        formatLocalReferenceDate(
          resolvedAt,
        );

      const dateRanges =
        requestedTasks.map(
          (task) => {
            const taskId =
              task.task_id as string;

            const datePolicy =
              task.date_policy as Parameters<
                typeof resolveDesktopDatePolicy
              >[0];

            const range =
              resolveDesktopDatePolicy(
                datePolicy,
                referenceDate,
              );

            return {
              job_key:
                taskId,
              task_id:
                taskId,
              requested_date_start:
                range.requested_date_start,
              requested_date_end:
                range.requested_date_end,
            };
          },
        );

      const reusableConfiguration =
        cloneConfiguration(
          draft.reusable_configuration,
        );

      const resolvedConfiguration =
        cloneConfiguration(
          draft.reusable_configuration,
        );

      const resolvedSources =
        asJsonObjectValue(
          resolvedConfiguration.sources,
        );

      resolvedSources[sourceId] = {
        ...asJsonObjectValue(
          resolvedSources[sourceId],
        ),
        country_filter: 'TUR',
        date_ranges:
          dateRanges,
      };

      resolvedConfiguration.sources =
        resolvedSources;

      return {
        workspace_id:
          draft.workspace_id,
        task_id:
          null,
        source_id:
          sourceId,
        included_sources: [
          sourceId,
        ],
        reference_date:
          referenceDate,
        resolved_at:
          resolvedAt.toISOString(),
        reusable_configuration:
          reusableConfiguration,
        resolved_configuration:
          resolvedConfiguration,
      };
    }

    const taskId =
      (
        config.task_id
          === 'gsc-current-90-days'
        || config.task_id
          === 'gsc-long-16-months'
        || config.task_id
          === 'gsc-query-page-current-7-days'
        || config.task_id
          === 'gsc-query-page-current-14-days'
        || config.task_id
          === 'gsc-query-page-current-28-days'
        || config.task_id
          === 'gsc-query-page-current-30-days'
      )
        ? config.task_id
        : null;

    const datePolicy =
      (
        config.date_policy
          === 'TODAY_MINUS_90_TO_YESTERDAY'
        || config.date_policy
          === 'TODAY_MINUS_16_CALENDAR_MONTHS_TO_YESTERDAY'
        || config.date_policy
          === 'TODAY_MINUS_7_TO_YESTERDAY'
        || config.date_policy
          === 'TODAY_MINUS_14_TO_YESTERDAY'
        || config.date_policy
          === 'TODAY_MINUS_28_TO_YESTERDAY'
        || config.date_policy
          === 'TODAY_MINUS_30_TO_YESTERDAY'
      )
        ? config.date_policy
        : null;

    if (
      taskId === null
      || datePolicy === null
    ) {
      return null;
    }

    const taskMatchesPolicy =
      (
        taskId
          === 'gsc-current-90-days'
        && datePolicy
          === 'TODAY_MINUS_90_TO_YESTERDAY'
      )
      || (
        taskId
          === 'gsc-long-16-months'
        && datePolicy
          === 'TODAY_MINUS_16_CALENDAR_MONTHS_TO_YESTERDAY'
      )
      || (
        taskId
          === 'gsc-query-page-current-7-days'
        && datePolicy
          === 'TODAY_MINUS_7_TO_YESTERDAY'
      )
      || (
        taskId
          === 'gsc-query-page-current-14-days'
        && datePolicy
          === 'TODAY_MINUS_14_TO_YESTERDAY'
      )
      || (
        taskId
          === 'gsc-query-page-current-28-days'
        && datePolicy
          === 'TODAY_MINUS_28_TO_YESTERDAY'
      )
      || (
        taskId
          === 'gsc-query-page-current-30-days'
        && datePolicy
          === 'TODAY_MINUS_30_TO_YESTERDAY'
      );

    if (!taskMatchesPolicy) {
      return null;
    }


    const referenceDate =
      formatLocalReferenceDate(
        resolvedAt,
      );

    const range =
      resolveDesktopDatePolicy(
        datePolicy,
        referenceDate,
      );

    const reusableConfiguration =
      cloneConfiguration(
        draft.reusable_configuration,
      );

    const resolvedConfiguration =
      cloneConfiguration(
        draft.reusable_configuration,
      );

    const resolvedSources =
      asJsonObjectValue(
        resolvedConfiguration.sources,
      );

    const resolvedSource =
      asJsonObjectValue(
        resolvedSources[sourceId],
      );

    resolvedSources[sourceId] = {
      ...resolvedSource,
      country_filter: 'TUR',
      date_ranges: [
        {
          job_key:
            taskId,
          task_id:
            taskId,
          requested_date_start:
            range.requested_date_start,
          requested_date_end:
            range.requested_date_end,
        },
      ],
    };

    resolvedConfiguration.sources =
      resolvedSources;

    return {
      workspace_id:
        draft.workspace_id,
      task_id:
        taskId,
      source_id:
        sourceId,
      included_sources: [
        sourceId,
      ],
      reference_date:
        range.reference_date,
      resolved_at:
        resolvedAt.toISOString(),
      reusable_configuration:
        reusableConfiguration,
      resolved_configuration:
        resolvedConfiguration,
    };
  }

  private buildPlans(configuration: ReusableCollectionConfiguration, sourceIds: readonly string[]): JobPlan[] {
    return sourceIds.flatMap((sourceId) => this.planner(sourceId, sourceConfig(configuration, sourceId)));
  }

  private readinessPresentation(
    sourceId: string,
    readinessStatus: DesktopReadinessStatus,
  ): Pick<
    DesktopSourceCard,
    'readiness_reason' | 'readiness_remediation'
  > {
    if (sourceId === 'current-orders-csv' && readinessStatus === 'FILE_REQUIRED') {
      return { readiness_reason: 'Select an already-anonymized CSV or an accepted orders import.', readiness_remediation: { kind: 'SELECT_FILE', label: 'Select Orders CSV' } };
    }
    if (
      sourceId === 'ikas-products'
      && readinessStatus === 'FILE_REQUIRED'
    ) {
      return {
        readiness_reason:
          'A Products XLSX file is required before this task can be reviewed.',
        readiness_remediation: {
          kind: 'SELECT_FILE',
          label: 'Select Products XLSX',
        },
      };
    }

    if (
      sourceId === 'google-keyword-planner-csv'
      && readinessStatus === 'FILE_REQUIRED'
    ) {
      return {
        readiness_reason:
          'A Keyword Stats CSV file is required before this task can be reviewed.',
        readiness_remediation: {
          kind: 'SELECT_FILE',
          label: 'Select Keyword Stats CSV',
        },
      };
    }

    if (readinessStatus === 'CONNECTION_REQUIRED') {
      return {
        readiness_reason:
          'A Workspace connection is required before this task can be reviewed.',
        readiness_remediation: {
          kind: 'CONNECT_SOURCE',
          label: 'Manage Connection',
        },
      };
    }

    if (readinessStatus === 'CONFIGURATION_REQUIRED') {
      if (
        sourceId === 'google-search-console-query'
        || sourceId === 'google-search-console-query-page'
      ) {
        return {
          readiness_reason:
            'Configure the Google Search Console Workspace connection and OAuth application before reviewing this task.',
          readiness_remediation: {
            kind: 'CONNECT_SOURCE',
            label: 'Configure Google Search Console',
          },
        };
      }

      return {
        readiness_reason:
          'Source configuration is required before this task can be reviewed.',
        readiness_remediation: {
          kind: 'CONFIGURE_SOURCE',
          label: 'Configure Source',
        },
      };
    }

    if (readinessStatus === 'MANUAL_ACTION_REQUIRED') {
      return {
        readiness_reason:
          'Manual action is required before this task can be reviewed.',
        readiness_remediation: {
          kind: 'MANUAL_ACTION',
          label: 'Review Required Action',
        },
      };
    }

    return {
      readiness_reason: null,
      readiness_remediation: null,
    };
  }
  private buildCards(
    workspaceId: string,
    configuration: ReusableCollectionConfiguration,
    statuses: readonly { source_id: string; readiness_status: DesktopReadinessStatus; active_import?: IkasProductsSnapshot }[],
  ): DesktopSourceCard[] {
    const statusBySource = new Map(statuses.map((status) => [status.source_id, status.readiness_status]));
    return this.sourceOrder.map((sourceId) => {
      const config = sourceConfig(configuration, sourceId);
      const activeImport = statuses.find(status => status.source_id === sourceId)?.active_import;
      const readinessStatus =
        statusBySource.get(sourceId)
        ?? 'CONFIGURATION_REQUIRED';
      const freshness = this.dependencies.freshness?.getFreshness(
        workspaceId,
        sourceId,
        config,
      ) ?? {
        freshness_status:
          sourceId === 'serpapi'
            ? 'ON_DEMAND' as const
            : sourceId === 'ikas-products' || sourceId === 'google-keyword-planner-csv' || sourceId === 'current-orders-csv'
              ? 'IMPORT_NEEDED' as const
              : 'UNKNOWN' as const,
        last_successful_at: null as string | null,
        next_due_at: null as string | null,
      };
      return {
        ...(activeImport ? { active_import: activeImport } : {}),
        source_id: sourceId,
        source_name: this.sourceNames[sourceId] ?? sourceId,
        included: included(configuration, sourceId),
        readiness_status: readinessStatus,
        ...this.readinessPresentation(
          sourceId,
          readinessStatus,
        ),
        freshness_status: activeImport ? 'ON_DEMAND' : freshness.freshness_status,
        last_successful_at: activeImport?.imported_at ?? freshness.last_successful_at,
        next_due_at: activeImport ? null : freshness.next_due_at,
        configuration_summary: activeImport ? ikasSnapshotLabel(activeImport, this.now()) : this.summary(config),
      };
    });
  }

  private summary(config: Record<string, unknown>): string {
    const keys = Object.keys(config).filter((key) => key !== 'included').slice(0, 3);
    return keys.length === 0 ? 'Yapılandırılmadı' : keys.map((key) => `${key}: ${String(config[key])}`).join(' · ');
  }
}
