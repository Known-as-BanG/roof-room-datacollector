import type { WorkspaceSourceConnectionRecord } from '../../../shared/workspace-connection';
import {
  GSC_QUERY_PAGE_SOURCE_ID,
  GOOGLE_ADS_SEARCH_TERMS_SOURCE_ID,
  GOOGLE_KEYWORD_PLANNER_SOURCE_ID,
} from '../../../shared/google-api';
import {
  GOOGLE_ANALYTICS_4_SOURCE_ID,
} from '../../../shared/google-analytics-4';
import {
  GOOGLE_ADS_CHANGE_HISTORY_SOURCE_ID,
} from '../../../shared/google-ads-change-history';
import {
  GOOGLE_ADS_SEARCH_REPORTING_SOURCE_ID,
} from '../../../shared/google-ads-search-reporting';
import type { CredentialStore } from '../../core/credential-store';
import type { StateRepository } from '../../storage/state-repository';
import { GoogleAdsSearchTermsSource, GoogleKeywordPlannerSource } from '../google-ads/google-ads-sources';
import {
  GoogleAdsSearchReportingSource,
  type GoogleAdsSearchReportingDatasetDescriptor,
} from '../google-ads/search-reporting-source';
import { GoogleAdsConfigurationSource } from '../google-ads/configuration-source';
import { GoogleAdsCustomerMetadataSource } from '../google-ads/customer-metadata';
import {
  GoogleSearchConsoleQuerySource,
  GoogleSearchConsoleSource,
} from '../google-search-console/google-search-console-source';
import {
  GoogleAnalytics4Source,
} from '../google-analytics-4/google-analytics-4-source';
import {
  GoogleAdsChangeHistorySource,
} from '../google-ads/google-ads-change-history-source';
import { createFetchApiRequester, type ApiRequester } from './api-helpers';
import {
  assertGoogleLiveAcceptanceConfirmation,
  createAuthenticatedRequester,
  GoogleOAuthClient,
  GOOGLE_LIVE_ACCEPTANCE_CONFIRMATION,
} from './google-auth';

export {
  assertGoogleLiveAcceptanceConfirmation,
  GOOGLE_LIVE_ACCEPTANCE_CONFIRMATION,
};

const requireMetadataString = (
  connection: WorkspaceSourceConnectionRecord,
  key: string,
): string => {
  const value = connection.safe_metadata[key];
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(
      `Google connection ${connection.source_id} requires safe metadata ${key}.`,
    );
  }
  return value;
};

const optionalMetadataString = (
  connection: WorkspaceSourceConnectionRecord,
  key: string,
): string | null => {
  const value = connection.safe_metadata[key];
  return typeof value === 'string' && value.trim() ? value : null;
};

const normalizeGoogleAdsCustomerId = (value: string): string => {
  const normalized = value.replace(/-/gu, '');
  if (!/^\d+$/u.test(normalized)) {
    throw new Error('Google Ads customer IDs must contain only digits or hyphens.');
  }
  return normalized;
};

const normalizeGoogleAnalytics4PropertyId = (
  value: string,
): string => {
  const normalized = value.trim();

  if (!/^\d+$/u.test(normalized)) {
    throw new Error(
      'Google Analytics 4 Property ID must contain digits only.',
    );
  }

  return normalized;
};

export class GoogleApiRuntimeFactory {
  constructor(
    private readonly repository: Pick<
      StateRepository,
      'getSourceConnection' | 'upsertSourceConnection'
    >,
    private readonly credentialStore: CredentialStore,
    private readonly requester: ApiRequester = createFetchApiRequester(),
  ) {}

  private requireConnection(
    workspaceId: string,
    sourceId: string,
  ): WorkspaceSourceConnectionRecord {
    const connection = this.repository.getSourceConnection(workspaceId, sourceId);
    if (!connection) {
      throw new Error(`Google source connection is not configured: ${sourceId}`);
    }
    if (!connection.credential_ref) {
      throw new Error(`Google source credential is not configured: ${sourceId}`);
    }
    return connection;
  }

  private googleAnalytics4Requester(workspaceId: string) {
    const connection = this.requireConnection(workspaceId, GOOGLE_ANALYTICS_4_SOURCE_ID);
    const propertyId = normalizeGoogleAnalytics4PropertyId(requireMetadataString(connection, 'property_id'));
    const oauth = new GoogleOAuthClient(this.credentialStore, connection.credential_ref as string, this.requester,
      () => this.markReauthorizationRequired(connection));
    return { propertyId, requester: createAuthenticatedRequester(oauth, this.requester) };
  }

  createGoogleAnalytics4Source(input: {
    workspace_id: string;
  }): GoogleAnalytics4Source {
    const { propertyId, requester } = this.googleAnalytics4Requester(input.workspace_id);
    return new GoogleAnalytics4Source(propertyId, requester);
  }

  createSearchConsoleSource(input: {
    workspace_id: string;
  }): GoogleSearchConsoleSource {
    const connection = this.requireConnection(
      input.workspace_id,
      GSC_QUERY_PAGE_SOURCE_ID,
    );
    const oauth = new GoogleOAuthClient(
      this.credentialStore,
      connection.credential_ref as string,
      this.requester,
      () => this.markReauthorizationRequired(connection),
    );
    return new GoogleSearchConsoleSource(
      requireMetadataString(connection, 'site_url'),
      createAuthenticatedRequester(oauth, this.requester)
    );
  }

