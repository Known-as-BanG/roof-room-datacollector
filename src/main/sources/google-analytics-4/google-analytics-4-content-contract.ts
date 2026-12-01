// One source-owned ordered contract for requests and validation.
export const CONTENT_DIMENSIONS = [{ name: 'landingPage' }] as const;
const LEGACY_CONTENT_METRICS = [
  { name: 'activeUsers', type: 'TYPE_INTEGER' },
  { name: 'sessions', type: 'TYPE_INTEGER' },
  { name: 'engagedSessions', type: 'TYPE_INTEGER' },
  { name: 'engagementRate', type: 'TYPE_FLOAT' },
  { name: 'keyEvents', type: 'TYPE_FLOAT' },
  { name: 'itemViewEvents', type: 'TYPE_INTEGER' },
  { name: 'addToCarts', type: 'TYPE_INTEGER' },
  { name: 'checkouts', type: 'TYPE_INTEGER' },
  { name: 'ecommercePurchases', type: 'TYPE_INTEGER' },
  { name: 'transactions', type: 'TYPE_INTEGER' },
  { name: 'purchaseRevenue', type: 'TYPE_CURRENCY' },
 ] as const;

const COMPLETE_CONTENT_METRICS = [
  ...LEGACY_CONTENT_METRICS,
  { name: 'totalUsers', type: 'TYPE_INTEGER' },
  { name: 'userEngagementDuration', type: 'TYPE_SECONDS' },
] as const;

// Schema entries are immutable history. Add a new entry for a future metric contract;
// request partitioning and historical validation need no batching-specific changes.
export const CONTENT_METRIC_SCHEMAS: Readonly<Record<number, readonly { name: string; type: string }[]>> = {
  1: LEGACY_CONTENT_METRICS,
  2: COMPLETE_CONTENT_METRICS,
  3: COMPLETE_CONTENT_METRICS,
};
export const CONTENT_BUNDLE_SCHEMA_VERSION = Math.max(...Object.keys(CONTENT_METRIC_SCHEMAS).map(Number));
export const CONTENT_METRICS = CONTENT_METRIC_SCHEMAS[CONTENT_BUNDLE_SCHEMA_VERSION];

const CONTENT_MAX_METRICS_PER_REQUEST = 10;

export const partitionContentMetrics = <T extends { name: string }>(
  metrics: readonly T[],
): T[][] => {
  if (
    !Array.isArray(metrics) || metrics.length === 0
    || Array.from(metrics).some((metric) => !metric || typeof metric.name !== 'string'
      || metric.name.length === 0 || /\s/u.test(metric.name))
    || new Set(metrics.map((metric) => metric.name)).size !== metrics.length
  ) throw new Error('GA4 Content metric configuration must contain unique non-empty metric names.');

  const groups: T[][] = [];
  for (let index = 0; index < metrics.length; index += CONTENT_MAX_METRICS_PER_REQUEST) {
    groups.push(metrics.slice(index, index + CONTENT_MAX_METRICS_PER_REQUEST));
  }
  return groups;
};
