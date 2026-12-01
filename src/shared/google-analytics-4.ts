export const GOOGLE_ANALYTICS_4_SOURCE_ID =
  'google-analytics-4' as const;

export const GA4_DATASET_TYPES = [
  'GA4_CONTENT_PERFORMANCE',
  'GA4_PAID_FUNNEL',
] as const;

// Default Runs keep the accepted two datasets. The v2 paid funnel is opt-in and separately versioned.
export const GA4_PAID_FUNNEL_V2_DATASET_TYPE = 'GA4_PAID_FUNNEL_V2' as const;

// The v2 Ads identity dimensions plus the funnel grain exceed the GA4 per-request limits together with totalUsers and engagementRate,
// so the campaign-grain engagement metrics are a separate native request with their own dimension set and raw evidence.
export const GA4_PAID_FUNNEL_V2_CAMPAIGN_ENGAGEMENT_DATASET_TYPE = 'GA4_PAID_FUNNEL_V2_CAMPAIGN_ENGAGEMENT' as const;

export const GA4_SOURCE_DATASET_TYPES = [
  ...GA4_DATASET_TYPES,
  GA4_PAID_FUNNEL_V2_DATASET_TYPE,
  GA4_PAID_FUNNEL_V2_CAMPAIGN_ENGAGEMENT_DATASET_TYPE,
] as const;

export type GoogleAnalytics4DatasetType =
  (typeof GA4_SOURCE_DATASET_TYPES)[number];

export const isGoogleAnalytics4PaidFunnelDataset = (
  datasetType: string,
): datasetType is 'GA4_PAID_FUNNEL'
  | typeof GA4_PAID_FUNNEL_V2_DATASET_TYPE
  | typeof GA4_PAID_FUNNEL_V2_CAMPAIGN_ENGAGEMENT_DATASET_TYPE => (
  datasetType === 'GA4_PAID_FUNNEL'
  || datasetType === GA4_PAID_FUNNEL_V2_DATASET_TYPE
  || datasetType === GA4_PAID_FUNNEL_V2_CAMPAIGN_ENGAGEMENT_DATASET_TYPE
);

export interface GoogleAnalytics4ConnectionMetadata {
  property_id: string;
}

export const GA4_PAID_FUNNEL_SESSION_FILTER = {
  session_source: 'google',
  session_medium: 'cpc',
} as const;

export type GoogleAnalytics4RequestContext =
  | {
      dataset_type: 'GA4_CONTENT_PERFORMANCE';
      property_id?: string;
      start_date: string;
      end_date: string;
    }
  | {
      dataset_type: 'GA4_PAID_FUNNEL';
      property_id?: string;
      start_date: string;
      end_date: string;
      session_filter: typeof GA4_PAID_FUNNEL_SESSION_FILTER;
    }
  | {
      dataset_type: typeof GA4_PAID_FUNNEL_V2_DATASET_TYPE;
      property_id?: string;
      start_date: string;
      end_date: string;
      session_filter: typeof GA4_PAID_FUNNEL_SESSION_FILTER;
    }
  | {
      dataset_type: typeof GA4_PAID_FUNNEL_V2_CAMPAIGN_ENGAGEMENT_DATASET_TYPE;
      property_id?: string;
      start_date: string;
      end_date: string;
      session_filter: typeof GA4_PAID_FUNNEL_SESSION_FILTER;
    };

export interface GoogleAnalytics4ProviderMetadata {
  currency_code: string | null;
  time_zone: string | null;
}

export interface GoogleAnalytics4ContentPerformanceRow {
  landing_page: string;
  active_users: number | null;
  total_users?: number | null;
  user_engagement_duration?: number | null;
  sessions: number | null;
  engaged_sessions: number | null;
  engagement_rate: number | null;
  key_events: number | null;
  item_view_events: number | null;
  add_to_carts: number | null;
  checkouts: number | null;
  ecommerce_purchases: number | null;
  transactions: number | null;
  purchase_revenue: number | null;
}

export interface GoogleAnalytics4PaidFunnelRow {
  performance_date: string;
  session_source: string;
  session_medium: string;
  session_campaign_id: string;
  session_campaign_name: string;
  landing_page: string;
  device_category: string;
  sessions: number | null;
  engaged_sessions: number | null;
  item_view_events: number | null;
  add_to_carts: number | null;
  checkouts: number | null;
  ecommerce_purchases: number | null;
  transactions: number | null;
  total_purchasers: number | null;
  purchase_revenue: number | null;
}

// Funnel grain (landing page and device) with native Google Ads session attribution. "(not set)" and other placeholders are preserved as observed.
export interface GoogleAnalytics4PaidFunnelV2Row {
  performance_date: string;
  session_source: string;
  session_medium: string;
  session_campaign_id: string;
  landing_page: string;
  device_category: string;
  session_google_ads_customer_id: string;
  session_google_ads_campaign_id: string;
  session_google_ads_campaign_type: string;
  sessions: number | null;
  engaged_sessions: number | null;
  item_view_events: number | null;
  add_to_carts: number | null;
  checkouts: number | null;
  ecommerce_purchases: number | null;
  transactions: number | null;
  total_purchasers: number | null;
  purchase_revenue: number | null;
}

// Campaign grain (session campaign name) with user metrics. Not joinable to the funnel grain; each dataset stands alone.
export interface GoogleAnalytics4PaidFunnelCampaignEngagementRow {
  performance_date: string;
  session_source: string;
  session_medium: string;
  session_campaign_id: string;
  session_campaign_name: string;
  session_google_ads_customer_id: string;
  session_google_ads_campaign_id: string;
  session_google_ads_campaign_type: string;
  sessions: number | null;
  engaged_sessions: number | null;
  total_users: number | null;
  engagement_rate: number | null;
}

export interface GoogleAnalytics4RawPage {
  offset: number;
  raw_body_text: string;
  metric_group_index?: number;
}

interface GoogleAnalytics4RawBundleBase {
  dataset_type: GoogleAnalytics4DatasetType;
  request: {
    property_id: string;
    start_date: string;
    end_date: string;
    limit: 250000;
  };
  pages: GoogleAnalytics4RawPage[];
}

export interface GoogleAnalytics4BatchedContentBundle extends GoogleAnalytics4RawBundleBase {
  bundle_schema_version: number;
  dataset_type: 'GA4_CONTENT_PERFORMANCE';
  request: GoogleAnalytics4RawBundleBase['request'] & { metric_groups: string[][] };
  acquisition: {
    status: 'COMPLETE' | 'INCOMPLETE';
    failure?: {
      group_index: number;
      offset: number;
      error_code: string;
      http_status?: number;
    };
  };
}

export type GoogleAnalytics4RawBundle =
  | (GoogleAnalytics4RawBundleBase & { bundle_schema_version: 1 | 2 })
  | GoogleAnalytics4BatchedContentBundle;

export const isGoogleAnalytics4BatchedContentBundle = (
  bundle: GoogleAnalytics4RawBundle,
): bundle is GoogleAnalytics4BatchedContentBundle => bundle.bundle_schema_version >= 3;