  createSearchConsoleQuerySource(input: {
    workspace_id: string;
  }): GoogleSearchConsoleQuerySource {
    const connection = this.requireConnection(
      input.workspace_id,
      GSC_QUERY_PAGE_SOURCE_ID,
    );

    const oauth = new GoogleOAuthClient(
      this.credentialStore,
      connection.credential_ref as string,
      this.requester,
      () => this.markReauthorizationRequired(connection),
    );

    return new GoogleSearchConsoleQuerySource(
      requireMetadataString(connection, 'site_url'),
      createAuthenticatedRequester(
        oauth,
        this.requester,
      ),
    );
  }

  createLiveSearchConsoleSmokeSource(input: {
    workspace_id: string;
    confirmation: string | undefined;
  }): GoogleSearchConsoleSource {
    assertGoogleLiveAcceptanceConfirmation(input.confirmation);
    return this.createSearchConsoleSource(input);
  }

  createSearchTermsSource(input: {
    workspace_id: string;
  }): GoogleAdsSearchTermsSource {
    const connection = this.requireConnection(
      input.workspace_id,
      GOOGLE_ADS_SEARCH_TERMS_SOURCE_ID,
    );
    return new GoogleAdsSearchTermsSource(
      normalizeGoogleAdsCustomerId(
        requireMetadataString(connection, 'customer_id'),
      ),
      this.createGoogleAdsRequester(connection),
    );
  }

  createLiveSearchTermsSmokeSource(input: {
    workspace_id: string;
    confirmation: string | undefined;
  }): GoogleAdsSearchTermsSource {
    assertGoogleLiveAcceptanceConfirmation(input.confirmation);
    return this.createSearchTermsSource(input);
  }

  createSearchReportingSource(
    input: { workspace_id: string },
    descriptors?: readonly GoogleAdsSearchReportingDatasetDescriptor[],
  ): GoogleAdsSearchReportingSource {
    const connection = this.requireConnection(
      input.workspace_id,
      GOOGLE_ADS_SEARCH_REPORTING_SOURCE_ID,
    );
    const customerId = normalizeGoogleAdsCustomerId(
      requireMetadataString(connection, 'customer_id'),
    );
    const requester = this.createGoogleAdsRequester(connection);
    return descriptors === undefined
      ? new GoogleAdsSearchReportingSource(customerId, requester)
      : new GoogleAdsSearchReportingSource(
        customerId,
        requester,
        descriptors,
      );
  }


  createGoogleAdsChangeHistorySource(input: {
    workspace_id: string;
  }): GoogleAdsChangeHistorySource {
    const connection = this.requireConnection(
      input.workspace_id,
      GOOGLE_ADS_CHANGE_HISTORY_SOURCE_ID,
    );

    return new GoogleAdsChangeHistorySource(
      normalizeGoogleAdsCustomerId(
        requireMetadataString(
          connection,
          'customer_id',
        ),
      ),
      this.createGoogleAdsRequester(connection),
    );
  }


  createConfigurationSource(input: {
    workspace_id: string;
  }): GoogleAdsConfigurationSource {
    const connection = this.requireConnection(
      input.workspace_id,
      GOOGLE_ADS_SEARCH_TERMS_SOURCE_ID,
    );

    return new GoogleAdsConfigurationSource(
      normalizeGoogleAdsCustomerId(
        requireMetadataString(connection, 'customer_id'),
      ),
      this.createGoogleAdsRequester(connection),
    );
  }

  createCustomerMetadataSource(input: { workspace_id: string }): GoogleAdsCustomerMetadataSource {
    const connection = this.requireConnection(input.workspace_id, GOOGLE_ADS_SEARCH_TERMS_SOURCE_ID);
    return new GoogleAdsCustomerMetadataSource(
      normalizeGoogleAdsCustomerId(requireMetadataString(connection, 'customer_id')),
      this.createGoogleAdsRequester(connection),
    );
  }

  createKeywordPlannerSource(input: {
    workspace_id: string;
  }): GoogleKeywordPlannerSource {
    const connection = this.requireConnection(
      input.workspace_id,
      GOOGLE_KEYWORD_PLANNER_SOURCE_ID,
    );
    return new GoogleKeywordPlannerSource(
      normalizeGoogleAdsCustomerId(
        requireMetadataString(connection, 'customer_id'),
      ),
      this.createGoogleAdsRequester(connection),
    );
  }

  createLiveKeywordPlannerSmokeSource(input: {
    workspace_id: string;
    confirmation: string | undefined;
  }): GoogleKeywordPlannerSource {
    assertGoogleLiveAcceptanceConfirmation(input.confirmation);
    return this.createKeywordPlannerSource(input);
  }

  private createGoogleAdsRequester(
    connection: WorkspaceSourceConnectionRecord,
  ): ApiRequester {
    const oauth = new GoogleOAuthClient(
      this.credentialStore,
      connection.credential_ref as string,
      this.requester,
      () => this.markReauthorizationRequired(connection),
    );
    const loginCustomerId = optionalMetadataString(
      connection,
      'login_customer_id',
    );
    return createAuthenticatedRequester(oauth, this.requester, {
      google_ads: true,
      login_customer_id: loginCustomerId === null
        ? null
        : normalizeGoogleAdsCustomerId(loginCustomerId),
    });
  }

  private markReauthorizationRequired(
    connection: WorkspaceSourceConnectionRecord,
  ): void {
    this.repository.upsertSourceConnection({
      workspace_id: connection.workspace_id,
      source_id: connection.source_id,
      credential_ref: connection.credential_ref,
      safe_metadata: {
        ...connection.safe_metadata,
        authorization_state: 'REAUTHORIZATION_REQUIRED',
      },
    });
  }
}
