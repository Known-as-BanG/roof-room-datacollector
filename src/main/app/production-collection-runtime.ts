import { CurrentOrdersCsvSource } from '../sources/orders/current-orders-csv-source';
import { CurrentOrdersCsvValidator } from '../sources/orders/current-orders-csv-validator';
import type { ApplicationDirectories } from '../../shared/bootstrap-status';
import type { CollectingDataSourceModule, SourceCollectionContext, SourceCollectionResult } from '../../shared/collection';
import type { SourceCapabilities, SourceReadinessResult } from '../../shared/source';
import type { StructuredLogSink } from '../../shared/logging';
import type { StateRepository } from '../storage/state-repository';
import type { CredentialStore } from '../core/credential-store';
import { SourceRegistry } from '../core/source-registry';
import { CollectionValidatorRegistry } from '../core/collection-validator-registry';
import { CollectionOrchestrator } from '../core/collection-orchestrator';
import { RunManager } from '../core/run-manager';
import { StorageManager } from '../storage/storage-manager';
import { GoogleApiRuntimeFactory } from '../sources/google-api/google-api-runtime';
import { SerpApiRuntimeFactory } from '../sources/serpapi/serpapi-runtime';
import { GoogleTrendsCollectionValidator } from '../sources/google-trends/google-trends-collection-validator';
import { SerpApiValidator } from '../sources/serpapi/serpapi-validator';
import { IkasProductsValidator } from '../sources/ikas/ikas-products-validator';
import { BitkimarkSitemapValidator } from '../sources/bitkimark/bitkimark-sitemap-validator';
import { IkasProductsSource } from '../sources/ikas/ikas-products-source';
import { KeywordPlannerManualCsvSource } from '../sources/google-ads/keyword-planner-csv-source';
import { KeywordPlannerManualCsvValidator } from '../sources/google-ads/keyword-planner-csv-validator';
import { KeywordPlannerValidator } from '../sources/google-ads/keyword-planner-validator';
import { GoogleAdsSearchTermsValidator } from '../sources/google-ads/search-terms-validator';
import { GoogleSearchConsoleValidator } from '../sources/google-search-console/google-search-console-validator';
import { BitkimarkSitemapSource } from '../sources/bitkimark/bitkimark-sitemap-source';
import { GoogleAdsSearchReportingValidator } from '../sources/google-ads/search-reporting-validator';
import { GoogleAdsConfigurationValidator } from '../sources/google-ads/configuration-validator';
import { GOOGLE_ADS_CUSTOMER_METADATA_SOURCE_ID, GOOGLE_ADS_CUSTOMER_METADATA_DATASET,
  GoogleAdsCustomerMetadataValidator } from '../sources/google-ads/customer-metadata';
import { GoogleAdsChangeHistoryValidator } from '../sources/google-ads/google-ads-change-history-validator';
import { GoogleAnalytics4Validator } from '../sources/google-analytics-4/google-analytics-4-validator';
import { GSC_QUERY_PAGE_SOURCE_ID, GSC_QUERY_SOURCE_ID, GOOGLE_ADS_SEARCH_TERMS_SOURCE_ID, GOOGLE_KEYWORD_PLANNER_CSV_SOURCE_ID, GOOGLE_KEYWORD_PLANNER_SOURCE_ID } from '../../shared/google-api';
import {
  GA4_SOURCE_DATASET_TYPES,
  GOOGLE_ANALYTICS_4_SOURCE_ID,
} from '../../shared/google-analytics-4';
import {
  ALL_GOOGLE_ADS_SEARCH_REPORTING_DATASET_TYPES,
  GOOGLE_ADS_SEARCH_REPORTING_SOURCE_ID,
} from '../../shared/google-ads-search-reporting';
import {
  GOOGLE_ADS_CONFIGURATION_DATASET_TYPES,
  GOOGLE_ADS_CONFIGURATION_SOURCE_ID,
} from '../../shared/google-ads-configuration';
import {
  GOOGLE_ADS_CHANGE_HISTORY_DATASET_TYPES,
  GOOGLE_ADS_CHANGE_HISTORY_SOURCE_ID,
} from '../../shared/google-ads-change-history';
import { IKAS_PRODUCTS_SOURCE_ID } from '../../shared/ikas-products';
import { BITKIMARK_SITEMAP_SOURCE_ID } from '../../shared/bitkimark-sitemap';
import { SERPAPI_SOURCE_ID, SERPAPI_DATASET_TYPE } from '../../shared/serpapi';
import type { ApiRequester } from '../sources/google-api/api-helpers';
import { IkasProductsSnapshotStore } from '../sources/ikas/ikas-products-snapshot-store';
import { ProductionDataPackageLoader } from '../export/production-data-package-loader';
import * as path from 'node:path';

