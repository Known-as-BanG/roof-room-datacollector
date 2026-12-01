import type {
  GoogleAnalytics4BatchedContentBundle,
  GoogleAnalytics4ContentPerformanceRow,
  GoogleAnalytics4DatasetType,
  GoogleAnalytics4PaidFunnelRow,
  GoogleAnalytics4PaidFunnelCampaignEngagementRow,
  GoogleAnalytics4PaidFunnelV2Row,
  GoogleAnalytics4ProviderMetadata,
  GoogleAnalytics4RawBundle,
} from '../../../shared/google-analytics-4';

import { isGoogleAnalytics4BatchedContentBundle } from '../../../shared/google-analytics-4';
import { CONTENT_DIMENSIONS, CONTENT_METRIC_SCHEMAS, partitionContentMetrics } from './google-analytics-4-content-contract';

export interface GoogleAnalytics4NormalizedResult {
  rows: (
    | GoogleAnalytics4ContentPerformanceRow
    | GoogleAnalytics4PaidFunnelRow
    | GoogleAnalytics4PaidFunnelV2Row
    | GoogleAnalytics4PaidFunnelCampaignEngagementRow
  )[];
  provider_metadata: GoogleAnalytics4ProviderMetadata;
  group_coverage_complete?: boolean;
}

const requireRecord = (
  value: unknown,
  context: string,
): Record<string, unknown> => {
  if (
    typeof value !== 'object'
    || value === null
    || Array.isArray(value)
  ) {
    throw new Error(`${context} must be an object.`);
  }

  return value as Record<string, unknown>;
};

const requireArray = (
  value: unknown,
  context: string,
): unknown[] => {
  if (!Array.isArray(value)) {
    throw new Error(`${context} must be an array.`);
  }

  return value;
};

const parseRawPage = (
  rawBodyText: string,
): Record<string, unknown> => {
  let parsed: unknown;

  try {
    parsed = JSON.parse(rawBodyText);
  } catch {
    throw new Error('GA4 raw page JSON is invalid.');
  }

  return requireRecord(parsed, 'GA4 raw page');
};

const headerNames = (
  value: unknown,
  context: string,
): string[] => requireArray(value, context).map(
  (header, index) => {
    const record = requireRecord(
      header,
      `${context}[${index}]`,
    );

    if (
      typeof record.name !== 'string'
      || record.name.length === 0
    ) {
      throw new Error(`${context}[${index}] must include a name.`);
    }

    return record.name;
  },
);

const valuesByHeader = (
  headerNamesInput: readonly string[],
  values: unknown,
  context: string,
): Map<string, unknown> => {
  const valueArray = requireArray(values, context);
  const mapped = new Map<string, unknown>();

  for (
    let index = 0;
    index < headerNamesInput.length;
    index += 1
  ) {
    const cell = valueArray[index];

    if (cell === undefined) {
      mapped.set(headerNamesInput[index], undefined);
      continue;
    }

    const record = requireRecord(
      cell,
      `${context}[${index}]`,
    );

    mapped.set(headerNamesInput[index], record.value);
  }

  return mapped;
};

const requireDimensionValue = (
  values: ReadonlyMap<string, unknown>,
  name: string,
): string => {
  if (!values.has(name)) {
    throw new Error(`GA4 dimension header ${name} is missing.`);
  }

  const value = values.get(name);

  if (typeof value !== 'string') {
    throw new Error(`GA4 dimension ${name} must be a string.`);
  }

  return value;
};

const parseNumericMetric = (
  values: ReadonlyMap<string, unknown>,
  name: string,
): number | null => {
  if (!values.has(name)) return null;

  const value = values.get(name);

  if (
    value === undefined
    || value === null
    || (typeof value === 'string' && value.trim() === '')
  ) {
    return null;
  }

  if (
    typeof value !== 'string'
    && typeof value !== 'number'
  ) {
    throw new Error(`GA4 metric ${name} must be numeric or missing.`);
  }

  const parsed = typeof value === 'number'
    ? value
    : Number(value);

  if (!Number.isFinite(parsed)) {
    throw new Error(`GA4 metric ${name} must be numeric or missing.`);
  }

  return parsed;
};

const parseGa4Date = (value: string): string => {
  if (!/^\d{8}$/u.test(value)) {
    throw new Error('GA4 date must use YYYYMMDD format.');
  }

  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(4, 6));
  const day = Number(value.slice(6, 8));
  const parsed = new Date(Date.UTC(year, month - 1, day));

  if (
    parsed.getUTCFullYear() !== year
    || parsed.getUTCMonth() !== month - 1
    || parsed.getUTCDate() !== day
  ) {
    throw new Error('GA4 date must be a valid calendar date.');
  }

  return [
    String(year).padStart(4, '0'),
    String(month).padStart(2, '0'),
    String(day).padStart(2, '0'),
  ].join('-');
};

