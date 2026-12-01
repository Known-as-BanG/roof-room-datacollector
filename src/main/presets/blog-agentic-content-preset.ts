import type { ReusableCollectionConfiguration } from '../../shared/collection-configuration';

export const BLOG_AGENTIC_CONTENT_PRESET_WINDOWS = [30] as const;

export type BlogAgenticContentPresetWindow =
  (typeof BLOG_AGENTIC_CONTENT_PRESET_WINDOWS)[number];

export const BLOG_AGENTIC_CONTENT_PRESET_NAME = 'Blog - 30 Day';
export const BLOG_AGENTIC_FINALIZE_PRESET_NAME = 'Blog 6+1 - Manual Review';

export const getBlogAgenticContentPresetName = (
  windowDays: BlogAgenticContentPresetWindow,
): string => `Blog - ${windowDays} Day`;

const KEYWORD_PLANNER_GROUPS = [
  {
    group_id: 'KWP-FICUS', group_name: 'KWP-FICUS', keywords: [
      'ficus', 'ficus çeşitleri', 'ficus türleri', 'ficus bakımı', 'ficus benjamin',
      'ficus benjamina', 'benjamin çiçeği', 'ağlayan incir', 'ağlayan incir ağacı', 'ficus lyrata',
      'keman yapraklı kauçuk', 'keman yapraklı kauçuk çiçeği', 'ficus elastica', 'kauçuk çiçeği', 'kauçuk bitkisi',
      'kauçuk ağacı', 'ficus ginseng', 'ficus microcarpa', 'ficus yaprak döküyor', 'ficus yaprakları neden sararır',
      'ficus sulama', 'ficus ışık ihtiyacı', 'ficus için saksı', 'ficus fiyatları', 'ficus satın al',
    ],
  },
  {
    group_id: 'KWP-PASA', group_name: 'KWP-PASA', keywords: [
      'paşa kılıcı', 'paşa kılıcı çiçeği', 'paşa kılıcı bitkisi', 'sansevieria', 'sanseverya',
      'sansevieria trifasciata', 'dracaena trifasciata', 'kılıç çiçeği', 'peygamber kılıcı', 'paşa kılıcı bakımı',
      'paşa kılıcı sulama', 'paşa kılıcı ne kadar sulanır', 'paşa kılıcı ışık', 'paşa kılıcı toprağı', 'paşa kılıcı saksısı',
      'paşa kılıcı çoğaltma', 'paşa kılıcı budama', 'paşa kılıcı yaprak sararması', 'paşa kılıcı çiçek açar mı', 'paşa kılıcı fiyat',
      'paşa kılıcı fiyatları', 'paşa kılıcı satın al', 'sansevieria bakımı',
    ],
  },
  {
    group_id: 'KWP-OFFICE', group_name: 'KWP-OFFICE', keywords: [
      'ofis bitkileri', 'ofis bitkisi', 'ofis çiçeği', 'ofis için bitki', 'ofis için çiçek',
      'ofis bitkileri isimleri', 'bakımı kolay ofis bitkileri', 'dayanıklı ofis bitkileri', 'az ışık isteyen ofis bitkileri', 'güneş istemeyen ofis bitkileri',
      'masa bitkileri', 'masa bitkisi', 'masaüstü bitkileri', 'küçük ofis bitkileri', 'büyük ofis bitkileri',
      'salon ve ofis bitkileri', 'ev ve ofis bitkileri', 'zeze bitkisi', 'zamia', 'zamioculcas',
      'paşa kılıcı', 'dracaena', 'areka palmiyesi',
    ],
  },
] as const;

const BLOG_TRENDS_GROUP_IDS = [
  'GT-FICUS-01', 'GT-FICUS-02', 'GT-PASA-01', 'GT-PASA-02', 'GT-OFFICE-01', 'GT-OFFICE-02',
] as const;

const SERP_QUERIES = [
  ['FICUS', ['ficus çeşitleri', 'ficus türleri', 'ficus bakımı', 'ficus benjamin', 'benjamin çiçeği', 'ficus lyrata', 'kauçuk çiçeği', 'ficus elastica', 'keman yapraklı kauçuk', 'ficus yaprak döküyor', 'ficus yaprakları neden sararır']],
  ['PASA', ['paşa kılıcı', 'paşa kılıcı bakımı', 'sansevieria bakımı', 'paşa kılıcı sulama', 'paşa kılıcı çoğaltma', 'paşa kılıcı çiçek açar mı', 'paşa kılıcı yaprakları sararıyor', 'paşa kılıcı için saksı', 'paşa kılıcı fiyatları']],
  ['OFFICE', ['ofis bitkileri', 'ofis için bitki', 'bakımı kolay ofis bitkileri', 'az ışık isteyen ofis bitkileri', 'dayanıklı ofis bitkileri', 'masaüstü bitkileri', 'ofis bitkileri isimleri']],
] as const;

const serpQueries = SERP_QUERIES.flatMap(([topic, queries]) => queries.map((query, index) => ({
  // These are stable RoofRoom Job keys; historical SERP query IDs were not supplied.
  job_key: `blog-${topic.toLowerCase()}-${String(index + 1).padStart(3, '0')}`,
  query,
})));

export const createBlogAgenticContentPreset = (
  _windowDays: BlogAgenticContentPresetWindow = 30,
): ReusableCollectionConfiguration => ({
  sources: {
    'google-trends': {
      included: true,
      task_id: 'google-trends-interest-over-time',
      date_policy: 'TODAY_MINUS_24_CALENDAR_MONTHS_TO_YESTERDAY',
      dataset_type: 'INTEREST_OVER_TIME',
      query_group_ids: [...BLOG_TRENDS_GROUP_IDS],
      date_ranges: [],
      query_groups: [],
    },
    'google-search-console-query-page': {
      included: true,
      task_id: 'gsc-finalized-current-28-days',
      site_url: 'https://bitkimark.com/',
    },
    'google-ads-search-terms': {
      included: true,
      customer_id: null,
      task_id: 'google-ads-search-terms-30-days',
      date_policy: 'TODAY_MINUS_30_TO_YESTERDAY',
    },
    'google-keyword-planner': {
      included: true,
      task_id: 'keyword-planner-historical-metrics',
      dataset_type: 'KEYWORD_HISTORICAL_METRICS',
      groups: KEYWORD_PLANNER_GROUPS.map((group) => ({ ...group, keywords: [...group.keywords] })),
    },
    serpapi: {
      included: true,
      task_id: 'serpapi-serp-snapshot',
      queries: serpQueries,
    },
    'bitkimark-sitemap': {
      included: true,
      task_id: 'bitkimark-sitemap',
      sitemaps: [{ requested_url: 'https://bitkimark.com/sitemap.xml', parent_sitemap_url: null }],
    },
    'google-analytics-4': {
      included: true,
      task_id: 'google-analytics-4',
      property_id: null,
      date_policy: 'TODAY_MINUS_28_TO_YESTERDAY',
      start_date: null,
      end_date: null,
      datasets: ['GA4_CONTENT_PERFORMANCE'],
    },
  },
});