type Repository = StateRepository;

const capabilities = (mode: string): SourceCapabilities => ({
  requires_browser: mode === 'GOOGLE_TRENDS_UI', requires_oauth: mode === 'OFFICIAL_API',
  may_require_manual_login: mode === 'GOOGLE_TRENDS_UI' || mode === 'OFFICIAL_API',
  supports_custom_date_range: mode === 'OFFICIAL_API' || mode === 'GOOGLE_TRENDS_UI',
  supports_direct_export: mode === 'GOOGLE_TRENDS_UI', supports_api: mode !== 'FILE_IMPORT' && mode !== 'HTTP_XML' && mode !== 'GOOGLE_TRENDS_UI',
  supports_resume: true, max_concurrency: 1,
});

class LazyWorkspaceSource implements CollectingDataSourceModule {
  constructor(
    readonly id: string,
    readonly name: string,
    readonly sourceMode: string,
    readonly datasetTypes: readonly string[],
    private readonly repository: Pick<StateRepository, 'getRun'>,
    private readonly resolve: (workspaceId: string, context: SourceCollectionContext) => CollectingDataSourceModule | null,
    private readonly capabilityOverrides: Partial<SourceCapabilities> = {},
  ) {}
  getCapabilities(): SourceCapabilities {
    return {
      ...capabilities(this.sourceMode),
      ...this.capabilityOverrides,
    };
  }
  async checkReadiness(): Promise<SourceReadinessResult> {
    return { source_id: this.id, readiness_status: 'READY', checked_at: new Date().toISOString(), message: null };
  }
  async collect(context: SourceCollectionContext): Promise<SourceCollectionResult> {
    const run = this.repository.getRun(context.run_id);
    if (!run || run.workspace_id.length === 0) return { result_type: 'FAILED', error_code: 'WORKSPACE_REQUIRED', message: 'Run Workspace ownership is unavailable.' };
    try {
      const source = this.resolve(run.workspace_id, context);
      if (!source) return { result_type: 'FAILED', error_code: 'CONFIGURATION_REQUIRED', message: `Source ${this.id} is not configured for this Workspace.` };
      return await source.collect(context);
    } catch (error) {
      return { result_type: 'FAILED', error_code: 'SOURCE_CONFIGURATION_INVALID', message: error instanceof Error ? error.message : 'Source configuration is invalid.' };
    }
  }
}


export interface ProductionCollectionRuntime {
  ikas_snapshots: IkasProductsSnapshotStore;
  source_registry: SourceRegistry;
  validator_registry: CollectionValidatorRegistry;
  orchestrator: CollectionOrchestrator;
}

export interface ProductionCollectionRuntimeInput {
  ikas_snapshots?: IkasProductsSnapshotStore;
  repository: Repository;
  credentialStore: CredentialStore;
  directories: ApplicationDirectories;
  googleTrendsSource: CollectingDataSourceModule;
  bitkimarkFetcher?: typeof fetch;
  serpApiRequester?: ApiRequester;
  logger?: StructuredLogSink | null;
}

