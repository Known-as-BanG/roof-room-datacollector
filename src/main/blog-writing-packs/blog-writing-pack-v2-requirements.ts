import { BLOG_WRITING_PACK_V2_MANDATORY_DATASETS, type BlogWritingPackV2Requirements } from '../../shared/blog-writing-pack-v2-readiness';

const isRecord = (value: unknown): value is Record<string, unknown> => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
);
const exactKeys = (value: Record<string, unknown>, keys: string[]): boolean => (
  Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key))
);
const requirementIds = (value: unknown): value is string[] => (
  Array.isArray(value) && value.every((item) => typeof item === 'string' && item.trim().length > 0)
  && new Set(value).size === value.length
);
const dateValue = (value: unknown): number => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return NaN;
  const parsed = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value ? parsed : NaN;
};
export const snapshotBlogWritingPackV2Requirements = (input: unknown): BlogWritingPackV2Requirements => {
  const value: unknown = JSON.parse(JSON.stringify(input));
  if (
    !isRecord(value) || !exactKeys(value, ['requirements_version', 'recipe_version', 'datasets', 'gsc_requested_dates', ...['ads_requested_dates', 'keyword_planner_scope', 'ga4_requested_dates', 'keyword_planner_keywords', 'serp_queries'].filter((key) => Object.hasOwn(value, key))])
    || value.requirements_version !== 1 || value.recipe_version !== 2 || !isRecord(value.datasets)
  ) throw new Error('Blog v2 requirements profile is invalid.');
  for (const [dataset, requirements] of Object.entries(value.datasets)) {
    if (
      !(BLOG_WRITING_PACK_V2_MANDATORY_DATASETS as readonly string[]).includes(dataset)
      || !isRecord(requirements) || !exactKeys(requirements, ['open_decisions', 'required_source_changes'])
      || !requirementIds(requirements.open_decisions) || !requirementIds(requirements.required_source_changes)
    ) throw new Error('Blog v2 dataset requirements are unsupported or invalid.');
  }
  for (const key of ['keyword_planner_keywords', 'serp_queries']) {
    const terms = value[key];
    if (terms !== undefined && terms !== null && (!requirementIds(terms) || terms.length === 0)) {
      throw new Error('Blog v2 requirements required set must contain unique nonblank terms or be null.');
    }
  }
  const dates = value.gsc_requested_dates;
  if (dates !== null && (
    !isRecord(dates) || !exactKeys(dates, ['start_date', 'end_date'])
    || !Number.isFinite(dateValue(dates.start_date)) || !Number.isFinite(dateValue(dates.end_date))
    || dateValue(dates.end_date) - dateValue(dates.start_date) !== 27 * 86_400_000
  )) throw new Error('Blog v2 GSC requirements must specify exactly 28 inclusive calendar dates.');
  const adsDates = value.ads_requested_dates;
  if (adsDates !== null && adsDates !== undefined && (
    !isRecord(adsDates) || !exactKeys(adsDates, ['start_date', 'end_date'])
    || !Number.isFinite(dateValue(adsDates.start_date)) || !Number.isFinite(dateValue(adsDates.end_date))
    || dateValue(adsDates.end_date) < dateValue(adsDates.start_date)
  )) throw new Error('Blog v2 Ads requirements must specify valid ordered calendar endpoints.');
  const scope = value.keyword_planner_scope;
  if (scope !== null && scope !== undefined && (
    !isRecord(scope) || !exactKeys(scope, ['requested_date_start', 'requested_date_end', 'country_code', 'language_code', 'keyword_plan_network'])
    || !Number.isFinite(dateValue(scope.requested_date_start)) || !Number.isFinite(dateValue(scope.requested_date_end))
    || dateValue(scope.requested_date_end) < dateValue(scope.requested_date_start)
    || !['country_code', 'language_code', 'keyword_plan_network'].every((key) => typeof scope[key] === 'string' && (scope[key] as string).trim().length > 0)
  )) throw new Error('Blog v2 Keyword Planner requirements scope is invalid.');
  const ga4Dates = value.ga4_requested_dates;
  if (ga4Dates !== null && ga4Dates !== undefined && (
    !isRecord(ga4Dates) || !exactKeys(ga4Dates, ['start_date', 'end_date'])
    || !Number.isFinite(dateValue(ga4Dates.start_date)) || !Number.isFinite(dateValue(ga4Dates.end_date))
    || dateValue(ga4Dates.end_date) < dateValue(ga4Dates.start_date)
  )) throw new Error('Blog v2 GA4 requirements must specify valid ordered calendar endpoints.');
  return value as unknown as BlogWritingPackV2Requirements;
};
