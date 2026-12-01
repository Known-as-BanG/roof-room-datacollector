import type {
  GoogleAnalytics4BatchedContentBundle,
  GoogleAnalytics4DatasetType,
  GoogleAnalytics4RawBundle,
} from '../../../shared/google-analytics-4';
import type {
  ApiRequester,
} from '../google-api/api-helpers';

import { GoogleApiTransportError } from '../google-api/api-helpers';
import { CONTENT_BUNDLE_SCHEMA_VERSION, CONTENT_DIMENSIONS, CONTENT_METRICS, partitionContentMetrics } from './google-analytics-4-content-contract';

const GA4_PAGE_LIMIT = 250_000 as const;

const PAID_FUNNEL_DIMENSIONS = [
  { name: 'date' },
  { name: 'sessionSource' },
  { name: 'sessionMedium' },
  { name: 'sessionCampaignId' },
  { name: 'sessionCampaignName' },
  { name: 'landingPage' },
  { name: 'deviceCategory' },
] as const;

const PAID_FUNNEL_METRICS = [
  { name: 'sessions' },
  { name: 'engagedSessions' },
  { name: 'itemViewEvents' },
  { name: 'addToCarts' },
  { name: 'checkouts' },
  { name: 'ecommercePurchases' },
  { name: 'transactions' },
  { name: 'totalPurchasers' },
  { name: 'purchaseRevenue' },
] as const;

// GA4 Data API runReport limits: at most 9 dimensions and 10 metrics per request (developers.google.com basics).
const GA4_MAX_DIMENSIONS_PER_REQUEST = 9;
const GA4_MAX_METRICS_PER_REQUEST = 10;

const GOOGLE_ADS_SESSION_DIMENSIONS = [
  { name: 'sessionGoogleAdsCustomerId' },
  { name: 'sessionGoogleAdsCampaignId' },
  { name: 'sessionGoogleAdsCampaignType' },
] as const;

// Funnel grain: the accepted landing/device funnel with native Ads identity; sessionCampaignName moves to the campaign grain
// so the request stays within the 9-dimension limit while every accepted metric is kept.
const PAID_FUNNEL_V2_DIMENSIONS = [
  { name: 'date' },
  { name: 'sessionSource' },
  { name: 'sessionMedium' },
  { name: 'sessionCampaignId' },
  { name: 'landingPage' },
  { name: 'deviceCategory' },
  ...GOOGLE_ADS_SESSION_DIMENSIONS,
] as const;

const PAID_FUNNEL_V2_METRICS = PAID_FUNNEL_METRICS;

// Campaign grain: session campaign name with native Ads identity, plus the two user metrics. Separate native request.
const PAID_FUNNEL_V2_CAMPAIGN_ENGAGEMENT_DIMENSIONS = [
  { name: 'date' },
  { name: 'sessionSource' },
  { name: 'sessionMedium' },
  { name: 'sessionCampaignId' },
  { name: 'sessionCampaignName' },
  ...GOOGLE_ADS_SESSION_DIMENSIONS,
] as const;

const PAID_FUNNEL_V2_CAMPAIGN_ENGAGEMENT_METRICS = [
  { name: 'sessions' },
  { name: 'engagedSessions' },
  { name: 'totalUsers' },
  { name: 'engagementRate' },
] as const;

// Sanitized provider error detail: the status and error fields only, never request headers, tokens or credentials.
const sanitizeProviderMessage = (message: string): string => message
  .replace(/Bearer\s+\S+/giu, 'Bearer [redacted]')
  .replace(/ya29\.[\w-]+/gu, '[redacted]')
  .replace(/1\/\/[\w-]+/gu, '[redacted]')
  .replace(/[A-Za-z0-9_-]{40,}/gu, '[redacted]')
  .slice(0, 300);

const providerErrorDetail = (body: unknown): string => {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return '';
  const error = (body as { error?: unknown }).error;
  if (typeof error !== 'object' || error === null) return '';
  const { status, message } = error as { status?: unknown; message?: unknown };
  const parts = [
    typeof status === 'string' && /^[A-Z_]{1,40}$/u.test(status) ? status : null,
    typeof message === 'string' && message.length > 0 ? sanitizeProviderMessage(message) : null,
  ].filter((part): part is string => part !== null);
  return parts.length === 0 ? '' : ` (${parts.join(': ')})`;
};