export const createProductionCollectionRuntime = (input: ProductionCollectionRuntimeInput): ProductionCollectionRuntime => {
  const storage = new StorageManager(input.directories);
  const sourceRegistry = new SourceRegistry();
  sourceRegistry.register(new CurrentOrdersCsvSource(input.repository, storage));
  sourceRegistry.register(input.googleTrendsSource);
  const googleApi = new GoogleApiRuntimeFactory(input.repository, input.credentialStore);
  sourceRegistry.register(new LazyWorkspaceSource(
    GOOGLE_ADS_CUSTOMER_METADATA_SOURCE_ID, 'Google Ads Customer Metadata', 'OFFICIAL_API',
    [GOOGLE_ADS_CUSTOMER_METADATA_DATASET], input.repository,
    (workspaceId) => googleApi.createCustomerMetadataSource({ workspace_id: workspaceId }),
    { supports_custom_date_range: false },
  ));
  const serpApi = new SerpApiRuntimeFactory(
    input.repository,
    input.credentialStore,
    input.serpApiRequester,
  );

  sourceRegistry.register(new LazyWorkspaceSource(
    GOOGLE_ANALYTICS_4_SOURCE_ID,
    'Google Analytics 4',
    'OFFICIAL_API',
    GA4_SOURCE_DATASET_TYPES,
    input.repository,
    (workspaceId) =>
      googleApi.createGoogleAnalytics4Source({
        workspace_id: workspaceId,
      }),
  ));
  sourceRegistry.register(new LazyWorkspaceSource(GSC_QUERY_PAGE_SOURCE_ID, 'Google Search Console Query × Page', 'OFFICIAL_API', ['QUERY_PAGE', 'FINALITY_DISCOVERY'], input.repository, (workspaceId) => googleApi.createSearchConsoleSource({ workspace_id: workspaceId })));
  sourceRegistry.register(new LazyWorkspaceSource(GSC_QUERY_SOURCE_ID, 'Google Search Console Query', 'OFFICIAL_API', ['QUERY'], input.repository, (workspaceId) => googleApi.createSearchConsoleQuerySource({ workspace_id: workspaceId })));
  sourceRegistry.register(new LazyWorkspaceSource(GOOGLE_ADS_SEARCH_TERMS_SOURCE_ID, 'Google Ads Search Terms', 'OFFICIAL_API', ['SEARCH_TERMS'], input.repository,
    (workspaceId) => googleApi.createSearchTermsSource({ workspace_id: workspaceId })));
  sourceRegistry.register(new LazyWorkspaceSource(
    GOOGLE_ADS_SEARCH_REPORTING_SOURCE_ID,
    'Google Ads SEARCH Reporting',
    'OFFICIAL_API',
    ALL_GOOGLE_ADS_SEARCH_REPORTING_DATASET_TYPES,
    input.repository,
    (workspaceId) => googleApi.createSearchReportingSource({ workspace_id: workspaceId }),
  ));
  sourceRegistry.register(new LazyWorkspaceSource(
    GOOGLE_ADS_CONFIGURATION_SOURCE_ID,
    'Google Ads Configuration',
    'OFFICIAL_API',
    GOOGLE_ADS_CONFIGURATION_DATASET_TYPES,
    input.repository,
    (workspaceId) => googleApi.createConfigurationSource({ workspace_id: workspaceId }),
    { supports_custom_date_range: false },
  ));
  sourceRegistry.register(new LazyWorkspaceSource(
    GOOGLE_ADS_CHANGE_HISTORY_SOURCE_ID,
    'Google Ads Change History',
    'OFFICIAL_API',
    GOOGLE_ADS_CHANGE_HISTORY_DATASET_TYPES,
    input.repository,
    (workspaceId) => googleApi.createGoogleAdsChangeHistorySource({ workspace_id: workspaceId }),
  ));
  sourceRegistry.register(new LazyWorkspaceSource(GOOGLE_KEYWORD_PLANNER_SOURCE_ID, 'Google Keyword Planner', 'OFFICIAL_API', ['KEYWORD_HISTORICAL_METRICS'], input.repository,
    (workspaceId) => googleApi.createKeywordPlannerSource({ workspace_id: workspaceId })));
  sourceRegistry.register(new LazyWorkspaceSource(GOOGLE_KEYWORD_PLANNER_CSV_SOURCE_ID, 'Google Keyword Planner Manual CSV', 'FILE_IMPORT', ['KEYWORD_HISTORICAL_METRICS'], input.repository,
    () => new KeywordPlannerManualCsvSource()));
  sourceRegistry.register(new LazyWorkspaceSource(IKAS_PRODUCTS_SOURCE_ID, 'İkas Products', 'FILE_IMPORT', ['PRODUCTS'], input.repository,
    () => new IkasProductsSource()));
  sourceRegistry.register(new LazyWorkspaceSource(BITKIMARK_SITEMAP_SOURCE_ID, 'Bitkimark Sitemap', 'HTTP_XML', ['SITEMAP_URLS'], input.repository,
    () => new BitkimarkSitemapSource(input.bitkimarkFetcher)));
  sourceRegistry.register(new LazyWorkspaceSource(SERPAPI_SOURCE_ID, 'SerpApi Google SERP', 'THIRD_PARTY_API', [SERPAPI_DATASET_TYPE], input.repository, (workspaceId) => serpApi.createSource({ workspace_id: workspaceId })));

  const validators = new CollectionValidatorRegistry();
  validators.register(GOOGLE_ADS_CUSTOMER_METADATA_SOURCE_ID, new GoogleAdsCustomerMetadataValidator());
  validators.register('google-trends', new GoogleTrendsCollectionValidator());
  validators.register(
    GOOGLE_ANALYTICS_4_SOURCE_ID,
    new GoogleAnalytics4Validator(),
  );
  validators.register(
    GSC_QUERY_PAGE_SOURCE_ID,
    new GoogleSearchConsoleValidator(GSC_QUERY_PAGE_SOURCE_ID),
  );
  validators.register(
    GSC_QUERY_SOURCE_ID,
    new GoogleSearchConsoleValidator(GSC_QUERY_SOURCE_ID),
  );
  validators.register(
    GOOGLE_ADS_SEARCH_TERMS_SOURCE_ID,
    new GoogleAdsSearchTermsValidator(),
  );
  validators.register(
    GOOGLE_ADS_SEARCH_REPORTING_SOURCE_ID,
    new GoogleAdsSearchReportingValidator(),
  );
  validators.register(
    GOOGLE_ADS_CONFIGURATION_SOURCE_ID,
    new GoogleAdsConfigurationValidator(),
  );
  validators.register(
    GOOGLE_ADS_CHANGE_HISTORY_SOURCE_ID,
    new GoogleAdsChangeHistoryValidator(),
  );
  validators.register(
    GOOGLE_KEYWORD_PLANNER_SOURCE_ID,
    new KeywordPlannerValidator(),
  );
  validators.register(GOOGLE_KEYWORD_PLANNER_CSV_SOURCE_ID, new KeywordPlannerManualCsvValidator());
  validators.register(IKAS_PRODUCTS_SOURCE_ID, new IkasProductsValidator());
  validators.register('current-orders-csv', new CurrentOrdersCsvValidator());
  validators.register(BITKIMARK_SITEMAP_SOURCE_ID, new BitkimarkSitemapValidator());
  validators.register(SERPAPI_SOURCE_ID, new SerpApiValidator());
  const ikas_snapshots = input.ikas_snapshots ?? new IkasProductsSnapshotStore(path.join(input.directories.data, 'active-imports'),
    input.repository, new ProductionDataPackageLoader(input.repository, storage));
  return { ikas_snapshots, source_registry: sourceRegistry, validator_registry: validators, orchestrator: new CollectionOrchestrator(input.repository, storage, sourceRegistry, validators, new RunManager(input.repository), undefined, input.logger ?? null) };
};
