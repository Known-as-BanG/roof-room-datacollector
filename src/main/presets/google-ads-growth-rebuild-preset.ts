import type { ReusableCollectionConfiguration } from '../../shared/collection-configuration';

export const GOOGLE_ADS_GROWTH_REBUILD_PRESET_NAME =
  'Google Ads Growth';

export const createGoogleAdsGrowthRebuildPreset =
(): ReusableCollectionConfiguration => ({
  sources: {
    'google-ads-search-reporting': {
      included: true,
      customer_id: null,
      date_policy: 'TODAY_MINUS_30_TO_YESTERDAY',
      requested_date_start: null,
      requested_date_end: null,
      datasets: [
        'CAMPAIGN_PERFORMANCE',
        'AD_GROUP_PERFORMANCE',
        'KEYWORD_PERFORMANCE',
        'SEARCH_TERMS',
        'AD_PERFORMANCE',
        'RSA_ASSET_PERFORMANCE',
      ],
    },
    'google-ads-change-history': {
      included: true,
      customer_id: null,
      date_policy: 'TODAY_MINUS_30_TO_YESTERDAY',
      requested_date_start: null,
      requested_date_end: null,
      dataset_type: 'CHANGE_HISTORY',
    },
    'google-ads-configuration': {
      included: true,
      customer_id: null,
      datasets: [
        'CAMPAIGN_NEGATIVE_KEYWORDS',
        'AD_GROUP_NEGATIVE_KEYWORDS',
        'SHARED_NEGATIVE_KEYWORDS',
        'CAMPAIGN_NEGATIVE_KEYWORD_LISTS',
        'ACCOUNT_NEGATIVE_KEYWORD_LISTS',
        'CONVERSION_ACTIONS',
        'CUSTOMER_CONVERSION_GOALS',
        'CONVERSION_GOAL_CAMPAIGN_CONFIGS',
        'CAMPAIGN_CONVERSION_GOALS',
        'CUSTOM_CONVERSION_GOALS',
        'CUSTOMER_CONVERSION_TRACKING_SETTINGS',
        'CAMPAIGN_SETTINGS',
        'CAMPAIGN_BUDGETS',
        'CAMPAIGN_TARGETING_CRITERIA',
      ],
    },
    'google-analytics-4': {
      included: true,
      date_policy: 'TODAY_MINUS_30_TO_YESTERDAY',
      requested_date_start: null,
      requested_date_end: null,
      datasets: [
        'GA4_PAID_FUNNEL',
      ],
    },
    'google-ads-search-terms': {
      included: true,
      customer_id: null,
      tasks: [
        { task_id: 'google-ads-search-terms-7-days', date_policy: 'TODAY_MINUS_7_TO_YESTERDAY' },
        { task_id: 'google-ads-search-terms-30-days', date_policy: 'TODAY_MINUS_30_TO_YESTERDAY' },
      ],
    },
    'google-search-console-query': {
      included: true,
      task_id: 'gsc-query-current-previous-28-days',
      date_ranges: [],
    },
    'google-search-console-query-page': {
      included: true,
      tasks: [
        {
          task_id: 'gsc-query-page-current-28-days',
          date_policy: 'TODAY_MINUS_28_TO_YESTERDAY',
        },
        {
          task_id: 'gsc-current-90-days',
          date_policy: 'TODAY_MINUS_90_TO_YESTERDAY',
        },
        {
          task_id: 'gsc-long-16-months',
          date_policy: 'TODAY_MINUS_16_CALENDAR_MONTHS_TO_YESTERDAY',
        },
      ],
      date_ranges: [],
    },
    'google-trends': {
      included: true,
      task_id: 'google-trends-interest-over-time',
      date_policy: 'TODAY_MINUS_24_CALENDAR_MONTHS_TO_YESTERDAY',
      dataset_type: 'INTEREST_OVER_TIME',
      date_ranges: [],
      query_groups: [],
    },
    'google-keyword-planner': {
      included: true,
      task_id: 'keyword-planner-historical-metrics',
      groups: [],
    },
  },
});