const metadataValue = (
  metadata: Record<string, unknown> | null,
  key: string,
): string | null => {
  if (metadata === null) return null;
  const value = metadata[key];
  return typeof value === 'string' ? value : null;
};

const contentRow = (
  dimensionValues: ReadonlyMap<string, unknown>,
  metricValues: ReadonlyMap<string, unknown>,
  includeExtended: boolean,
): GoogleAnalytics4ContentPerformanceRow => ({
  landing_page: requireDimensionValue(
    dimensionValues,
    'landingPage',
  ),
  active_users: parseNumericMetric(
    metricValues,
    'activeUsers',
  ),
  ...(includeExtended ? {
    total_users: parseNumericMetric(metricValues, 'totalUsers'),
    user_engagement_duration: parseNumericMetric(metricValues, 'userEngagementDuration'),
  } : {}),
  sessions: parseNumericMetric(
    metricValues,
    'sessions',
  ),
  engaged_sessions: parseNumericMetric(
    metricValues,
    'engagedSessions',
  ),
  engagement_rate: parseNumericMetric(
    metricValues,
    'engagementRate',
  ),
  key_events: parseNumericMetric(
    metricValues,
    'keyEvents',
  ),
  item_view_events: parseNumericMetric(
    metricValues,
    'itemViewEvents',
  ),
  add_to_carts: parseNumericMetric(
    metricValues,
    'addToCarts',
  ),
  checkouts: parseNumericMetric(
    metricValues,
    'checkouts',
  ),
  ecommerce_purchases: parseNumericMetric(
    metricValues,
    'ecommercePurchases',
  ),
  transactions: parseNumericMetric(
    metricValues,
    'transactions',
  ),
  purchase_revenue: parseNumericMetric(
    metricValues,
    'purchaseRevenue',
  ),
});

const normalizeBatchedContent = (
  bundle: GoogleAnalytics4BatchedContentBundle,
): GoogleAnalytics4NormalizedResult => {
  const contract = CONTENT_METRIC_SCHEMAS[bundle.bundle_schema_version];
  if (!contract) throw new Error('GA4 Content metric schema is unsupported.');
  const groups = partitionContentMetrics(contract);
  if (JSON.stringify(bundle.request.metric_groups) !== JSON.stringify(groups.map((group) => group.map(({ name }) => name)))) {
    throw new Error('GA4 Content metric groups do not match the ordered metric contract.');
  }
  const keysByGroup = groups.map(() => new Set<string>());
  const observations = new Map<string, { dimensions: Map<string, unknown>; metrics: Map<string, unknown> }>();
  let currencyCode: string | null = null;
  let timeZone: string | null = null;
  for (const page of bundle.pages) {
    const groupIndex = page.metric_group_index;
    if (groupIndex === undefined || !Number.isInteger(groupIndex) || !groups[groupIndex]) {
      throw new Error('GA4 Content page metric group is invalid.');
    }
    const body = parseRawPage(page.raw_body_text);
    const dimensions = headerNames(body.dimensionHeaders, 'GA4 dimensionHeaders');
    const metrics = headerNames(body.metricHeaders, 'GA4 metricHeaders');
    if (JSON.stringify(dimensions) !== JSON.stringify(CONTENT_DIMENSIONS.map(({ name }) => name))
      || JSON.stringify(metrics) !== JSON.stringify(groups[groupIndex].map(({ name }) => name))
      || groups[groupIndex].some((metric, index) => requireRecord((body.metricHeaders as unknown[])[index], 'GA4 metric header').type !== metric.type)) {
      throw new Error('GA4 Content group headers do not match the exact dataset contract.');
    }
    const metadata = body.metadata === undefined ? null : requireRecord(body.metadata, 'GA4 metadata');
    const pageCurrency = metadataValue(metadata, 'currencyCode');
    const pageTimeZone = metadataValue(metadata, 'timeZone');
    if ((currencyCode !== null && pageCurrency !== null && currencyCode !== pageCurrency)
      || (timeZone !== null && pageTimeZone !== null && timeZone !== pageTimeZone)) {
      throw new Error('GA4 Content provider metadata conflicts across metric groups or pages.');
    }
    currencyCode ??= pageCurrency;
    timeZone ??= pageTimeZone;
    const rows = body.rows === undefined && body.rowCount === 0 ? [] : requireArray(body.rows, 'GA4 rows');
    for (const input of rows) {
      const row = requireRecord(input, 'GA4 row');
      if (requireArray(row.dimensionValues, 'GA4 dimensionValues').length !== dimensions.length
        || requireArray(row.metricValues, 'GA4 metricValues').length !== metrics.length) {
        throw new Error('GA4 Content row width does not match group headers.');
      }
      const dimensionValues = valuesByHeader(dimensions, row.dimensionValues, 'GA4 dimensionValues');
      const key = JSON.stringify(dimensions.map((name) => requireDimensionValue(dimensionValues, name)));
      if (keysByGroup[groupIndex].has(key)) throw new Error('GA4 Content group contains a duplicate dimension key.');
      keysByGroup[groupIndex].add(key);
      let observation = observations.get(key);
      if (!observation) {
        observation = { dimensions: dimensionValues, metrics: new Map() };
        observations.set(key, observation);
      }
      for (const [name, value] of valuesByHeader(metrics, row.metricValues, 'GA4 metricValues')) {
        observation.metrics.set(name, value);
      }
    }
  }
  return {
    rows: [...observations.values()].map(({ dimensions, metrics }) => contentRow(dimensions, metrics, true)),
    provider_metadata: { currency_code: currencyCode, time_zone: timeZone },
    group_coverage_complete: keysByGroup.every((keys) => keys.size === observations.size),
  };
};

