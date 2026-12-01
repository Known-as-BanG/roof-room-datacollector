import type {
  CollectionValidationContext,
  SourceCollectionContext,
} from '../../../shared/collection';
import type {
  QueryGroup,
} from '../../../shared/query-config';
import type {
  JobRecord,
  QueryGroupRunConfigurationSnapshot,
  RequestedCollectionConfiguration,
  RunConfigurationSnapshot,
  RunRecord,
} from '../../../shared/run-job';

export class GoogleTrendsSourceContextError
  extends Error
{
  constructor(message: string) {
    super(message);
    this.name = 'GoogleTrendsSourceContextError';
  }
}

export type GoogleTrendsCollectionContext =
  SourceCollectionContext & {
    requested_configuration:
      RequestedCollectionConfiguration;
    query_group: QueryGroup;
  };

export type GoogleTrendsValidationContext =
  CollectionValidationContext & {
    run: RunRecord & {
      requested_configuration:
        RequestedCollectionConfiguration;
      configuration_snapshot:
        QueryGroupRunConfigurationSnapshot;
    };
    query_group: QueryGroup;
  };

const requireQueryGroup = (
  sourceContext: JobRecord['source_context'] | undefined,
  jobKey: string,
  persistedQueryGroupId: string | null,
): QueryGroup => {
  if (sourceContext === undefined) {
    throw new GoogleTrendsSourceContextError(
      'Google Trends source_context must be an object.',
    );
  }

  const rawGroup = sourceContext.query_group;

  if (
    typeof rawGroup !== 'object' ||
    rawGroup === null ||
    Array.isArray(rawGroup)
  ) {
    throw new GoogleTrendsSourceContextError(
      'Google Trends source_context.query_group must be an object.',
    );
  }

  const queryGroupId = rawGroup.query_group_id;
  const queryGroupName = rawGroup.query_group_name;
  const queries = rawGroup.queries;

  if (
    typeof queryGroupId !== 'string' ||
    queryGroupId.length === 0 ||
    typeof queryGroupName !== 'string' ||
    queryGroupName.length === 0 ||
    !Array.isArray(queries) ||
    queries.length === 0 ||
    !queries.every(
      (query) =>
        typeof query === 'string' &&
        query.length > 0,
    )
  ) {
    throw new GoogleTrendsSourceContextError(
      'Google Trends source_context.query_group is invalid.',
    );
  }

  if (
    persistedQueryGroupId === null ||
    queryGroupId !== persistedQueryGroupId ||
    queryGroupId !== jobKey
  ) {
    throw new GoogleTrendsSourceContextError(
      'Google Trends source context must match job_key and query_group_id.',
    );
  }

  return {
    query_group_id: queryGroupId,
    query_group_name: queryGroupName,
    queries: [...(queries as string[])],
  };
};

const requireRunContext = (
  run: RunRecord,
  queryGroup: QueryGroup,
): GoogleTrendsValidationContext['run'] => {
  const snapshot = run.configuration_snapshot;

  if (run.requested_configuration === null) {
    const projected = projectMultiSourceContext(snapshot, queryGroup);
    return {
      ...run,
      requested_configuration: projected.requested,
      configuration_snapshot: projected.snapshot,
    };
  }

  if (snapshot.source_id !== 'google-trends' || !Array.isArray(snapshot.selected_query_groups)) {
    throw new GoogleTrendsSourceContextError(
      'Google Trends requires a valid query-group run snapshot.',
    );
  }

  return {
    ...run,
    requested_configuration:
      run.requested_configuration,
    configuration_snapshot:
      snapshot as QueryGroupRunConfigurationSnapshot,
  };
};

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown> : null;

const projectMultiSourceContext = (
  snapshot: RunConfigurationSnapshot | undefined,
  queryGroup: QueryGroup,
): {
  requested: RequestedCollectionConfiguration;
  snapshot: QueryGroupRunConfigurationSnapshot;
} => {
  const root = asRecord(snapshot);
  const sources = asRecord(root?.sources);
  const source = asRecord(sources?.['google-trends']);
  const start = source?.requested_date_start;
  const end = source?.requested_date_end;
  const validDate = (value: unknown): value is string =>
    typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value)
    && !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`))
    && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;

  if (root?.source_id !== null || source?.included !== true
    || source.task_id !== 'google-trends-interest-over-time'
    || source.dataset_type !== 'INTEREST_OVER_TIME'
    || !validDate(start) || !validDate(end) || start > end
    || !Array.isArray(source.query_groups) || source.query_groups.length === 0) {
    throw new GoogleTrendsSourceContextError('Google Trends multi-source run snapshot is invalid.');
  }

  const selected = source.query_groups.map((rawGroup: unknown) => {
    const id = asRecord(rawGroup)?.query_group_id;
    if (typeof id !== 'string') {
      throw new GoogleTrendsSourceContextError('Google Trends run query group is invalid.');
    }
    return requireQueryGroup({ query_group: rawGroup } as JobRecord['source_context'], id, id);
  });
  if (selected.filter((group) => group.query_group_id === queryGroup.query_group_id).length !== 1
    || !selected.some((group) => group.query_group_id === queryGroup.query_group_id
      && group.query_group_name === queryGroup.query_group_name
      && group.queries.length === queryGroup.queries.length
      && group.queries.every((query, index) => query === queryGroup.queries[index]))) {
    throw new GoogleTrendsSourceContextError('Google Trends Job query group does not match the frozen run snapshot.');
  }

  // The legacy collector's fixed TR/Web Search scope is the source contract; dates and groups remain frozen Run values.
  const requested: RequestedCollectionConfiguration = {
    source_mode: 'GOOGLE_TRENDS_UI',
    country_code: 'TR',
    language_code: null,
    requested_date_start: start,
    requested_date_end: end,
    category_id: null,
    category_name: 'All Categories',
    search_type: 'Web Search',
    selection_type: 'Search Term',
    dataset_type: 'INTEREST_OVER_TIME',
  };
  return {
    requested,
    snapshot: {
      ...requested,
      config_version: 1,
      source_id: 'google-trends',
      selected_query_groups: selected,
    },
  };
};

export const adaptGoogleTrendsCollectionContext = (
  context: SourceCollectionContext,
): GoogleTrendsCollectionContext => {
  if (context.source_id !== 'google-trends') {
    throw new GoogleTrendsSourceContextError(
      'Google Trends collection context is inconsistent.',
    );
  }

  const queryGroup = requireQueryGroup(
    context.source_context,
    context.job_key,
    context.query_group_id,
  );
  const requested = context.requested_configuration
    ?? projectMultiSourceContext(context.configuration_snapshot, queryGroup).requested;

  return {
    ...context,
    requested_configuration: requested,
    query_group: queryGroup,
  };
};

export const adaptGoogleTrendsValidationContext = (
  context: CollectionValidationContext,
): GoogleTrendsValidationContext => {
  const queryGroup = requireQueryGroup(
    context.job.source_context,
    context.job.job_key,
    context.job.query_group_id,
  );
  return {
    ...context,
    run: requireRunContext(context.run, queryGroup),
    query_group: queryGroup,
  };
};

export const requireGoogleTrendsQueryGroup = (
  job: JobRecord,
): QueryGroup =>
  requireQueryGroup(
    job.source_context,
    job.job_key,
    job.query_group_id,
  );
