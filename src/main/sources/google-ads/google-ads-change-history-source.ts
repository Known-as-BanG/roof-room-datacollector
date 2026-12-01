import type {
  CollectingDataSourceModule,
  SourceCollectionContext,
  SourceCollectionResult,
} from '../../../shared/collection';
import type {
  SourceCapabilities,
  SourceReadinessResult,
} from '../../../shared/source';
import type { ApiRequester } from '../google-api/api-helpers';
import {
  GOOGLE_ADS_CHANGE_HISTORY_DATASET_TYPES,
  GOOGLE_ADS_CHANGE_HISTORY_SOURCE_ID,
} from '../../../shared/google-ads-change-history';
import {
  requestGoogleAdsChangeHistoryRaw,
  createGoogleAdsChangeHistoryJobContext,
  buildGoogleAdsChangeHistoryQuery,
  assertGoogleAdsChangeHistoryPeriod,
} from './google-ads-change-history-request';
import { mapGoogleApiCollectionError } from '../google-api/google-api-error';

const capabilities = (): SourceCapabilities => ({
  requires_browser: false,
  requires_oauth: true,
  may_require_manual_login: true,
  supports_custom_date_range: true,
  supports_direct_export: false,
  supports_api: true,
  supports_resume: true,
  max_concurrency: 1,
});

export class GoogleAdsChangeHistorySource implements CollectingDataSourceModule {
  readonly id = GOOGLE_ADS_CHANGE_HISTORY_SOURCE_ID;
  readonly name = 'Google Ads Change History';
  readonly sourceMode = 'OFFICIAL_API';
  readonly datasetTypes = GOOGLE_ADS_CHANGE_HISTORY_DATASET_TYPES;

  constructor(
    private readonly customerId: string | null,
    private readonly requester: ApiRequester,
    private readonly now: () => Date = () => new Date(),
  ) {}

  getCapabilities(): SourceCapabilities {
    return capabilities();
  }

  async checkReadiness(): Promise<SourceReadinessResult> {
    return {
      source_id: this.id,
      readiness_status: this.customerId ? 'READY' : 'NOT_CONFIGURED',
      checked_at: new Date().toISOString(),
      message: this.customerId ? null : 'Google Ads customer is required.',
    };
  }

  async collect(
    context: SourceCollectionContext,
  ): Promise<SourceCollectionResult> {
    if (!this.customerId) {
      return {
        result_type: 'FAILED',
        error_code: 'CONFIGURATION_REQUIRED',
        message: 'Google Ads customer is required.',
      };
    }

    let jobContext:
      ReturnType<
        typeof createGoogleAdsChangeHistoryJobContext
      >;

    try {
      jobContext =
        createGoogleAdsChangeHistoryJobContext(
          context.source_context,
        );

      if (
        jobContext.customer_id === this.customerId
          ? false
          : true
      ) {
        throw new Error(
          'Google Ads Change History reviewed customer does not match the active Workspace connection.',
        );
      }
      assertGoogleAdsChangeHistoryPeriod(jobContext, this.now());
    } catch (error) {
      return {
        result_type: 'FAILED',
        error_code: 'SOURCE_CONFIGURATION_INVALID',
        message:
          error instanceof Error ? error.message : 'Google Ads Change History requires valid immutable reviewed context; Review again.',
      };
    }

    try {
      const raw =
        await requestGoogleAdsChangeHistoryRaw(
          {
            customer_id:
              jobContext.customer_id,
            query:
              buildGoogleAdsChangeHistoryQuery({
                requested_date_start:
                  jobContext.requested_date_start,
                requested_date_end:
                  jobContext.requested_date_end,
              }),
          },
          this.requester,
        );

      return {
        result_type: 'ARTIFACT_PRODUCED',
        preferred_filename: 'google-ads-change-history.json',
        media_type: 'application/json',
        bytes: raw.raw_bytes,
        acquisition_metadata: raw.acquisition_metadata,
      };
    } catch (error) {
      return mapGoogleApiCollectionError(
        error,
        'GOOGLE_ADS_CHANGE_HISTORY_FAILED',
        'Google Ads Change History request failed.',
      );
    }
  }
}