const PAID_FUNNEL_FILTER = {
  andGroup: {
    expressions: [
      {
        filter: {
          fieldName: 'sessionSource',
          stringFilter: {
            matchType: 'EXACT',
            value: 'google',
          },
        },
      },
      {
        filter: {
          fieldName: 'sessionMedium',
          stringFilter: {
            matchType: 'EXACT',
            value: 'cpc',
          },
        },
      },
    ],
  },
} as const;

const requireRowCount = (body: unknown): number => {
  if (
    typeof body !== 'object'
    || body === null
    || Array.isArray(body)
  ) {
    throw new Error('GA4 runReport response must be an object.');
  }

  const rowCount = (body as { rowCount?: unknown }).rowCount;

  if (
    typeof rowCount !== 'number'
    || !Number.isInteger(rowCount)
    || rowCount < 0
  ) {
    throw new Error('GA4 runReport response must include rowCount.');
  }

  return rowCount;
};

const reportShapeForDataset = (
  datasetType: GoogleAnalytics4DatasetType,
): {
  dimensions: readonly { readonly name: string }[];
  metrics: readonly { readonly name: string }[];
  dimensionFilter?: typeof PAID_FUNNEL_FILTER;
} => {
  switch (datasetType) {
    case 'GA4_CONTENT_PERFORMANCE':
      return {
        dimensions: CONTENT_DIMENSIONS,
        metrics: CONTENT_METRICS.map(({ name }) => ({ name })),
      };

    case 'GA4_PAID_FUNNEL':
      return {
        dimensions: PAID_FUNNEL_DIMENSIONS,
        metrics: PAID_FUNNEL_METRICS,
        dimensionFilter: PAID_FUNNEL_FILTER,
      };

    case 'GA4_PAID_FUNNEL_V2':
      return {
        dimensions: assertWithinRequestLimits(PAID_FUNNEL_V2_DIMENSIONS, PAID_FUNNEL_V2_METRICS),
        metrics: PAID_FUNNEL_V2_METRICS,
        dimensionFilter: PAID_FUNNEL_FILTER,
      };

    case 'GA4_PAID_FUNNEL_V2_CAMPAIGN_ENGAGEMENT':
      return {
        dimensions: assertWithinRequestLimits(
          PAID_FUNNEL_V2_CAMPAIGN_ENGAGEMENT_DIMENSIONS,
          PAID_FUNNEL_V2_CAMPAIGN_ENGAGEMENT_METRICS,
        ),
        metrics: PAID_FUNNEL_V2_CAMPAIGN_ENGAGEMENT_METRICS,
        dimensionFilter: PAID_FUNNEL_FILTER,
      };
  }
};

// Fails closed before any provider call if a shape would exceed the documented per-request limits.
function assertWithinRequestLimits<T extends readonly { readonly name: string }[]>(
  dimensions: T,
  metrics: readonly { readonly name: string }[],
): T {
  if (dimensions.length > GA4_MAX_DIMENSIONS_PER_REQUEST || metrics.length > GA4_MAX_METRICS_PER_REQUEST) {
    throw new Error(`GA4 request shape exceeds documented limits: ${dimensions.length} dimensions and ${metrics.length} metrics.`);
  }
  return dimensions;
}

export class GoogleAnalytics4PartialAcquisitionError extends Error {
  constructor(readonly bundle: GoogleAnalytics4BatchedContentBundle) {
    super('GA4 Content metric-group acquisition is incomplete.');
  }
}

