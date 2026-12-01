import { GOOGLE_ADS_ACTION_CONVERSIONS_DATASET_TYPES, GOOGLE_ADS_SEARCH_REPORTING_RESOURCE_MODE_BY_DATASET,
  type GoogleAdsSearchReportingJobContext, type GoogleAdsActionConversionRow } from '../../../shared/google-ads-search-reporting';
import { flattenGoogleAdsSearchStream } from './search-stream-response';
import { optionalReportingRecord, reportingNumberOrNull, requirePerformanceDate,
  requireReportingRecord, requireReportingText } from './reporting-row-helpers';

const INTERACTION_METRICS = ['conversions', 'conversions_value', 'all_conversions', 'all_conversions_value'] as const;
const metricsFor = (context: GoogleAdsSearchReportingJobContext) => INTERACTION_METRICS.map(
  field => context.dataset_schema_version === 4 && context.date_basis === 'CONVERSION_DATE' ? `${field}_by_conversion_date` : field,
);
export const googleAdsReportingJobKey = (context: GoogleAdsSearchReportingJobContext): string => (
  context.dataset_schema_version === 4 ? `${context.dataset_type}__${context.window_id}__${context.date_basis}` : context.dataset_type
);
export const buildActionConversionsQuery = (context: GoogleAdsSearchReportingJobContext): string => {
  if (context.dataset_schema_version !== 4) throw new Error('Action conversions require schema v4.');
  const fields = ['customer.id', 'customer.currency_code', 'customer.time_zone', 'campaign.id', 'campaign.advertising_channel_type',
    ...(context.resource_mode !== 'campaign' ? ['ad_group.id'] : []),
    ...(context.resource_mode === 'keyword_view' ? ['ad_group_criterion.criterion_id'] : []),
    'segments.date', 'segments.conversion_action', 'segments.conversion_action_name', 'segments.conversion_action_category',
    ...metricsFor(context).map(field => `metrics.${field}`)];
  return `SELECT ${fields.join(', ')} FROM ${context.resource_mode} WHERE campaign.advertising_channel_type = 'SEARCH' AND segments.conversion_action IN (${context.action_resources.map(resource => `'${resource}'`).join(', ')}) AND segments.date BETWEEN '${context.requested_date_start}' AND '${context.requested_date_end}'`;
};
export const ACTION_CONVERSIONS_DESCRIPTORS = GOOGLE_ADS_ACTION_CONVERSIONS_DATASET_TYPES.map(dataset_type => ({
  dataset_type, resource_mode: GOOGLE_ADS_SEARCH_REPORTING_RESOURCE_MODE_BY_DATASET[dataset_type], buildQuery: buildActionConversionsQuery,
}));

export const normalizeActionConversionRows = (body: unknown, context: GoogleAdsSearchReportingJobContext): GoogleAdsActionConversionRow[] => {
  if (context.dataset_schema_version !== 4) throw new Error('Action conversions require schema v4.');
  if (Array.isArray(body) && body.some(envelope => envelope && typeof envelope === 'object' && 'error' in envelope)) throw new Error('Google Ads error is not action conversion data.');
  const keys = new Set<string>();
  return flattenGoogleAdsSearchStream(body).map(row => {
    const customer = requireReportingRecord(row.customer, 'customer');
    const campaign = requireReportingRecord(row.campaign, 'campaign');
    const segments = requireReportingRecord(row.segments, 'segments');
    const metrics = optionalReportingRecord(row.metrics, 'metrics');
    const oppositeMetrics = INTERACTION_METRICS.map(field => {
      const native = field.replace(/_([a-z])/gu, (_, letter: string) => letter.toUpperCase());
      return context.date_basis === 'INTERACTION_DATE' ? `${native}ByConversionDate` : native;
    });
    if (oppositeMetrics.some(field => Object.hasOwn(metrics, field))) {
      throw new Error('Google Ads action conversion metrics do not match the Job date basis.');
    }
    const customer_id = requireReportingText(customer.id, 'customer.id');
    const time_zone = requireReportingText(customer.timeZone, 'customer.timeZone');
    const currency_code = requireReportingText(customer.currencyCode, 'customer.currencyCode');
    const campaign_id = requireReportingText(campaign.id, 'campaign.id');
    const channel = requireReportingText(campaign.advertisingChannelType, 'campaign.advertisingChannelType');
    const performance_date = requirePerformanceDate(segments.date);
    const conversion_action = requireReportingText(segments.conversionAction, 'segments.conversionAction');
    const canonicalZone = (zone: string) => new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone;
    if (customer_id !== context.customer_id || canonicalZone(time_zone) !== canonicalZone(context.time_zone) || channel !== 'SEARCH'
      || !context.action_resources.includes(conversion_action)) throw new Error('Action conversion account, timezone, campaign or action does not match the Job.');
    if (performance_date < context.requested_date_start || performance_date > context.requested_date_end) throw new Error('Action conversion date is outside the Job.');
    const grain = {
      ...(context.resource_mode !== 'campaign' ? { ad_group_id: requireReportingText(requireReportingRecord(row.adGroup, 'adGroup').id, 'adGroup.id') } : {}),
      ...(context.resource_mode === 'keyword_view' ? { criterion_id: requireReportingText(requireReportingRecord(row.adGroupCriterion, 'adGroupCriterion').criterionId, 'adGroupCriterion.criterionId') } : {}),
    };
    const key = JSON.stringify([campaign_id, grain.ad_group_id, grain.criterion_id, performance_date, conversion_action]);
    if (keys.has(key)) throw new Error('Duplicate action conversion grain.');
    keys.add(key);
    return { customer_id, currency_code, time_zone, campaign_id, campaign_advertising_channel_type: channel,
      ...grain, performance_date, conversion_action,
      conversion_action_name: segments.conversionActionName === undefined ? null : requireReportingText(segments.conversionActionName, 'segments.conversionActionName'),
      conversion_action_category: segments.conversionActionCategory === undefined ? null : requireReportingText(segments.conversionActionCategory, 'segments.conversionActionCategory'),
      date_basis: context.date_basis, window_id: context.window_id,
      ...Object.fromEntries(metricsFor(context).map(field => {
        const native = field.replace(/_([a-z])/gu, (_, letter: string) => letter.toUpperCase());
        return [field, reportingNumberOrNull(metrics[native], `metrics.${native}`)];
      })),
    };
  });
};