const paidFunnelV2Row = (
  dimensionValues: ReadonlyMap<string, unknown>,
  metricValues: ReadonlyMap<string, unknown>,
): GoogleAnalytics4PaidFunnelV2Row => ({
  performance_date: parseGa4Date(requireDimensionValue(dimensionValues, 'date')),
  session_source: requireDimensionValue(dimensionValues, 'sessionSource'),
  session_medium: requireDimensionValue(dimensionValues, 'sessionMedium'),
  session_campaign_id: requireDimensionValue(dimensionValues, 'sessionCampaignId'),
  landing_page: requireDimensionValue(dimensionValues, 'landingPage'),
  device_category: requireDimensionValue(dimensionValues, 'deviceCategory'),
  session_google_ads_customer_id: requireDimensionValue(dimensionValues, 'sessionGoogleAdsCustomerId'),
  session_google_ads_campaign_id: requireDimensionValue(dimensionValues, 'sessionGoogleAdsCampaignId'),
  session_google_ads_campaign_type: requireDimensionValue(dimensionValues, 'sessionGoogleAdsCampaignType'),
  sessions: parseNumericMetric(metricValues, 'sessions'),
  engaged_sessions: parseNumericMetric(metricValues, 'engagedSessions'),
  item_view_events: parseNumericMetric(metricValues, 'itemViewEvents'),
  add_to_carts: parseNumericMetric(metricValues, 'addToCarts'),
  checkouts: parseNumericMetric(metricValues, 'checkouts'),
  ecommerce_purchases: parseNumericMetric(metricValues, 'ecommercePurchases'),
  transactions: parseNumericMetric(metricValues, 'transactions'),
  total_purchasers: parseNumericMetric(metricValues, 'totalPurchasers'),
  purchase_revenue: parseNumericMetric(metricValues, 'purchaseRevenue'),
});

const paidFunnelCampaignEngagementRow = (
  dimensionValues: ReadonlyMap<string, unknown>,
  metricValues: ReadonlyMap<string, unknown>,
): GoogleAnalytics4PaidFunnelCampaignEngagementRow => ({
  performance_date: parseGa4Date(requireDimensionValue(dimensionValues, 'date')),
  session_source: requireDimensionValue(dimensionValues, 'sessionSource'),
  session_medium: requireDimensionValue(dimensionValues, 'sessionMedium'),
  session_campaign_id: requireDimensionValue(dimensionValues, 'sessionCampaignId'),
  session_campaign_name: requireDimensionValue(dimensionValues, 'sessionCampaignName'),
  session_google_ads_customer_id: requireDimensionValue(dimensionValues, 'sessionGoogleAdsCustomerId'),
  session_google_ads_campaign_id: requireDimensionValue(dimensionValues, 'sessionGoogleAdsCampaignId'),
  session_google_ads_campaign_type: requireDimensionValue(dimensionValues, 'sessionGoogleAdsCampaignType'),
  sessions: parseNumericMetric(metricValues, 'sessions'),
  engaged_sessions: parseNumericMetric(metricValues, 'engagedSessions'),
  total_users: parseNumericMetric(metricValues, 'totalUsers'),
  engagement_rate: parseNumericMetric(metricValues, 'engagementRate'),
});