const collectContentRaw = async (
  input: { property_id: string; start_date: string; end_date: string },
  requester: ApiRequester,
): Promise<GoogleAnalytics4BatchedContentBundle> => {
  const groups = partitionContentMetrics(CONTENT_METRICS);
  const bundle: GoogleAnalytics4BatchedContentBundle = {
    bundle_schema_version: CONTENT_BUNDLE_SCHEMA_VERSION,
    dataset_type: 'GA4_CONTENT_PERFORMANCE',
    request: { ...input, limit: GA4_PAGE_LIMIT, metric_groups: groups.map((group) => group.map(({ name }) => name)) },
    pages: [],
    acquisition: { status: 'COMPLETE' },
  };

  for (let groupIndex = 0; groupIndex < groups.length; groupIndex += 1) {
    let offset = 0;
    let httpStatus: number | undefined;
    try {
      for (;;) {
        httpStatus = undefined;
        const response = await requester({
          url: `https://analyticsdata.googleapis.com/v1beta/properties/${input.property_id}:runReport`,
          method: 'POST',
          body: {
            dateRanges: [{ startDate: input.start_date, endDate: input.end_date }],
            dimensions: [...CONTENT_DIMENSIONS],
            metrics: groups[groupIndex].map(({ name }) => ({ name })),
            limit: GA4_PAGE_LIMIT,
            offset,
          },
        });
        httpStatus = response.status;
        if (response.status < 200 || response.status >= 300) {
          throw new Error(`GA4 runReport provider error HTTP ${response.status}${providerErrorDetail(response.body)}.`);
        }
        if (!response.raw_body) throw new Error('GA4 runReport requires exact provider raw response bytes.');
        // Preserve received bytes before interpreting rowCount or attempting another page/group.
        bundle.pages.push({ metric_group_index: groupIndex, offset, raw_body_text: new TextDecoder().decode(response.raw_body) });
        const rowCount = requireRowCount(response.body);
        offset += GA4_PAGE_LIMIT;
        if (offset >= rowCount) break;
      }
    } catch (error) {
      if (bundle.pages.length === 0) throw error;
      bundle.acquisition = {
        status: 'INCOMPLETE',
        failure: {
          group_index: groupIndex,
          offset,
          error_code: error instanceof GoogleApiTransportError ? error.code : 'GA4_API_FAILED',
          ...(httpStatus === undefined ? {} : { http_status: httpStatus }),
        },
      };
      throw new GoogleAnalytics4PartialAcquisitionError(bundle);
    }
  }
  return bundle;
};

export const collectGoogleAnalytics4Raw = async (
  input: {
    property_id: string;
    dataset_type: GoogleAnalytics4DatasetType;
    start_date: string;
    end_date: string;
  },
  requester: ApiRequester,
): Promise<GoogleAnalytics4RawBundle> => {
  if (input.dataset_type === 'GA4_CONTENT_PERFORMANCE') {
    const { property_id, start_date, end_date } = input;
    return collectContentRaw({ property_id, start_date, end_date }, requester);
  }
  const reportShape = reportShapeForDataset(input.dataset_type);
  const pages: GoogleAnalytics4RawBundle['pages'] = [];

  let offset = 0;

  for (;;) {
    const response = await requester({
      url:
        `https://analyticsdata.googleapis.com/v1beta/properties/`
        + `${input.property_id}:runReport`,
      method: 'POST',
      body: {
        dateRanges: [{
          startDate: input.start_date,
          endDate: input.end_date,
        }],
        dimensions: [...reportShape.dimensions],
        metrics: [...reportShape.metrics],
        ...(reportShape.dimensionFilter === undefined
          ? {}
          : { dimensionFilter: reportShape.dimensionFilter }),
        limit: GA4_PAGE_LIMIT,
        offset,
      },
    });

    if (response.status < 200 || response.status >= 300) {
      throw new Error(
        `GA4 runReport provider error HTTP ${response.status}${providerErrorDetail(response.body)}.`,
      );
    }

    if (!response.raw_body) {
      throw new Error(
        'GA4 runReport requires exact provider raw response bytes.',
      );
    }

    const rowCount = requireRowCount(response.body);

    pages.push({
      offset,
      raw_body_text: new TextDecoder().decode(response.raw_body),
    });

    const nextOffset = offset + GA4_PAGE_LIMIT;

    if (nextOffset >= rowCount) break;

    offset = nextOffset;
  }

  return {
    bundle_schema_version: 1,
    dataset_type: input.dataset_type,
    request: {
      property_id: input.property_id,
      start_date: input.start_date,
      end_date: input.end_date,
      limit: GA4_PAGE_LIMIT,
    },
    pages,
  };
};
