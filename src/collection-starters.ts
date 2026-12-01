// Suggested starting sets for a new collection. One dataset per source (a preset holds one task per
// source) and no single-source Google Ads tasks, so every set is a valid multi-dataset collection.
export interface CollectionStarter {
  id: string;
  name: string;
  description: string;
  task_ids: readonly string[];
}

export const COLLECTION_STARTERS: readonly CollectionStarter[] = [
  {
    id: 'keyword-research',
    name: 'Keyword research',
    description: 'Keyword Planner, SERP snapshot, Trends and Search Console queries',
    task_ids: [
      'keyword-planner-historical-metrics',
      'serpapi-serp-snapshot',
      'google-trends-interest-over-time',
      'gsc-query-page-current-28-days',
    ],
  },
  {
    id: 'seo-performance',
    name: 'SEO performance',
    description: 'Search Console, Analytics and sitemap',
    task_ids: ['gsc-query-page-current-28-days', 'google-analytics-4', 'bitkimark-sitemap'],
  },
  {
    id: 'ads-performance',
    name: 'Google Ads performance',
    description: 'Search terms, account configuration and paid funnel',
    task_ids: ['google-ads-search-terms-30-days', 'google-ads-configuration', 'google-analytics-4-paid-funnel-v2'],
  },
];