const paidFunnelRow = (
  dimensionValues: ReadonlyMap<string, unknown>,
  metricValues: ReadonlyMap<string, unknown>,
): GoogleAnalytics4PaidFunnelRow => ({
              performance_date: parseGa4Date(
                requireDimensionValue(
                  dimensionValues,
                  'date',
                ),
              ),
              session_source: requireDimensionValue(
                dimensionValues,
                'sessionSource',
              ),
              session_medium: requireDimensionValue(
                dimensionValues,
                'sessionMedium',
              ),
              session_campaign_id: requireDimensionValue(
                dimensionValues,
                'sessionCampaignId',
              ),
              session_campaign_name: requireDimensionValue(
                dimensionValues,
                'sessionCampaignName',
              ),
              landing_page: requireDimensionValue(
                dimensionValues,
                'landingPage',
              ),
              device_category: requireDimensionValue(
                dimensionValues,
                'deviceCategory',
              ),
              sessions: parseNumericMetric(
                metricValues,
                'sessions',
              ),
              engaged_sessions: parseNumericMetric(
                metricValues,
                'engagedSessions',
              ),
              item_view_events: parseNumericMetric(
                metricValues,
                'itemViewEvents',
              ),
              add_to_carts: parseNumericMetric(
                metricValues,
                'addToCarts',
              ),
              checkouts: parseNumericMetric(
                metricValues,
                'checkouts',
              ),
              ecommerce_purchases: parseNumericMetric(
                metricValues,
                'ecommercePurchases',
              ),
              transactions: parseNumericMetric(
                metricValues,
                'transactions',
              ),
              total_purchasers: parseNumericMetric(
                metricValues,
                'totalPurchasers',
              ),
              purchase_revenue: parseNumericMetric(
                metricValues,
                'purchaseRevenue',
              ),
});

export const normalizeGoogleAnalytics4Rows = (
  datasetType: GoogleAnalytics4DatasetType,
  bundle: GoogleAnalytics4RawBundle,
): GoogleAnalytics4NormalizedResult => {
  if (isGoogleAnalytics4BatchedContentBundle(bundle)) {
    if (datasetType !== 'GA4_CONTENT_PERFORMANCE') throw new Error('GA4 batched evidence must be Content Performance.');
    return normalizeBatchedContent(bundle);
  }
  const normalizedRows: GoogleAnalytics4NormalizedResult['rows'] = [];

  let currencyCode: string | null = null;
  let timeZone: string | null = null;

  for (const page of bundle.pages) {
    const body = parseRawPage(page.raw_body_text);

    const dimensions = headerNames(
      body.dimensionHeaders,
      'GA4 dimensionHeaders',
    );

    const metrics = headerNames(
      body.metricHeaders,
      'GA4 metricHeaders',
    );

    const rows = requireArray(
      body.rows,
      'GA4 rows',
    );

    const metadata = body.metadata === undefined
      ? null
      : requireRecord(body.metadata, 'GA4 metadata');

    if (currencyCode === null) {
      currencyCode = metadataValue(metadata, 'currencyCode');
    }

    if (timeZone === null) {
      timeZone = metadataValue(metadata, 'timeZone');
    }

    for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
      const row = requireRecord(
        rows[rowIndex],
        `GA4 rows[${rowIndex}]`,
      );

      const dimensionValues = valuesByHeader(
        dimensions,
        row.dimensionValues,
        `GA4 rows[${rowIndex}].dimensionValues`,
      );

      const metricValues = valuesByHeader(
        metrics,
        row.metricValues,
        `GA4 rows[${rowIndex}].metricValues`,
      );

      switch (datasetType) {
        case 'GA4_CONTENT_PERFORMANCE':
          normalizedRows.push(contentRow(dimensionValues, metricValues, bundle.bundle_schema_version === 2));
          break;

        case 'GA4_PAID_FUNNEL':
          normalizedRows.push(paidFunnelRow(dimensionValues, metricValues));
          break;
        case 'GA4_PAID_FUNNEL_V2':
          normalizedRows.push(paidFunnelV2Row(dimensionValues, metricValues));
          break;

        case 'GA4_PAID_FUNNEL_V2_CAMPAIGN_ENGAGEMENT':
          normalizedRows.push(paidFunnelCampaignEngagementRow(dimensionValues, metricValues));
          break;
      }
    }
  }

  return {
    rows: normalizedRows,
    provider_metadata: {
      currency_code: currencyCode,
      time_zone: timeZone,
    },
  };
};
