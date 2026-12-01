import { GSC_FINALITY_DISCOVERY_TASK, GSC_FINALIZED_REPORTS_TASK } from './shared/google-api';
import { BlogWritingPackV2View } from './BlogWritingPackV2View';
import { IkasProductsSnapshotPanel } from './IkasProductsSnapshotPanel';
import { PresetDatasetPicker } from './PresetDatasetPicker';
import { BulkTermsInput } from './BulkTermsInput';
import { COLLECTION_STARTERS } from './collection-starters';
import {
  applyCollectionDateRange,
  applyCollectionKeywords,
  lastCompleteDays,
  toKeywordPlannerGroups,
  toSerpApiQueries,
} from './shared/collection-inputs';
import { ikasImportAgeDays, ikasSnapshotLabel, type IkasSnapshotStatus, type IkasProductsSnapshot } from './shared/ikas-products-snapshot';
import type { QueryGroup } from './shared/query-config';
import {
  GOOGLE_ADS_CONFIGURATION_DATASET_TYPES,
  type GoogleAdsConfigurationDatasetType,
} from './shared/google-ads-configuration';
import { getJobBlockerReason, summarizeRunMonitoring } from './shared/run-monitoring';
import {
  createPresetTaskConfiguration,
  getPresetExecutionBlockers,
  getPresetTaskBlocker,
  isValidPresetDateRange,
  type PresetTaskContext,
} from './shared/preset-task-configuration';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import {
  DESKTOP_TASK_CATALOG,
  findDesktopTask,
  GOOGLE_ADS_SIX_REPORTS_WINDOWS,
  isGoogleAdsSixReportsTask,
  type CollectionDesktopTaskDefinition,
  type DesktopTaskDefinition,
  type DesktopTaskGroup,
} from './desktop-task-catalog';
import type {
  DesktopReview,
  DesktopCredentialManagedSourceId,
  DesktopReadinessRemediation,
  DesktopReadinessStatus,
  DesktopRunDraft,
  DesktopRunState,
  DesktopWorkspaceConnectionView,
  DesktopWorkspaceView,
} from './shared/desktop-multisource';
import type { FreshnessStatus } from './shared/freshness';
import type {
  ReusableCollectionConfiguration,
  SavedCollectionPresetRecord,
} from './shared/collection-configuration';
import {
  BITKIMARK_VERIFIED_SITEMAP_URLS,
} from './shared/bitkimark-sitemap';
import type {
  GoogleProviderConfigurationComponent,
  GoogleProviderConfigurationStatus,
} from './shared/google-provider-configuration';
import type {
  DesktopTaskPackageReview,
  DesktopTaskPackageStartIntent,
  DesktopTaskPackageSummary,
} from './shared/desktop-task-package';

const NAV_ITEMS = [
  'PRESETS',
  'RUNS',
  'WORKSPACE',
  'TASKS',
] as const;

// Collections is the landing workflow; the internal view keys stay stable for existing routing.
const NAV_LABELS: Record<(typeof NAV_ITEMS)[number], string> = {
  PRESETS: 'COLLECTIONS',
  RUNS: 'HISTORY',
  WORKSPACE: 'SOURCES',
  TASKS: 'ADVANCED',
};

// Blog v2 is an Advanced screen: reachable from ADVANCED, not a top-level destination.
type View =
  | (typeof NAV_ITEMS)[number]
  | 'BLOG V2';

type UiReadiness =
  | DesktopReadinessStatus
  | 'NOT_YET_AVAILABLE';

type WorkspaceConnectionDraft = {
  site_url: string;
  customer_id: string;
  login_customer_id: string;
  property_id: string;
};

type WorkspaceConnectionAction =
  | 'MANAGE'
  | 'DISCONNECT'
  | 'CONNECT_GOOGLE'
  | 'RECONNECT_GOOGLE'
  | 'PROVISION_SERPAPI';

const EMPTY_WORKSPACE_CONNECTION_DRAFT: WorkspaceConnectionDraft = {
  site_url: '',
  customer_id: '',
  login_customer_id: '',
  property_id: '',
};

const CONNECTION_ERROR_COPY: Record<string, string> = {
  INVALID_CONNECTION_INTENT: 'Connection details are invalid.',
  CONNECTION_NOT_FOUND: 'The Workspace connection no longer exists.',
  CONNECTION_ALREADY_EXISTS: 'This Workspace connection already exists.',
  CONNECTION_CONFIGURATION_UNAVAILABLE: 'Main-process Google configuration is unavailable.',
  OAUTH_MANUAL_ACTION_REQUIRED: 'Google authorization needs your attention.',
  OAUTH_ACQUISITION_FAILED: 'Google authorization could not be completed.',
  OAUTH_TOKEN_EXCHANGE_REJECTED: 'Google rejected the OAuth token exchange. Verify the OAuth application configuration and authorize again.',
  OAUTH_TOKEN_EXCHANGE_UNAVAILABLE: 'Google token exchange was unavailable. Check network access and try again.',
  OAUTH_REFRESH_TOKEN_UNAVAILABLE: 'Google did not return an offline refresh token. Authorize again and grant the requested access.',
  OAUTH_CLIENT_REJECTED: 'Google rejected the OAuth Client ID or Client Secret. Replace the OAuth application configuration with a matching client pair.',
  OAUTH_AUTHORIZATION_GRANT_REJECTED: 'Google rejected the authorization grant. Start Connect again and complete the newest browser authorization tab.',
  SECRET_INGRESS_CANCELLED: 'SerpApi API-key entry was cancelled.',
  SECRET_INGRESS_FAILED: 'SerpApi API-key entry could not be completed.',
  SECRET_INPUT_INVALID: 'The SerpApi API key is invalid.',
  CREDENTIAL_PERSISTENCE_FAILED: 'The protected credential could not be saved.',
  CONNECTION_PERSISTENCE_FAILED: 'The Workspace connection could not be saved.',
  CONNECTION_REBIND_FAILED: 'The Workspace connection could not be replaced safely.',
  DISCONNECT_CREDENTIAL_DELETE_FAILED: 'Disconnect could not remove the protected credential safely.',
  DISCONNECT_COMPENSATION_FAILED: 'Disconnect could not restore the previous connection safely.',
};

const GROUPS:
  readonly DesktopTaskGroup[] = [
    'GOOGLE',
    'COMMERCE_SITE',
    'SEARCH_INTELLIGENCE',
  ];

const GROUP_LABELS:
  Record<DesktopTaskGroup, string> = {
    GOOGLE:
      'GOOGLE',
    COMMERCE_SITE:
      'COMMERCE / SITE',
    SEARCH_INTELLIGENCE:
      'SEARCH INTELLIGENCE',
  };

function TaskCard({
  task,
  readiness,
  freshness,
  onOpen,
}: {
  task:
    DesktopTaskDefinition;
  readiness:
    UiReadiness;
  freshness:
    FreshnessStatus;
  onOpen:
    () => void;
}) {
  return (
    <button
      type="button"
      className="rr-task-card"
      data-testid="task-card"
      onClick={onOpen}
    >
      <span
        className="rr-task-card-head"
      >
        <span
          className="rr-kicker"
        >
          DATASET TASK
        </span>

        <span
          className={
            `rr-status rr-status-${readiness.toLowerCase()}`
          }
        >
          {readiness.replaceAll(
            '_',
            ' ',
          )}
        </span>

        <span
          className={
            `rr-status rr-status-${freshness.toLowerCase()}`
          }
        >
          {freshness.replaceAll('_', ' ')}
        </span>
      </span>

      <strong>
        {task.task_name}
      </strong>

      <span>
        {task.description}
      </span>

      <small>
        {task.default_summary}
      </small>
    </button>
  );
}

import type {
  JobRecord,
  JsonObject,
  RunRecord,
} from './shared/run-job';

const isValidAbsoluteDateRange = (
  start: string,
  end: string,
): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(start)) return false;
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(end)) return false;

  return start <= end;
};

const getReviewedDateSummaries = (
  review: DesktopReview,
): {
  referenceDate: string;
  start: string;
  end: string;
  groupId?: string;
}[] => {
  const reviewed =
    review.reviewed_draft;

  if (reviewed === null) {
    return [];
  }

  const sources =
    reviewed
      .resolved_configuration
      .sources;

  if (
    typeof sources !== 'object'
    || sources === null
    || Array.isArray(sources)
  ) {
    return [];
  }

  const source =
    (sources as JsonObject)[
      reviewed.source_id
    ];

  if (
    typeof source !== 'object'
    || source === null
    || Array.isArray(source)
  ) {
    return [];
  }

  if (reviewed.source_id === 'google-keyword-planner') {
    const groups = (source as JsonObject).groups;
    if (!Array.isArray(groups)) return [];
    return groups.flatMap((group) => {
      if (typeof group !== 'object' || group === null || Array.isArray(group)) return [];
      const { group_id, requested_date_start, requested_date_end } = group as JsonObject;
      if (typeof group_id !== 'string' || typeof requested_date_start !== 'string'
        || typeof requested_date_end !== 'string') return [];
      return [{ referenceDate: reviewed.reference_date, groupId: group_id,
        start: requested_date_start, end: requested_date_end }];
    });
  }

  const directStart =
    (source as JsonObject)
      .requested_date_start;

  const directEnd =
    (source as JsonObject)
      .requested_date_end;

  if (
    typeof directStart === 'string'
    && typeof directEnd === 'string'
  ) {
    return [{
      referenceDate:
        reviewed.reference_date,
      start:
        directStart,
      end:
        directEnd,
    }];
  }

  const ranges =
    (source as JsonObject)
      .date_ranges;

  if (
    !Array.isArray(ranges)
    || ranges.length === 0
  ) {
    return [];
  }

  const first =
    ranges[0];

  if (
    typeof first !== 'object'
    || first === null
    || Array.isArray(first)
  ) {
    return [];
  }

  const range =
    first as JsonObject;

  const start =
    range.requested_date_start;

  const end =
    range.requested_date_end;

  if (
    typeof start !== 'string'
    || typeof end !== 'string'
  ) {
    return [];
  }

  return [{
    referenceDate:
      reviewed.reference_date,
    start,
    end,
  }];
};

const getPresetReviewedScopes = (
  review: DesktopReview,
): Array<{
  sourceId: string;
  sourceName: string;
  taskName: string | null;
  details: string[];
}> => {
  const reviewed = review.reviewed_draft;
  if (reviewed === null) return [];

  const resolvedSources = reviewed.resolved_configuration.sources;
  if (
    typeof resolvedSources !== 'object'
    || resolvedSources === null
    || Array.isArray(resolvedSources)
  ) {
    return [];
  }

  const sourceNames = new Map(
    review.source_cards.map((card) => [card.source_id, card.source_name]),
  );
  const displayFields: Array<[string, string]> = [
    ['site_url', 'Site'],
    ['property_id', 'Property'],
    ['customer_id', 'Customer'],
    ['country_code', 'Country'],
    ['country_filter', 'Country filter'],
    ['language_code', 'Language'],
    ['device', 'Device'],
    ['search_type', 'Search type'],
    ['category_name', 'Category'],
    ['selection_type', 'Selection type'],
    ['campaign_type', 'Campaign type'],
    ['source_mode', 'Source mode'],
    ['date_policy', 'Date policy'],
    ['datasets', 'Datasets'],
    ['dimensions', 'Dimensions'],
    ['metrics', 'Metrics'],
    ['start_date', 'Start date'],
    ['end_date', 'End date'],
  ];

  return review.included_sources.map((sourceId) => {
    const source = resolvedSources[sourceId];
    if (typeof source !== 'object' || source === null || Array.isArray(source)) {
      return {
        sourceId,
        sourceName: sourceNames.get(sourceId) ?? sourceId,
        taskName: null,
        details: [],
      };
    }

    const taskId = typeof source.task_id === 'string' ? source.task_id : null;
    const taskName = taskId === null
      ? null
      : findDesktopTask(taskId)?.task_name ?? taskId;
    const details: string[] = [];

    if (sourceId === 'google-ads-search-terms') {
      details.push('Dataset: SEARCH_TERMS');
      if (typeof source.time_zone === 'string') details.push(`Account timezone: ${source.time_zone}`);
      if (Array.isArray(source.tasks) && Array.isArray(source.jobs)) {
        for (const job of source.jobs) {
          if (typeof job === 'object' && job !== null && !Array.isArray(job)
            && typeof job.window_task_id === 'string' && typeof job.requested_date_start === 'string'
            && typeof job.requested_date_end === 'string') {
            const windowName = findDesktopTask(job.window_task_id)?.task_name ?? job.window_task_id;
            details.push(`${windowName}: ${job.requested_date_start} → ${job.requested_date_end}`);
          }
        }
      }
    }

    for (const [field, label] of displayFields) {
      const value = source[field];
      if (typeof value === 'string' && value.length > 0) {
        details.push(`${label}: ${value}`);
      } else if (
        Array.isArray(value)
        && value.every((item) => typeof item === 'string')
        && value.length > 0
      ) {
        details.push(`${label}: ${(value as string[]).join(', ')}`);
      }
    }

    const ranges = source.date_ranges;
    if (Array.isArray(ranges)) {
      for (const [index, rawRange] of ranges.entries()) {
        if (typeof rawRange !== 'object' || rawRange === null || Array.isArray(rawRange)) continue;
        const start = rawRange.requested_date_start;
        const end = rawRange.requested_date_end;
        if (typeof start !== 'string' || typeof end !== 'string') continue;
        const jobKey = typeof rawRange.job_key === 'string' ? ` · ${rawRange.job_key}` : '';
        details.push(`Date window${ranges.length > 1 ? ` ${index + 1}` : ''}${jobKey}: ${start} → ${end}`);
      }
    } else if (
      typeof source.requested_date_start === 'string'
      && typeof source.requested_date_end === 'string'
    ) {
      details.push(`Date window: ${source.requested_date_start} → ${source.requested_date_end}`);
    }

    for (const [field, label] of [
      ['groups', 'Group'],
      ['queries', 'Query'],
      ['sitemaps', 'Sitemap'],
      ['selected_query_groups', 'Query group'],
    ] as const) {
      if (sourceId === 'google-trends' && field === 'selected_query_groups') continue;
      const entries = source[field];
      if (!Array.isArray(entries)) continue;

      for (const entry of entries) {
        if (typeof entry === 'string' && entry.length > 0) {
          details.push(`${label}: ${entry}`);
          continue;
        }
        if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue;
        const value = entry as JsonObject;
        const identity = typeof value.group_name === 'string'
          ? value.group_name
          : typeof value.group_id === 'string'
            ? value.group_id
          : typeof value.query_group_name === 'string'
            ? value.query_group_name
            : typeof value.query_group_id === 'string'
              ? value.query_group_id
              : typeof value.name === 'string'
                ? value.name
              : typeof value.job_key === 'string'
                ? value.job_key
                : typeof value.requested_url === 'string'
                  ? value.requested_url
                  : null;
        const query = typeof value.query === 'string'
          ? value.query
          : typeof value.query_text === 'string'
            ? value.query_text
            : null;
        const keywords = Array.isArray(value.keywords)
          && value.keywords.every((item) => typeof item === 'string')
          ? (value.keywords as string[]).join(', ')
          : null;
        const text = [identity, query, keywords].filter((item) => item !== null).join(': ');
        if (text.length > 0) details.push(`${label}: ${text}`);
      }
    }

    if (sourceId === 'google-trends') {
      const rootConfiguration = reviewed.resolved_configuration;
      const queryGroups = [
        source.query_groups,
        source.selected_query_groups,
        rootConfiguration.query_groups,
        rootConfiguration.selected_query_groups,
      ].find((value) => Array.isArray(value) && value.length > 0);

      if (Array.isArray(queryGroups)) {
        for (const group of queryGroups) {
          if (typeof group !== 'object' || group === null || Array.isArray(group)) continue;
          const groupName = typeof group.query_group_name === 'string'
            ? group.query_group_name
            : typeof group.group_name === 'string'
              ? group.group_name
              : typeof group.query_group_id === 'string'
                ? group.query_group_id
                : typeof group.group_id === 'string'
                  ? group.group_id
                  : null;
          const queries = Array.isArray(group.queries)
            && group.queries.every((query) => typeof query === 'string')
            ? group.queries.join(', ')
            : typeof group.query_text === 'string'
              ? group.query_text
              : null;
          const detailsText = [
            groupName,
            queries === null ? null : `Queries: ${queries}`,
          ].filter((value) => value !== null).join(' · ');
          if (detailsText.length > 0) details.push(`Query group: ${detailsText}`);
        }
      }
    }

    return {
      sourceId,
      sourceName: sourceNames.get(sourceId) ?? sourceId,
      taskName,
      details,
    };
  });
};


const getReviewedGoogleTrendsSummary = (
  review: DesktopReview,
): {
  groupIds: string[];
  groups: { id: string; queries: string[] }[];
} | null => {
  const reviewed =
    review.reviewed_draft;

  if (
    reviewed === null
    || reviewed.source_id !== 'google-trends'
  ) {
    return null;
  }

  const configuration =
    reviewed.resolved_configuration;

  const groups =
    configuration.selected_query_groups;

  if (
    !Array.isArray(groups)
    || groups.length === 0
  ) {
    return null;
  }

  const groupIds:
    string[] = [];
  const queryGroups: { id: string; queries: string[] }[] = [];

  for (const rawGroup of groups) {
    if (
      typeof rawGroup !== 'object'
      || rawGroup === null
      || Array.isArray(rawGroup)
    ) {
      return null;
    }

    const groupId =
      (rawGroup as JsonObject)
        .query_group_id;

    if (
      typeof groupId !== 'string'
      || groupId.length === 0
    ) {
      return null;
    }

    const queries = (rawGroup as JsonObject).queries;
    if (!Array.isArray(queries) || queries.length === 0
      || !queries.every((query) => typeof query === 'string' && query.length > 0)) return null;
    queryGroups.push({ id: groupId, queries: queries as string[] });
    groupIds.push(
      groupId,
    );
  }

  if (
    configuration.country_code !== 'TR'
    || configuration.category_name
      !== 'All Categories'
    || configuration.search_type
      !== 'WEB_SEARCH'
    || configuration.selection_type
      !== 'SEARCH_TERM'
  ) {
    return null;
  }

  return {
    groupIds,
    groups: queryGroups,
  };
};

interface KeywordPlannerInputGroup
  extends JsonObject {
  group_id: string;
  group_name: string;
  keywords: string[];
}

interface KeywordPlannerGroupDraft {
  row_id: number;
  group_id: string;
  group_name: string;
  keywords: string;
}

const parseKeywordPlannerGroups = (
  drafts: readonly KeywordPlannerGroupDraft[],
): KeywordPlannerInputGroup[] | null => {
  if (drafts.length === 0) {
    return null;
  }

  const groups:
    KeywordPlannerInputGroup[] = [];

  for (const draft of drafts) {
    const groupId = draft.group_id.trim();
    const groupName = draft.group_name.trim();
    const keywordText = draft.keywords.trim();

    const keywords = (keywordText.includes('\n') || keywordText.includes('\r')
      ? keywordText.split(/\r?\n/u)
      : keywordText.split(',')).map((keyword) => keyword.trim());

    if (
      !/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/iu.test(groupId)
      || groupName.length === 0
      || keywords.length === 0
      || keywords.some(
        (keyword) => keyword.length === 0,
      )
    ) {
      return null;
    }

    groups.push({
      group_id:
        groupId,
      group_name:
        groupName,
      keywords,
    });
  }

  if (
    new Set(
      groups.map((group) => group.group_id),
    ).size !== groups.length
  ) {
    return null;
  }

  return groups;
};

const getReviewedKeywordPlannerScope = (
  review: DesktopReview,
): {
  customerId: string;
  datasetType: string;
  groups: (KeywordPlannerInputGroup & {
    country_code: string;
    language_code: string;
    keyword_plan_network: string;
    requested_date_start: string;
    requested_date_end: string;
  })[];
} | null => {
  const reviewed =
    review.reviewed_draft;

  if (
    reviewed === null
    || reviewed.source_id
      !== 'google-keyword-planner'
  ) {
    return null;
  }

  const sources =
    reviewed.resolved_configuration.sources;

  if (
    typeof sources !== 'object'
    || sources === null
    || Array.isArray(sources)
  ) {
    return null;
  }

  const source =
    (sources as JsonObject)[
      'google-keyword-planner'
    ];

  if (
    typeof source !== 'object'
    || source === null
    || Array.isArray(source)
  ) {
    return null;
  }

  const { customer_id, dataset_type, groups } = source as JsonObject;
  if (typeof customer_id !== 'string' || !/^\d+$/u.test(customer_id)
    || dataset_type !== 'KEYWORD_HISTORICAL_METRICS' || !Array.isArray(groups)) return null;

  return {
    customerId: customer_id,
    datasetType: dataset_type,
    groups: groups.map(
    (group) => {
      if (
        typeof group !== 'object'
        || group === null
        || Array.isArray(group)
      ) {
        throw new Error(
          'Reviewed Keyword Planner group is invalid.',
        );
      }

      const value =
        group as JsonObject;

      if (
        value.customer_id !== customer_id
        || typeof value.country_code !== 'string'
        || typeof value.language_code !== 'string'
        || typeof value.keyword_plan_network !== 'string'
        || typeof value.group_id !== 'string'
        || typeof value.group_name !== 'string'
        || typeof value.requested_date_start !== 'string'
        || typeof value.requested_date_end !== 'string'
        || !Array.isArray(value.keywords)
        || value.keywords.some(
          (keyword) => typeof keyword !== 'string',
        )
      ) {
        throw new Error(
          'Reviewed Keyword Planner group fields are invalid.',
        );
      }

      return {
        group_id:
          value.group_id,
        group_name:
          value.group_name,
        keywords:
          value.keywords as string[],
        country_code: value.country_code,
        language_code: value.language_code,
        keyword_plan_network: value.keyword_plan_network,
        requested_date_start: value.requested_date_start,
        requested_date_end: value.requested_date_end,
      };
    },
    ),
  };
};

interface BitkimarkSitemapInput extends JsonObject {
  requested_url: string;
  expected_host: string;
  parent_sitemap_url: string | null;
}

const parseBitkimarkSitemapUrls = (
  value: string,
): BitkimarkSitemapInput[] | null => {
  const urls = value
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const rootUrl = BITKIMARK_VERIFIED_SITEMAP_URLS[0];
  const allowed = new Set<string>(BITKIMARK_VERIFIED_SITEMAP_URLS);
  if (urls.length === 0 || urls.length > BITKIMARK_VERIFIED_SITEMAP_URLS.length
    || urls[0] !== rootUrl || new Set(urls).size !== urls.length
    || urls.some((url) => !allowed.has(url))) {
    return null;
  }
  return urls.map((url) => ({
    requested_url: url,
    expected_host: 'bitkimark.com',
    parent_sitemap_url: url === rootUrl ? null : rootUrl,
  }));
};

const getReviewedBitkimarkSitemaps = (
  review: DesktopReview,
): BitkimarkSitemapInput[] | null => {
  const reviewed = review.reviewed_draft;
  if (reviewed === null || reviewed.source_id !== 'bitkimark-sitemap') return null;
  const sources = reviewed.resolved_configuration.sources;
  if (typeof sources !== 'object' || sources === null || Array.isArray(sources)) return null;
  const source = (sources as JsonObject)['bitkimark-sitemap'];
  if (typeof source !== 'object' || source === null || Array.isArray(source)) return null;
  const sitemaps = (source as JsonObject).sitemaps;
  if (!Array.isArray(sitemaps)) return null;
  return sitemaps.map((sitemap) => {
    if (typeof sitemap !== 'object' || sitemap === null || Array.isArray(sitemap)) {
      throw new Error('Reviewed Bitkimark sitemap context is invalid.');
    }
    const value = sitemap as JsonObject;
    const parentSitemapUrl = value.parent_sitemap_url;
    if (typeof value.requested_url !== 'string' || value.expected_host !== 'bitkimark.com'
      || (parentSitemapUrl !== null && typeof parentSitemapUrl !== 'string')) {
      throw new Error('Reviewed Bitkimark sitemap fields are invalid.');
    }
    return {
      requested_url: value.requested_url,
      expected_host: value.expected_host,
      parent_sitemap_url: parentSitemapUrl as string | null,
    };
  });
};

interface SerpApiInputQuery extends JsonObject {
  job_key: string;
  query: string;
}

interface SerpApiQueryDraft {
  row_id: number;
  job_key: string;
  query: string;
}

const parseSerpApiQueries = (
  drafts: readonly SerpApiQueryDraft[],
): SerpApiInputQuery[] | null => {
  if (drafts.length === 0) return null;
  const queries: SerpApiInputQuery[] = [];
  for (const draft of drafts) {
    const jobKey = draft.job_key.trim();
    const query = draft.query.trim();
    if (
      !/^[A-Za-z0-9]+(?:[._-][A-Za-z0-9]+)*$/u.test(jobKey)
      || query.length === 0
      || query.length > 512
    ) {
      return null;
    }
    queries.push({ job_key: jobKey, query });
  }
  if (new Set(queries.map((query) => query.job_key)).size !== queries.length) return null;
  return queries;
};

const getReviewedSerpApiQueries = (
  review: DesktopReview,
): SerpApiInputQuery[] | null => {
  const reviewed = review.reviewed_draft;
  if (reviewed === null || reviewed.source_id !== 'serpapi') return null;
  const sources = reviewed.resolved_configuration.sources;
  if (typeof sources !== 'object' || sources === null || Array.isArray(sources)) return null;
  const source = (sources as JsonObject).serpapi;
  if (typeof source !== 'object' || source === null || Array.isArray(source)) return null;
  const rawQueries = (source as JsonObject).queries;
  if (!Array.isArray(rawQueries) || rawQueries.length === 0) return null;
  return rawQueries.map((rawQuery) => {
    if (typeof rawQuery !== 'object' || rawQuery === null || Array.isArray(rawQuery)) {
      throw new Error('Reviewed SerpApi query context is invalid.');
    }
    const value = rawQuery as JsonObject;
    if (
      typeof value.job_key !== 'string'
      || typeof value.query !== 'string'
      || value.task_id !== 'serpapi-serp-snapshot'
      || value.source_id !== 'serpapi'
      || value.source_mode !== 'THIRD_PARTY_API'
      || value.dataset_type !== 'GOOGLE_SERP'
      || value.country_code !== 'TR'
      || value.language_code !== 'tr'
      || value.device !== 'desktop'
      || value.engine !== 'google'
      || value.organic_limit !== 10
      || value.snapshot_date !== reviewed.reference_date
    ) {
      throw new Error('Reviewed SerpApi query fields are invalid.');
    }
    return { job_key: value.job_key, query: value.query };
  });
};

const formatFileSize = (
  bytes: number,
): string => {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const formatStatus = (
  value: string,
): string => value.replaceAll('_', ' ');

const formatTimestamp = (
  value: string | null,
): string => value === null
  ? 'Not yet'
  : new Intl.DateTimeFormat('en', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(value));

const getRunTaskIds = (
  run: RunRecord,
): string[] => {
  const snapshot = run.configuration_snapshot as JsonObject;
  const sources = snapshot.sources;

  if (
    typeof sources !== 'object'
    || sources === null
    || Array.isArray(sources)
  ) {
    return [];
  }

  return Object.values(sources).flatMap((source) => {
    if (
      typeof source !== 'object'
      || source === null
      || Array.isArray(source)
    ) {
      return [];
    }

    const taskId = (source as JsonObject).task_id;
    return typeof taskId === 'string' ? [taskId] : [];
  });
};

const getUniqueTaskForSource = (
  sourceId: string,
) => {
  const matchingTasks = DESKTOP_TASK_CATALOG.filter((task) => (
    task.task_kind === 'COLLECTION'
    && task.source_id === sourceId
  ));

  return matchingTasks.length === 1
    ? matchingTasks[0]
    : undefined;
};

const getRunDisplayName = (
  run: RunRecord,
): string => {
  const taskNames = [...new Set(getRunTaskIds(run).map((taskId) => (
    findDesktopTask(taskId)?.task_name
    ?? taskId
  )))];

  if (taskNames.length > 0) {
    return taskNames.join(' · ');
  }

  return [...new Set(run.selected_sources.map((sourceId) => (
    getUniqueTaskForSource(sourceId)?.task_name ?? sourceId
  )))].join(' · ');
};

const runIncludesTask = (
  run: RunRecord,
  task: CollectionDesktopTaskDefinition,
): boolean => {
  const taskIds = getRunTaskIds(run);
  return taskIds.length > 0
    ? taskIds.some(taskId => findDesktopTask(taskId)?.task_id === task.task_id)
    : run.selected_sources.includes(task.source_id)
      && getUniqueTaskForSource(task.source_id)?.task_id === task.task_id;
};

const getJobDisplayName = (
  job: JobRecord,
): string => {
  const taskId = job.source_context.task_id;
  if (typeof taskId === 'string') {
    return findDesktopTask(taskId)?.task_name
      ?? taskId;
  }

  return getUniqueTaskForSource(job.source_id)?.task_name ?? job.source_id;
};

const getReusableSources = (
  configuration: ReusableCollectionConfiguration,
): JsonObject => {
  const sources = configuration.sources;
  return typeof sources === 'object'
    && sources !== null
    && !Array.isArray(sources)
    ? sources as JsonObject
    : {};
};

const getKeywordPlannerPresetGroups = (
  preset: SavedCollectionPresetRecord,
): KeywordPlannerGroupDraft[] | null => {
  const source = getReusableSources(preset.reusable_configuration)['google-keyword-planner'];
  if (typeof source !== 'object' || source === null || Array.isArray(source)
    || source.included !== true || source.task_id !== 'keyword-planner-historical-metrics'
    || !Array.isArray(source.groups) || source.groups.length === 0) return null;

  const groups = source.groups.flatMap((group, index) => {
    if (typeof group !== 'object' || group === null || Array.isArray(group)) return [];
    const value = group as JsonObject;
    if (typeof value.group_id !== 'string' || typeof value.group_name !== 'string'
      || !Array.isArray(value.keywords) || value.keywords.some((keyword) => typeof keyword !== 'string')) return [];
    const keywords = value.keywords as string[];
    return [{
      row_id: index + 1,
      group_id: value.group_id,
      group_name: value.group_name,
      keywords: keywords.some((keyword) => keyword.includes(',')) ? keywords.join('\n') : keywords.join(', '),
    }];
  });
  return groups.length === source.groups.length && parseKeywordPlannerGroups(groups) !== null
    ? groups
    : null;
};

const isIkasReuseOnlyReview = (review: DesktopReview): boolean => review.job_count === 0
  && review.included_sources.length === 1 && review.included_sources[0] === 'ikas-products'
  && review.source_cards.some(card => card.source_id === 'ikas-products' && card.readiness_status === 'READY' && card.active_import !== undefined);

const ReviewedAcceptedImports = ({ review }: { review: DesktopReview }) => {
  const imports = review.source_cards.filter(card => card.included
    && card.readiness_status === 'READY' && card.active_import !== undefined);
  if (imports.length === 0) return null;
  return <div data-testid="review-reused-imports">
    <p>{review.job_count} executable Jobs · {imports.length} reused accepted import{imports.length === 1 ? '' : 's'}</p>
    {imports.map(card => {
      const snapshot = card.active_import!;
      return <p key={card.source_id}>
        {snapshot.filename} · Original Run: <code>{snapshot.run_id}</code>
        {' · Artifact: '}<code>{snapshot.artifact_id}</code>
      </p>;
    })}
    <p>No new Job or Attempt is created for reused imports. General Run exports exclude reused imports.
      {' '}Blog v1 includes only evidence from its selected Run. In BLOG V2, explicitly select the original import evidence;
      {' '}publication still requires all field requirements and evidence checks.</p>
  </div>;
};

// The collection that started a Run, as recorded at reservation; null for Runs started without a saved collection.
const collectionIdOfRun = (run: { configuration_snapshot: unknown }): string | null => {
  const origin = (run.configuration_snapshot as JsonObject | null | undefined)?.collection_origin;
  return typeof origin === 'object' && origin !== null && !Array.isArray(origin) && typeof (origin as JsonObject).preset_id === 'string'
    ? (origin as JsonObject).preset_id as string
    : null;
};

// A dataset is selected in a preset when its saved configuration is included and names this catalog task.
const isPresetTaskChecked = (sources: Record<string, unknown>, task: CollectionDesktopTaskDefinition): boolean => {
  const configuration = sources[task.source_id];
  if (typeof configuration !== 'object' || configuration === null || Array.isArray(configuration)) return false;
  const configuredTaskId = (configuration as JsonObject).task_id;
  return (configuration as JsonObject).included === true && typeof configuredTaskId === 'string'
    && findDesktopTask(configuredTaskId)?.task_id === task.task_id;
};

export function DesktopMultiSourceView() {
  const [ikasState, setIkasState] = useState<{ workspace_id: string; active: IkasSnapshotStatus } | null>(null);
  const [blogV2Dirty, setBlogV2Dirty] = useState(false);
  const [presetFocusedTaskId, setPresetFocusedTaskId] = useState<string | null>(null);
  const [presetCreating, setPresetCreating] = useState(false);
  const [presetSearch, setPresetSearch] = useState('');
  const [sourcesDrawerOpen, setSourcesDrawerOpen] = useState(false);
  const [presetTab, setPresetTab] = useState<'CONFIGURE' | 'RESULTS'>('CONFIGURE');
  // Collection-level inputs: typed once, applied explicitly to every dataset that accepts them.
  const [collectionStart, setCollectionStart] = useState('');
  const [collectionEnd, setCollectionEnd] = useState('');
  const [collectionTerms, setCollectionTerms] = useState<string[]>([]);
  const [collectionInputsNote, setCollectionInputsNote] = useState<{ preset_id: string; text: string } | null>(null);
  const [presetCatalogOpen, setPresetCatalogOpen] = useState(false);
  const [
    view,
    setView,
  ] =
    useState<View>(
      'PRESETS',
    );

  const [
    selectedTask,
    setSelectedTask,
  ] =
    useState<
      DesktopTaskDefinition
      | null
    >(null);

  const [
    workspaceView,
    setWorkspaceView,
  ] =
    useState<
      DesktopWorkspaceView
      | null
    >(null);

  const [
    workspaceId,
    setWorkspaceId,
  ] =
    useState('');

  const [
    workspaceConnections,
    setWorkspaceConnections,
  ] =
    useState<
      DesktopWorkspaceConnectionView[]
    >([]);

  const [
    workspaceConnectionDrafts,
    setWorkspaceConnectionDrafts,
  ] = useState<Partial<Record<
    DesktopCredentialManagedSourceId,
    WorkspaceConnectionDraft
  >>>({});

  const [
    pendingWorkspaceConnectionSource,
    setPendingWorkspaceConnectionSource,
  ] = useState<DesktopCredentialManagedSourceId | null>(null);

  const [
    googleProviderConfiguration,
    setGoogleProviderConfiguration,
  ] = useState<GoogleProviderConfigurationStatus | null>(null);

  const [
    pendingGoogleProviderComponent,
    setPendingGoogleProviderComponent,
  ] = useState<GoogleProviderConfigurationComponent | null>(null);

  const [
    presets,
    setPresets,
  ] =
    useState<
      SavedCollectionPresetRecord[]
    >([]);

  const [
    presetId,
    setPresetId,
  ] =
    useState('');

  const [
    draft,
    setDraft,
  ] =
    useState<
      DesktopRunDraft
      | null
    >(null);

  const [
    version,
    setVersion,
  ] =
    useState('');

  const [
    systemReady,
    setSystemReady,
  ] =
    useState<boolean | null>(
      null,
    );

  const [selectedOrdersFile, setSelectedOrdersFile] = useState<{ file_path: string; file_name: string; file_size_bytes: number } | null>(null);
  const [selectedOrdersImport, setSelectedOrdersImport] = useState('');
  const [acceptedOrdersImports, setAcceptedOrdersImports] = useState<Array<{ artifact_id: string; imported_at: string }>>([]);

  useEffect(() => {
    setSelectedOrdersFile(null);
    setSelectedOrdersImport('');
    setAcceptedOrdersImports([]);
  }, [workspaceId]);

  const [
    selectedIkasFile,
    setSelectedIkasFile,
  ] =
    useState<{
      file_path: string;
      file_name: string;
      file_size_bytes: number;
      file_type: 'XLSX' | 'CSV';
    } | null>(
      null,
    );

  const [
    presetSelectedIkasFile,
    setPresetSelectedIkasFile,
  ] =
    useState<{
      file_path: string;
      file_name: string;
      file_size_bytes: number;
      file_type: 'XLSX' | 'CSV';
    } | null>(
      null,
    );

  const [
    selectedKeywordPlannerCsvFile,
    setSelectedKeywordPlannerCsvFile,
  ] =
    useState<{
      file_path: string;
      file_name: string;
      file_size_bytes: number;
      file_type: 'XLSX' | 'CSV';
    } | null>(
      null,
    );

  const [
    ga4StartDate,
    setGa4StartDate,
  ] = useState('');

  const [
    ga4EndDate,
    setGa4EndDate,
  ] = useState('');

  const [trendsQueryGroups, setTrendsQueryGroups] = useState<QueryGroup[]>([]);
  const [trendsSelectedIds, setTrendsSelectedIds] = useState<string[]>([]);
  const [trendsDateMode, setTrendsDateMode] = useState<'ROLLING' | 'EXPLICIT'>('ROLLING');
  const [trendsStart, setTrendsStart] = useState('');
  const [trendsEnd, setTrendsEnd] = useState('');

  const [adsDateMode, setAdsDateMode] = useState<'ROLLING' | 'EXPLICIT'>('ROLLING');
  const [adsStart, setAdsStart] = useState('');
  const [adsEnd, setAdsEnd] = useState('');
  const [configurationDatasets, setConfigurationDatasets] = useState<GoogleAdsConfigurationDatasetType[]>([]);

  const [actionCustomerId, setActionCustomerId] = useState('');
  const [actionArtifactId, setActionArtifactId] = useState('');
  const [actionResourcesInput, setActionResourcesInput] = useState('');
  const [actionGrains, setActionGrains] = useState<string[]>([]);
  const [actionWindows, setActionWindows] = useState<string[]>([]);
  const [actionDateBases, setActionDateBases] = useState<string[]>([]);
  const [actionDateMode, setActionDateMode] = useState<'ROLLING' | 'EXPLICIT'>('ROLLING');
  const [actionPeriodStart, setActionPeriodStart] = useState('');
  const [actionPeriodEnd, setActionPeriodEnd] = useState('');
  const [searchTermsPeriodStart, setSearchTermsPeriodStart] = useState('');
  const [searchTermsPeriodEnd, setSearchTermsPeriodEnd] = useState('');

  const [conversionDateStart, setConversionDateStart] = useState('');
  const [conversionDateEnd, setConversionDateEnd] = useState('');

  const [
    keywordPlannerGroupDrafts,
    setKeywordPlannerGroupDrafts,
  ] = useState<KeywordPlannerGroupDraft[]>([
    {
      row_id: 1,
      group_id: '',
      group_name: '',
      keywords: '',
    },
  ]);
  const [keywordPlannerPresetId, setKeywordPlannerPresetId] = useState('');
  const [keywordPlannerGroupsDirty, setKeywordPlannerGroupsDirty] = useState(false);
  const [keywordPlannerImported, setKeywordPlannerImported] = useState<{
    file_name: string;
    keyword_count: number;
  } | null>(null);

  const [
    bitkimarkSitemapUrlsInput,
    setBitkimarkSitemapUrlsInput,
  ] = useState(
    BITKIMARK_VERIFIED_SITEMAP_URLS.join('\n'),
  );

  const [
    serpApiQueryDrafts,
    setSerpApiQueryDrafts,
  ] = useState<SerpApiQueryDraft[]>([
    {
      row_id: 1,
      job_key: '',
      query: '',
    },
  ]);

  const [
    quickRunReview,
    setQuickRunReview,
  ] =
    useState<{
      draft: DesktopRunDraft;
      review: DesktopReview;
    } | null>(
      null,
    );

  const [adsCustomerId, setAdsCustomerId] = useState('');
  const [gscSiteUrl, setGscSiteUrl] = useState('');

  const [
    taskPackageReview,
    setTaskPackageReview,
  ] = useState<DesktopTaskPackageReview | null>(null);

  const [
    publishedTaskPackage,
    setPublishedTaskPackage,
  ] = useState<DesktopTaskPackageSummary | null>(null);

  const [
    taskPackageCollectionIntent,
    setTaskPackageCollectionIntent,
  ] = useState<DesktopTaskPackageStartIntent | null>(null);

  const [
    taskPackageCollectionRunId,
    setTaskPackageCollectionRunId,
  ] = useState<string | null>(null);

  const [
    activeRunState,
    setActiveRunState,
  ] =
    useState<DesktopRunState | null>(null);

  // Live progress comes only from persisted Run state: refresh while the Run is not terminal.
  useEffect(() => {
    if (activeRunState === null || ['COMPLETED', 'COMPLETED_WITH_WARNINGS', 'FAILED', 'CANCELLED'].includes(activeRunState.run.run_status)) return;
    const runId = activeRunState.run.run_id;
    const timer = window.setTimeout(() => {
      window.roofroom.getDesktopRunState(runId)
        .then((next) => setActiveRunState((current) => (current?.run.run_id === runId ? next : current)))
        .catch(() => {});
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [activeRunState]);

  const [
    runHistory,
    setRunHistory,
  ] =
    useState<
      Awaited<
        ReturnType<
          typeof window.roofroom.listDesktopRuns
        >
      >
    >(
      [],
    );

  useEffect(() => {
    let mounted = true;
    setAcceptedOrdersImports([]);
    const ordersRuns = runHistory.filter((run) => run.workspace_id === workspaceId && run.selected_sources.includes('current-orders-csv'));
    void Promise.all(ordersRuns.map((run) => window.roofroom.getDesktopRunState(run.run_id)))
      .then((states) => {
        if (!mounted) return;
        setAcceptedOrdersImports(states.flatMap((state) => state.jobs
          .filter((job) => job.source_id === 'current-orders-csv' && job.execution_status === 'COMPLETED' && job.validation_status === 'VALID' && job.accepted_artifact_id !== null)
          .map((job) => ({ artifact_id: job.accepted_artifact_id as string, imported_at: state.run.created_at }))));
      })
      .catch((error) => { if (mounted) setMessage(error instanceof Error ? error.message : 'Orders import history could not be loaded.'); });
    return () => { mounted = false; };
  }, [runHistory, workspaceId]);


  const [
    ,
    setRunHistoryLoadState,
  ] = useState<{
    workspace_id: string;
    status: 'LOADING' | 'LOADED' | 'FAILED';
    error: string | null;
  } | null>(null);

  const [
    taskRecentRunStates,
    setTaskRecentRunStates,
  ] = useState<Record<string, DesktopRunState>>({});

  const [
    exportResult,
    setExportResult,
  ] =
    useState<
      Awaited<
        ReturnType<
          typeof window.roofroom.exportDesktopRun
        >
      > & { run_id: string } | null
    >(
      null,
    );

  const [
    blogWritingPackResponse,
    setBlogWritingPackResponse,
  ] = useState<Awaited<ReturnType<typeof window.roofroom.buildBlogWritingPack>> | null>(null);

  useEffect(() => {
    setBlogWritingPackResponse(null);
  }, [activeRunState?.run.run_id]);

  const [
    newPresetName,
    setNewPresetName,
  ] =
    useState('');

  const [
    newPresetTaskIds,
    setNewPresetTaskIds,
  ] = useState<string[]>([]);

  const [
    presetEditorName,
    setPresetEditorName,
  ] = useState('');

  const [
    presetEditorConfiguration,
    setPresetEditorConfiguration,
  ] = useState<ReusableCollectionConfiguration>({ sources: {} });

  const [
    presetEditorDirty,
    setPresetEditorDirty,
  ] = useState(false);

  const [
    presetReview,
    setPresetReview,
  ] = useState<{
    draft: DesktopRunDraft;
    review: DesktopReview;
  } | null>(null);

  const [
    busy,
    setBusy,
  ] =
    useState(false);

  const [
    message,
    setMessage,
  ] =
    useState<
      string
      | null
    >(null);

  const runHistoryRequestId = useRef(0);
  const runDetailRequestId = useRef(0);
  const homePresetReviewRequestId = useRef(0);
  const workspaceIdRef = useRef(workspaceId);
  workspaceIdRef.current = workspaceId;

  const loadRunHistory = async (
    targetWorkspaceId: string,
    isCurrent: () => boolean = () => true,
  ) => {
    const requestId = ++runHistoryRequestId.current;
    const canApplyResponse = () => (
      requestId === runHistoryRequestId.current
      && isCurrent()
    );

    setRunHistory([]);
    setRunHistoryLoadState({
      workspace_id: targetWorkspaceId,
      status: 'LOADING',
      error: null,
    });

    try {
      const nextRuns = await window.roofroom.listDesktopRuns(targetWorkspaceId);
      if (canApplyResponse()) {
        setRunHistory(nextRuns);
        setRunHistoryLoadState({
          workspace_id: targetWorkspaceId,
          status: 'LOADED',
          error: null,
        });
      }
    } catch (error) {
      if (canApplyResponse()) {
        const detail = error instanceof Error
          ? error.message
          : 'Run History could not be loaded.';
        setRunHistoryLoadState({
          workspace_id: targetWorkspaceId,
          status: 'FAILED',
          error: detail,
        });
        setMessage(
          detail,
        );
      }
    }
  };

  useEffect(() => {
    if (
      view !== 'RUNS'
      && view !== 'TASKS'
      && view !== 'PRESETS'
      || workspaceId.length === 0
    ) {
      return;
    }

    let mounted =
      true;

    void loadRunHistory(workspaceId, () => mounted);

    return () => {
      mounted =
        false;
    };
  }, [
    view,
    workspaceId,
    activeRunState?.run.run_status,
  ]);


  useEffect(() => {
    if (
      selectedTask === null
      || selectedTask.task_kind !== 'COLLECTION'
      || runHistory.length === 0
    ) {
      setTaskRecentRunStates({});
      return;
    }

    let mounted = true;
    const matchingRuns = runHistory
      .filter((run) => runIncludesTask(run, selectedTask))
      .slice(0, 5);

    void Promise.all(
      matchingRuns.map(async (run) => {
        try {
          return await window.roofroom.getDesktopRunState(run.run_id);
        } catch {
          return null;
        }
      }),
    ).then((states) => {
      if (!mounted) return;
      setTaskRecentRunStates(Object.fromEntries(
        states
          .filter((state): state is DesktopRunState => state !== null)
          .map((state) => [state.run.run_id, state]),
      ));
    });

    return () => {
      mounted = false;
    };
  }, [
    runHistory,
    selectedTask,
  ]);

  useEffect(() => {
    if (activeRunState === null) {
      return;
    }

    const runStatus =
      activeRunState.run.run_status;

    const heartbeatMs =
      runStatus === 'PENDING'
      || runStatus === 'RUNNING'
        ? 2000
        : runStatus === 'MANUAL_ACTION_REQUIRED'
          ? 5000
          : null;

    if (heartbeatMs === null) {
      return;
    }

    const runId =
      activeRunState.run.run_id;

    const timeoutId =
      window.setTimeout(
        () => {
          void window.roofroom
            .getDesktopRunState(
              runId,
            )
            .then(
              (nextState) => {
                setActiveRunState(
                  nextState,
                );
              },
            )
            .catch(
              (error) => {
                setMessage(
                  error instanceof Error
                    ? error.message
                    : 'Run state yenilenemedi.',
                );
              },
            );
        },
        heartbeatMs,
      );

    return () => {
      window.clearTimeout(
        timeoutId,
      );
    };
  }, [
    activeRunState,
  ]);

  useEffect(() => {
    let mounted =
      true;

    Promise.all([
      window.roofroom
        .getDesktopWorkspaces(),
      window.roofroom
        .getApplicationInfo(),
      window.roofroom
        .getBootstrapStatus(),
    ])
      .then(
        ([
          next,
          info,
          bootstrap,
        ]) => {
          if (!mounted) {
            return;
          }

          if (bootstrap.query_config.status === 'READY') {
            const groups = bootstrap.query_config.config.groups;
            setTrendsQueryGroups(groups.map((group) => ({ ...group, queries: [...group.queries] })));
            setTrendsSelectedIds(groups.map((group) => group.query_group_id));
          }

          setWorkspaceView(
            next,
          );

          setWorkspaceId(
            next
              .selected_workspace_id
            ?? next
              .workspaces[0]
              ?.workspace_id
            ?? '',
          );

          setVersion(
            info.version,
          );


          setSystemReady(
            bootstrap.query_config.status === 'READY'
            && bootstrap.source_registry.status === 'READY'
            && bootstrap.database.status === 'READY',
          );
        },
      )
      .catch(
        (error) => {
          if (!mounted) {
            return;
          }

          setSystemReady(
            false,
          );

          setMessage(
            error
              instanceof Error
              ? error.message
              : 'Workspace bilgisi okunamadı.',
          );
        },
      );

    return () => {
      mounted =
        false;
    };
  }, []);

  useEffect(() => {
    let mounted =
      true;

    if (!workspaceId) {
      setWorkspaceConnections([]);
      setWorkspaceConnectionDrafts({});

      return () => {
        mounted =
          false;
      };
    }

    setWorkspaceConnectionDrafts({});
    setAdsCustomerId('');
    setConfigurationDatasets([]);
    setActionCustomerId(''); setActionArtifactId(''); setActionResourcesInput('');
    setActionGrains([]); setActionWindows([]); setActionDateBases([]);
    setAdsDateMode('ROLLING');
    setAdsStart('');
    setAdsEnd('');
    setGscSiteUrl('');

    window.roofroom
      .getDesktopWorkspaceConnections(
        workspaceId,
      )
      .then(
        (next) => {
          if (mounted) {
            setWorkspaceConnections(
              next,
            );
          }
        },
      )
      .catch(
        (error) => {
          if (!mounted) {
            return;
          }

          setWorkspaceConnections(
            [],
          );

          setMessage(
            error instanceof Error
              ? error.message
              : 'Workspace bağlantı durumu okunamadı.',
          );
        },
      );

    return () => {
      mounted =
        false;
    };
  }, [
    workspaceId,
  ]);

  useEffect(() => {
    setKeywordPlannerGroupDrafts([{ row_id: 1, group_id: '', group_name: '', keywords: '' }]);
    setKeywordPlannerPresetId('');
    setKeywordPlannerGroupsDirty(false);
    setKeywordPlannerImported(null);
    setQuickRunReview(null);
  }, [workspaceId]);

  useEffect(() => {
    let mounted = true;
    window.roofroom.getGoogleProviderConfigurationStatus()
      .then((status) => {
        if (mounted) setGoogleProviderConfiguration(status);
      })
      .catch(() => {
        if (mounted) {
          setGoogleProviderConfiguration(null);
          setMessage('Google provider configuration status could not be read.');
        }
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    homePresetReviewRequestId.current += 1;

    const selectedPreset = presets.find((preset) => (
      preset.preset_id === presetId
      && preset.workspace_id === workspaceId
    ));

    if (selectedPreset === undefined) {
      setPresetEditorName('');
      setPresetEditorConfiguration({ sources: {} });
      setPresetEditorDirty(false);
      setPresetSelectedIkasFile(null);
    setSelectedOrdersFile(null);
      setPresetReview(null);
      return;
    }

    setPresetEditorName(selectedPreset.preset_name);
    setPresetEditorConfiguration(
      structuredClone(selectedPreset.reusable_configuration),
    );
    setPresetEditorDirty(false);
    setPresetSelectedIkasFile(null);
    setSelectedOrdersFile(null);
    setPresetReview(null);
  }, [
    presetId,
    presets,
    workspaceId,
  ]);

  useEffect(() => {
    let mounted =
      true;

    if (!workspaceId) {
      setPresets([]);
      setPresetId('');
      setDraft(null);

      return () => {
        mounted =
          false;
      };
    }

    window.roofroom
      .getDesktopPresets(
        workspaceId,
      )
      .then(
        (next) => {
          if (!mounted) {
            return;
          }

          setPresets(
            next,
          );

          setPresetId(
            (current) =>
              next.some(
                (preset) =>
                  preset
                    .preset_id
                  === current,
              )
                ? current
                : next[0]
                  ?.preset_id
                  ?? '',
          );
        },
      )
      .catch(
        (error) => {
          if (!mounted) {
            return;
          }

          setMessage(
            error
              instanceof Error
              ? error.message
              : 'Preset listesi okunamadı.',
          );
        },
      );

    window.roofroom
      .createDesktopDraft({
        workspace_id:
          workspaceId,
        origin: {
          kind:
            'BLANK',
        },
      })
      .then(
        (next) => {
          if (mounted) {
            setDraft(
              next,
            );
          }
        },
      )
      .catch(
        () => {
          if (mounted) {
            setDraft(
              null,
            );
          }
        },
      );

    return () => {
      mounted =
        false;
    };
  }, [
    workspaceId,
  ]);

  useEffect(() => {
    if (selectedTask?.task_kind !== 'COLLECTION'
      || selectedTask.source_id !== 'google-keyword-planner'
      || keywordPlannerGroupsDirty
      || keywordPlannerGroupDrafts.some((row) => (
        row.group_id.length > 0 || row.group_name.length > 0 || row.keywords.length > 0
      ))) return;
    const saved = presets
      .filter((preset) => preset.workspace_id === workspaceId && getKeywordPlannerPresetGroups(preset) !== null)
      .sort((left, right) => right.updated_at.localeCompare(left.updated_at))[0];
    if (!saved) return;
    const groups = getKeywordPlannerPresetGroups(saved);
    if (!groups) return;
    setKeywordPlannerPresetId(saved.preset_id);
    setKeywordPlannerGroupDrafts(groups);
  }, [keywordPlannerGroupDrafts, keywordPlannerGroupsDirty, presets, selectedTask?.task_id, workspaceId]);

  const readinessBySource =
    useMemo(
      () =>
        new Map(
          (
            draft
              ?.source_cards
            ?? []
          ).map(
            (card) => [
              card.source_id,
              card.source_id === 'ikas-products' && ikasState?.workspace_id === workspaceId
                ? ikasState.active.status === 'READY' ? 'READY' : ikasState.active.status === 'INVALID' ? 'CONFIGURATION_REQUIRED' : 'FILE_REQUIRED'
                : card.readiness_status,
            ],
          ),
        ),
      [
        draft,
        ikasState,
        workspaceId,
      ],
    );

  const readinessReasonBySource =
    useMemo(
      () =>
        new Map(
          (draft?.source_cards ?? []).map((card) => [
            card.source_id,
            card.readiness_reason,
          ]),
        ),
      [draft],
    );

  const readinessRemediationBySource =
    useMemo(
      () =>
        new Map(
          (draft?.source_cards ?? []).map((card) => [
            card.source_id,
            card.readiness_remediation ?? null,
          ]),
        ),
      [draft],
    );

  const freshnessBySource =
    useMemo(
      () =>
        new Map(
          (draft?.source_cards ?? []).map((card) => [
            card.source_id,
            card.freshness_status,
          ]),
        ),
      [draft],
    );

  const renderTaskCatalog =
    () => (
      <div
        className="rr-task-groups"
      >
        {GROUPS.map(
          (group) => {
            const tasks =
              DESKTOP_TASK_CATALOG
                .filter(
                  (task) =>
                    task.group
                    === group,
                );

            return (
              <section
                className="rr-task-group"
                key={group}
              >
                <div
                  className="rr-section-head"
                >
                  <strong>
                    {
                      GROUP_LABELS[
                        group
                      ]
                    }
                  </strong>

                  <span>
                    {tasks.length}
                    {' '}
                    tasks
                  </span>
                </div>

                <div
                  className="rr-task-grid"
                >
                  {tasks.map(
                    (task) => (
                      <TaskCard
                        key={
                          task
                            .task_id
                        }
                        task={
                          task
                        }
                        readiness={
                          task.task_kind === 'TASK_PACKAGE'
                            ? 'READY'
                            : readinessBySource.get(task.source_id)
                              ?? 'NOT_YET_AVAILABLE'
                        }
                        freshness={
                          task.task_kind === 'TASK_PACKAGE'
                            ? 'ON_DEMAND'
                            : freshnessBySource.get(task.source_id)
                              ?? 'UNKNOWN'
                        }
                        onOpen={
                          () => {
                            setQuickRunReview(
                              null,
                            );
                            setTaskPackageReview(null);
                            setPublishedTaskPackage(null);

                            setSelectedTask(
                              task,
                            );

                            setView(
                              'TASKS',
                            );
                          }
                        }
                      />
                    ),
                  )}
                </div>
              </section>
            );
          },
        )}
      </div>
    );

  const selectOrdersCsvFile = async () => {
    setMessage(null);
    try {
      const result = await window.roofroom.selectDesktopInputFile({ input_kind: 'CURRENT_ORDERS_CSV' });
      if (result.canceled || result.file_path === null || result.file_name === null || result.file_size_bytes === null) return;
      setSelectedOrdersFile({ file_path: result.file_path, file_name: result.file_name, file_size_bytes: result.file_size_bytes });
      setSelectedOrdersImport('');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Orders CSV could not be selected.');
    }
  };

  const renderOrdersImportSelect = (value: string, onSelect: (artifactId: string) => void) => (
    <label>
      <span>Accepted orders import</span>
      <select aria-label="Accepted orders import" value={value} onChange={(event) => onSelect(event.target.value)}>
        <option value="">Select an accepted import</option>
        {acceptedOrdersImports.map((item) => (
          <option key={item.artifact_id} value={item.artifact_id}>
            {formatTimestamp(item.imported_at)} · {item.artifact_id}
          </option>
        ))}
      </select>
    </label>
  );

  const selectIkasProductsFile =
    async () => {
      setMessage(
        null,
      );

      try {
        const result =
          await window
            .roofroom
            .selectDesktopInputFile({
              input_kind:
                'IKAS_PRODUCTS_XLSX',
            });

        if (
          result.canceled
          || result.file_path
            === null
          || result.file_name
            === null
          || result.file_size_bytes
            === null
          || result.file_type
            === null
        ) {
          return;
        }

        setSelectedIkasFile({
          file_path:
            result.file_path,
          file_name:
            result.file_name,
          file_size_bytes:
            result.file_size_bytes,
          file_type:
            result.file_type,
        });
      } catch (error) {
        setMessage(
          error
            instanceof Error
            ? error.message
            : 'Products XLSX seçilemedi.',
        );
      }
    };

  const selectPresetIkasProductsFile =
    async () => {
      const requestId = ++homePresetReviewRequestId.current;
      setMessage(null);

      try {
        const result =
          await window.roofroom.selectDesktopInputFile({
            input_kind: 'IKAS_PRODUCTS_XLSX',
          });

        if (
          result.canceled
          || result.file_path === null
          || result.file_name === null
          || result.file_size_bytes === null
          || result.file_type === null
        ) {
          return;
        }

        if (requestId !== homePresetReviewRequestId.current) {
          return;
        }

        setPresetSelectedIkasFile({
          file_path: result.file_path,
          file_name: result.file_name,
          file_size_bytes: result.file_size_bytes,
          file_type: result.file_type,
        });
        if (view === 'PRESETS') setPresetEditorDirty(true);
        setPresetReview(null);
      } catch (error) {
        if (requestId === homePresetReviewRequestId.current) {
          setMessage(
            error instanceof Error
              ? error.message
              : 'Preset Products XLSX seçilemedi.',
          );
        }
      }
    };

  const selectKeywordPlannerCsvFile =
    async () => {
      setMessage(
        null,
      );

      try {
        const result =
          await window
            .roofroom
            .selectDesktopInputFile({
              input_kind:
                'KEYWORD_PLANNER_CSV',
            });

        if (
          result.canceled
          || result.file_path === null
          || result.file_name === null
          || result.file_size_bytes === null
          || result.file_type === null
        ) {
          return;
        }

        setSelectedKeywordPlannerCsvFile({
          file_path:
            result.file_path,
          file_name:
            result.file_name,
          file_size_bytes:
            result.file_size_bytes,
          file_type:
            result.file_type,
        });
      } catch (error) {
        setMessage(
          error instanceof Error
            ? error.message
            : 'Keyword Stats CSV could not be selected.',
        );
      }
    };

  const selectKeywordListCsvFile = async () => {
    setMessage(null);
    try {
      const result = await window.roofroom.selectDesktopInputFile({
        input_kind: 'KEYWORD_LIST_CSV',
      });
      if (result.canceled) return;
      if (result.file_path === null || result.file_name === null || result.keywords === undefined) {
        throw new Error('Keyword list CSV could not be read.');
      }

      const baseName = result.file_name.replace(/\.csv$/iu, '').trim();
      const slug = baseName.toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-|-$/gu, '') || 'keyword-list';
      const existingRows = keywordPlannerGroupDrafts.filter((row) => (
        row.group_id.trim().length > 0 || row.group_name.trim().length > 0 || row.keywords.trim().length > 0
      ));
      const usedIds = new Set(existingRows.map((row) => row.group_id.trim().toLowerCase()));
      let groupId = slug;
      let suffix = 2;
      while (usedIds.has(groupId.toLowerCase())) {
        groupId = `${slug}-${suffix}`;
        suffix += 1;
      }

      const nextRowId = Math.max(0, ...existingRows.map((row) => row.row_id)) + 1;
      setKeywordPlannerGroupDrafts([
        ...existingRows,
        {
          row_id: nextRowId,
          group_id: groupId,
          group_name: baseName || 'Uploaded keywords',
          keywords: result.keywords.join('\n'),
        },
      ]);
      setKeywordPlannerGroupsDirty(true);
      setQuickRunReview(null);
      setKeywordPlannerImported({
        file_name: result.file_name,
        keyword_count: result.keywords.length,
      });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Keyword list CSV could not be read.');
    }
  };

  const saveKeywordPlannerGroups = async () => {
    if (!workspaceId) return;
    const groups = parseKeywordPlannerGroups(keywordPlannerGroupDrafts);
    if (!groups) {
      setMessage('Enter valid named Keyword Planner groups before Save Changes.');
      return;
    }

    setBusy(true);
    setMessage(null);
    try {
      const currentPresets = await window.roofroom.getDesktopPresets(workspaceId);
      setPresets(currentPresets);
      const selectedPreset = keywordPlannerPresetId
        ? currentPresets.find((preset) => preset.workspace_id === workspaceId
          && preset.preset_id === keywordPlannerPresetId)
        : currentPresets
          .filter((preset) => preset.workspace_id === workspaceId
            && getKeywordPlannerPresetGroups(preset) !== null)
          .sort((left, right) => right.updated_at.localeCompare(left.updated_at))[0];
      if (keywordPlannerPresetId && !selectedPreset) {
        throw new Error('The saved Keyword Planner configuration is no longer available.');
      }

      const configuration = selectedPreset
        ? structuredClone(selectedPreset.reusable_configuration)
        : { sources: {} } as ReusableCollectionConfiguration;
      const sources = getReusableSources(configuration);
      const existing = sources['google-keyword-planner'];
      const existingSource = typeof existing === 'object' && existing !== null && !Array.isArray(existing)
        ? existing as JsonObject
        : {};
      configuration.sources = {
        ...sources,
        'google-keyword-planner': {
          ...existingSource,
          included: true,
          task_id: 'keyword-planner-historical-metrics',
          groups,
        },
      };

      const saved = selectedPreset
        ? await window.roofroom.updateDesktopPreset({
          workspace_id: workspaceId,
          preset_id: selectedPreset.preset_id,
          preset_name: selectedPreset.preset_name,
          reusable_configuration: configuration,
        })
        : await window.roofroom.createDesktopPreset({
          workspace_id: workspaceId,
          preset_name: 'Keyword Planner Historical Metrics',
          reusable_configuration: configuration,
        });
      setPresets(await window.roofroom.getDesktopPresets(workspaceId));
      setKeywordPlannerPresetId(saved.preset_id);
      setKeywordPlannerGroupsDirty(false);
      setMessage(`Keyword groups saved: ${saved.preset_name}`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Keyword groups could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  const updateKeywordPlannerGroupDraft = (
    rowId: number,
    field: 'group_id' | 'group_name' | 'keywords',
    value: string,
  ) => {
    setKeywordPlannerGroupsDirty(true);
    setKeywordPlannerImported(null);
    setQuickRunReview(null);
    setKeywordPlannerGroupDrafts((current) => current.map((row) => (
      row.row_id === rowId
        ? { ...row, [field]: value }
        : row
    )));
  };

  const addKeywordPlannerGroupDraft = () => {
    setKeywordPlannerGroupsDirty(true);
    setKeywordPlannerImported(null);
    setQuickRunReview(null);
    setKeywordPlannerGroupDrafts((current) => [
      ...current,
      {
        row_id: Math.max(0, ...current.map((row) => row.row_id)) + 1,
        group_id: '',
        group_name: '',
        keywords: '',
      },
    ]);
  };

  const removeKeywordPlannerGroupDraft = (
    rowId: number,
  ) => {
    setKeywordPlannerGroupsDirty(true);
    setKeywordPlannerImported(null);
    setQuickRunReview(null);
    setKeywordPlannerGroupDrafts((current) => current.filter(
      (row) => row.row_id !== rowId,
    ));
  };

  const setSerpApiQueryTerms = (terms: string[]) => {
    setQuickRunReview(null);
    setSerpApiQueryDrafts((current) => toSerpApiQueries(terms, current.map(({ job_key, query }) => ({ job_key, query })))
      .map((query, index) => ({ row_id: index + 1, job_key: String(query.job_key), query: String(query.query) })));
  };

  const setBitkimarkSitemapSelected = (
    url: string,
    selected: boolean,
  ) => {
    const rootUrl = BITKIMARK_VERIFIED_SITEMAP_URLS[0];
    const current = new Set(
      bitkimarkSitemapUrlsInput
        .split(/\r?\n/u)
        .filter((entry) => entry.length > 0),
    );

    if (selected) {
      current.add(url);
    } else if (url !== rootUrl) {
      current.delete(url);
    }

    setBitkimarkSitemapUrlsInput(
      BITKIMARK_VERIFIED_SITEMAP_URLS
        .filter((entry) => entry === rootUrl || current.has(entry))
        .join('\n'),
    );
  };

  const followReadinessRemediation = async (
    remediation: DesktopReadinessRemediation,
  ) => {
    if (selectedTask === null || selectedTask.task_kind !== 'COLLECTION') return;

    if (remediation.kind === 'CONNECT_SOURCE') {
      setSelectedTask(null);
      setView('WORKSPACE');
      return;
    }

    if (remediation.kind === 'SELECT_FILE') {
      if (selectedTask.source_id === 'current-orders-csv') {
        await selectOrdersCsvFile();
      } else if (selectedTask.source_id === 'ikas-products') {
        await selectIkasProductsFile();
      } else if (selectedTask.source_id === 'google-keyword-planner-csv') {
        await selectKeywordPlannerCsvFile();
      }
      return;
    }

    if (remediation.kind === 'MANUAL_ACTION') {
      setSelectedTask(null);
      setView('RUNS');
      return;
    }

    await window.roofroom.openConfigFolder();
  };

  const buildCurrentTaskSourceConfiguration = (
    task: CollectionDesktopTaskDefinition,
  ): JsonObject | null => {
    if (task.task_id === 'google-ads-action-conversions') {
      const resources = actionResourcesInput.split(/\r?\n/u).map(value => value.trim()).filter(Boolean);
      if (!actionArtifactId.trim() || !/^\d{10}$/u.test(actionCustomerId)
        || workspaceConnections.find(c => c.source_id === task.source_id)?.customer_id !== actionCustomerId
        || !resources.length || new Set(resources).size !== resources.length
        || resources.some(r => !new RegExp(`^customers/${actionCustomerId}/conversionActions/[0-9]+$`, 'u').test(r))
        || !actionGrains.length || !actionDateBases.length) return null;
      const explicitAction = actionDateMode === 'EXPLICIT';
      if (explicitAction ? !isValidAbsoluteDateRange(actionPeriodStart, actionPeriodEnd) : !actionWindows.length) return null;
      return { included: true, task_id: task.task_id, customer_id: actionCustomerId, action_artifact_id: actionArtifactId.trim(),
        action_resources: resources, grains: actionGrains, date_bases: actionDateBases,
        ...(explicitAction ? { date_mode: 'EXPLICIT', requested_date_start: actionPeriodStart, requested_date_end: actionPeriodEnd }
          : { windows: actionWindows }) };
    }
    if (task.task_id === 'google-ads-search-terms-period') {
      if (!isValidAbsoluteDateRange(searchTermsPeriodStart, searchTermsPeriodEnd)
        || !workspaceConnections.some(c => c.source_id === 'google-ads-search-reporting' && c.customer_id)) return null;
      return { included: true, task_id: task.task_id, requested_date_start: searchTermsPeriodStart, requested_date_end: searchTermsPeriodEnd };
    }
    if (isGoogleAdsSixReportsTask(task.task_id)) return { included: true, task_id: task.task_id };
    if (task.source_id === 'google-ads-configuration') {
      if (!/^\d+$/u.test(adsCustomerId)
        || workspaceConnections.find((connection) => connection.source_id === task.source_id)?.customer_id !== adsCustomerId
        || configurationDatasets.length === 0) return null;
      return { included: true, task_id: task.task_id, customer_id: adsCustomerId,
        datasets: GOOGLE_ADS_CONFIGURATION_DATASET_TYPES.filter((dataset) => configurationDatasets.includes(dataset)) };
    }
    if (task.source_id === 'google-ads-search-terms') {
      if (!/^\d+$/u.test(adsCustomerId)
        || workspaceConnections.find((connection) => connection.source_id === task.source_id)?.customer_id !== adsCustomerId) return null;
      if (adsDateMode === 'EXPLICIT') {
        if (!isValidAbsoluteDateRange(adsStart, adsEnd)) return null;
        return { included: true, task_id: 'google-ads-search-terms', customer_id: adsCustomerId,
          date_mode: 'EXPLICIT', requested_date_start: adsStart, requested_date_end: adsEnd };
      }
      return { included: true, task_id: task.task_id, date_policy: task.date_policy ?? null, customer_id: adsCustomerId };
    }
    if (task.source_id === 'google-search-console-query-page') {
      if (!gscSiteUrl || workspaceConnections.find((connection) => connection.source_id === task.source_id)?.site_url !== gscSiteUrl) return null;
      if ([GSC_FINALITY_DISCOVERY_TASK, GSC_FINALIZED_REPORTS_TASK].includes(task.task_id)) return { included: true, task_id: task.task_id, site_url: gscSiteUrl };
      return { included: true, task_id: task.task_id, date_policy: task.date_policy ?? null, site_url: gscSiteUrl };
    }
    if (task.task_id === 'gsc-query-current-previous-28-days') {
      return { included: true, task_id: task.task_id };
    }

    if (
      (
        task.source_id === 'google-trends'
      )
      && task.date_policy !== undefined
    ) {
      if (trendsSelectedIds.length === 0
        || trendsSelectedIds.some((id) => !trendsQueryGroups.some((group) => group.query_group_id === id))) return null;
      if (trendsDateMode === 'EXPLICIT') {
        if (!isValidAbsoluteDateRange(trendsStart, trendsEnd)) return null;
        return { included: true, task_id: task.task_id, query_group_ids: [...trendsSelectedIds],
          date_mode: 'EXPLICIT', requested_date_start: trendsStart, requested_date_end: trendsEnd };
      }
      return {
        included: true,
        task_id: task.task_id,
        date_policy: task.date_policy,
        query_group_ids: [...trendsSelectedIds],
      };
    }

    if (task.source_id === 'google-analytics-4') {
      if (!isValidAbsoluteDateRange(
        ga4StartDate,
        ga4EndDate,
      )) {
        return null;
      }

      // The v2 task opts into its two separate native datasets (funnel grain and campaign grain); the accepted GA4 task keeps its default selection.
      return {
        included: true,
        task_id: task.task_id,
        start_date: ga4StartDate,
        end_date: ga4EndDate,
        ...(task.task_id === 'google-analytics-4-paid-funnel-v2'
          ? { datasets: ['GA4_PAID_FUNNEL_V2', 'GA4_PAID_FUNNEL_V2_CAMPAIGN_ENGAGEMENT'] }
          : {}),
      };
    }

    if (task.task_id === 'google-ads-conversion-date-performance') {
      if (!isValidAbsoluteDateRange(conversionDateStart, conversionDateEnd)) return null;
      return {
        included: true,
        task_id: task.task_id,
        requested_date_start: conversionDateStart,
        requested_date_end: conversionDateEnd,
      };
    }

    if (task.source_id === 'current-orders-csv') {
      if (selectedOrdersFile !== null) return { included: true, task_id: task.task_id, file_path: selectedOrdersFile.file_path };
      return selectedOrdersImport && acceptedOrdersImports.some((item) => item.artifact_id === selectedOrdersImport)
        ? { included: true, task_id: task.task_id, accepted_import_artifact_id: selectedOrdersImport }
        : null;
    }

    if (task.source_id === 'ikas-products') {
      return {
        included: true,
        task_id: task.task_id,
        file_path: selectedIkasFile?.file_path ?? null,
      };
    }

    if (
      task.source_id === 'google-keyword-planner-csv'
      && selectedKeywordPlannerCsvFile !== null
    ) {
      return {
        included: true,
        task_id: task.task_id,
        file_path: selectedKeywordPlannerCsvFile.file_path,
      };
    }

    if (task.source_id === 'google-keyword-planner') {
      const groups = parseKeywordPlannerGroups(keywordPlannerGroupDrafts);
      return groups === null
        ? null
        : { included: true, task_id: task.task_id, groups };
    }

    if (task.source_id === 'bitkimark-sitemap') {
      const sitemaps = parseBitkimarkSitemapUrls(bitkimarkSitemapUrlsInput);
      return sitemaps === null
        ? null
        : { included: true, task_id: task.task_id, sitemaps };
    }

    if (task.source_id === 'serpapi') {
      const queries = parseSerpApiQueries(serpApiQueryDrafts);
      return queries === null
        ? null
        : { included: true, task_id: task.task_id, queries };
    }

    return null;
  };

  const reviewSelectedTaskQuickRun =
    async () => {
      if (
        selectedTask === null
        || selectedTask.task_kind !== 'COLLECTION'
        || !workspaceId
      ) {
        return;
      }

      if (selectedTask.source_id === 'current-orders-csv' && buildCurrentTaskSourceConfiguration(selectedTask) === null) {
        setMessage('Select an already-anonymized orders CSV or an accepted import before Review.');
        return;
      }
      if (selectedTask.task_id === 'google-ads-search-terms-period'
        && buildCurrentTaskSourceConfiguration(selectedTask) === null) {
        setMessage('Enter an explicit inclusive period and connect the Google Ads account before Review.'); return;
      }
      if (selectedTask.task_id === 'google-ads-action-conversions'
        && buildCurrentTaskSourceConfiguration(selectedTask) === null) {
        setMessage('Select a connected advertiser, accepted Conversion Actions artifact, exact action resources, grains, windows and date bases before Review.'); return;
      }
      if (selectedTask.source_id === 'google-ads-configuration'
        && buildCurrentTaskSourceConfiguration(selectedTask) === null) {
        setMessage('Select a connected account and at least one configuration dataset before Review.');
        return;
      }
      if (
        selectedTask.source_id === 'ikas-products'
        && selectedIkasFile === null
        && !ikasSnapshotReady
      ) {
        setMessage(
          'Select a current Products XLSX before Review.',
        );
        return;
      }

      if (selectedTask.task_id === 'google-ads-conversion-date-performance'
        && !isValidAbsoluteDateRange(conversionDateStart, conversionDateEnd)) {
        setMessage('Enter valid conversion-date start and end dates before Review.');
        return;
      }

      if (
        selectedTask.source_id
          === 'google-keyword-planner-csv'
        && selectedKeywordPlannerCsvFile === null
      ) {
        setMessage(
          'Select a Keyword Stats CSV before Review.',
        );
        return;
      }

      const keywordPlannerGroups =
        selectedTask.source_id
          === 'google-keyword-planner'
          ? parseKeywordPlannerGroups(
              keywordPlannerGroupDrafts,
            )
          : null;

      const bitkimarkSitemaps =
        selectedTask.source_id
          === 'bitkimark-sitemap'
          ? parseBitkimarkSitemapUrls(
              bitkimarkSitemapUrlsInput,
            )
          : null;

      const serpApiQueries =
        selectedTask.source_id === 'serpapi'
          ? parseSerpApiQueries(serpApiQueryDrafts)
          : null;

      if (
        selectedTask.source_id
          === 'google-keyword-planner'
        && keywordPlannerGroups === null
      ) {
        setMessage(
          'Enter valid named Keyword Planner groups before Review.',
        );
        return;
      }

      if (
        selectedTask.source_id
          === 'bitkimark-sitemap'
        && bitkimarkSitemaps === null
      ) {
        setMessage(
          'Use a bounded subset of the verified Bitkimark sitemap URLs, beginning with sitemap.xml.',
        );
        return;
      }

      if ((selectedTask.source_id === 'google-trends' || selectedTask.source_id === 'google-ads-search-terms')
        && buildCurrentTaskSourceConfiguration(selectedTask) === null) {
        setMessage(selectedTask.source_id === 'google-trends'
          ? 'Select configured query groups and a valid Trends date range before Review.'
          : 'Select a Search Terms account and a valid inclusive date range before Review.');
        return;
      }

      if (selectedTask.source_id === 'serpapi' && serpApiQueries === null) {
        setMessage('Enter valid unique query-id | query rows before Review.');
        return;
      }

      setBusy(
        true,
      );

      setMessage(
        null,
      );

      try {
        const baseDraft =
          await window.roofroom
            .createDesktopDraft({
              workspace_id:
                workspaceId,
              origin: {
                kind: 'BLANK',
              },
            });

        const sourceConfiguration =
          buildCurrentTaskSourceConfiguration(selectedTask)
          ?? { included: true };

        const nextDraft:
          DesktopRunDraft = {
            ...baseDraft,
            reusable_configuration: {
              ...baseDraft.reusable_configuration,
              sources: {
                [selectedTask.source_id]:
                  sourceConfiguration,
              },
            },
          };

        const review =
          await window.roofroom
            .reviewDesktopDraft(
              nextDraft,
            );

        setQuickRunReview({
          draft:
            nextDraft,
          review,
        });
      } catch (error) {
        setMessage(
          error instanceof Error
            ? error.message
            : 'Quick Run Review oluşturulamadı.',
        );
      } finally {
        setBusy(
          false,
        );
      }
    };

  const startReviewedQuickRun =
    async () => {
      if (
        quickRunReview === null
        || quickRunReview.review.can_start === false
        || quickRunReview.review.reviewed_draft === null
        || busy
      ) {
        return;
      }

      setBusy(
        true,
      );

      setMessage(
        null,
      );

      try {
        const startedState =
          await window.roofroom
            .startDesktopDraft(
              quickRunReview.review.reviewed_draft,
            );

        if ('review_required' in startedState) {
          setQuickRunReview({ ...quickRunReview, review: startedState.review_required });
          setMessage('GSC finality was refreshed. Confirm the updated Review before Start.');
          return;
        }
        setActiveRunState(startedState);

        setQuickRunReview(
          null,
        );

        setSelectedTask(
          null,
        );

        setSelectedIkasFile(null);
    setSelectedOrdersFile(null);
        setSelectedKeywordPlannerCsvFile(null);
        setKeywordPlannerGroupDrafts([{
          row_id: 1,
          group_id: '',
          group_name: '',
          keywords: '',
        }]);
        setBitkimarkSitemapUrlsInput(
          BITKIMARK_VERIFIED_SITEMAP_URLS.join('\n'),
        );
        setSerpApiQueryDrafts([{
          row_id: 1,
          job_key: '',
          query: '',
        }]);

        setView(
          'RUNS',
        );
      } catch (error) {
        setMessage(
          error instanceof Error
            ? error.message
            : 'Run başlatılamadı.',
        );
      } finally {
        setBusy(
          false,
        );
      }
    };

  const loadTaskPackageReview = async (
    task: Extract<DesktopTaskDefinition, { task_kind: 'TASK_PACKAGE' }>,
  ) => {
    if (!workspaceId || busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const response = await window.roofroom.reviewDesktopTaskPackage({
        workspace_id: workspaceId,
        recipe_id: task.recipe_id,
      });
      if (response.ok === false) {
        setMessage(response.error.code === 'LOCAL_REVIEW_FAILED'
          ? 'Package Review could not be completed due to an application error. Try again; if it persists, report the issue.'
          : formatStatus(response.error.code));
        return;
      }
      setPublishedTaskPackage(null);
      setTaskPackageReview(response.result);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Task Package Review could not be created.');
    } finally {
      setBusy(false);
    }
  };

  const startSelectedTaskPackage = async () => {
    if (taskPackageReview === null || busy || !taskPackageReview.can_start) return;
    const intent: DesktopTaskPackageStartIntent = {
      workspace_id: taskPackageReview.workspace_id,
      recipe_id: taskPackageReview.recipe_id,
      recipe_version: taskPackageReview.recipe_version,
      reference_date: taskPackageReview.reference_date,
      current_window: { ...taskPackageReview.current_window },
      account_identity: { ...taskPackageReview.account_identity },
    };
    setBusy(true);
    setMessage(null);
    try {
      const response = await window.roofroom.startDesktopTaskPackage(intent);
      if (response.ok === false) {
        setMessage(formatStatus(response.error.code));
        return;
      }
      if (response.result.status === 'COLLECTION_STARTED') {
        setTaskPackageCollectionIntent(intent);
        setTaskPackageCollectionRunId(response.result.run_state.run.run_id);
        setActiveRunState(response.result.run_state);
        setTaskPackageReview(null);
        setSelectedTask(null);
        setView('RUNS');
        return;
      }
      setPublishedTaskPackage(response.result.package);
      setTaskPackageCollectionIntent(null);
      setTaskPackageCollectionRunId(null);
      setTaskPackageReview(null);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Task Package could not be started.');
    } finally {
      setBusy(false);
    }
  };

  const openTaskPackageCollectionRun = async () => {
    if (
      taskPackageReview === null
      || taskPackageReview.collection_run_id === null
      || busy
    ) return;
    const runId = taskPackageReview.collection_run_id;
    const intent: DesktopTaskPackageStartIntent = {
      workspace_id: taskPackageReview.workspace_id,
      recipe_id: taskPackageReview.recipe_id,
      recipe_version: taskPackageReview.recipe_version,
      reference_date: taskPackageReview.reference_date,
      current_window: { ...taskPackageReview.current_window },
      account_identity: { ...taskPackageReview.account_identity },
    };
    setBusy(true);
    setMessage(null);
    try {
      const state = await window.roofroom.getDesktopRunState(runId);
      setTaskPackageCollectionIntent(intent);
      setTaskPackageCollectionRunId(runId);
      setActiveRunState(state);
      setTaskPackageReview(null);
      setSelectedTask(null);
      setView('RUNS');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Collection Run could not be opened.');
    } finally {
      setBusy(false);
    }
  };

  const openTaskPackage = async (packageId: string) => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const response = await window.roofroom.openDesktopTaskPackage({ package_id: packageId });
      if (response.ok === false) setMessage(formatStatus(response.error.code));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Task Package workbook could not be opened.');
    } finally {
      setBusy(false);
    }
  };

  const reviewTaskPackageAgain = async () => {
    if (taskPackageCollectionIntent === null) return;
    const task = DESKTOP_TASK_CATALOG.find((candidate) => (
      candidate.task_kind === 'TASK_PACKAGE'
      && candidate.recipe_id === taskPackageCollectionIntent.recipe_id
    ));
    if (task === undefined || task.task_kind !== 'TASK_PACKAGE') return;
    setSelectedTask(task);
    setView('TASKS');
    await loadTaskPackageReview(task);
  };

  const openHistoryRun =
    async (
      runId: string,
    ) => {
      const requestId = ++runDetailRequestId.current;
      const targetWorkspaceId = workspaceIdRef.current;
      setBusy(
        true,
      );
      setActiveRunState(null);

      setMessage(
        null,
      );

      try {
        setBlogWritingPackResponse(null);
        const nextState =
          await window.roofroom
            .getDesktopRunState(
              runId,
            );

        if (
          requestId !== runDetailRequestId.current
          || targetWorkspaceId !== workspaceIdRef.current
          || nextState.run.workspace_id !== targetWorkspaceId
        ) {
          return;
        }

        setActiveRunState(
          nextState,
        );
      } catch (error) {
        if (
          requestId !== runDetailRequestId.current
          || targetWorkspaceId !== workspaceIdRef.current
        ) {
          return;
        }
        setMessage(
          error instanceof Error
            ? error.message
            : 'Run Detail yüklenemedi.',
        );
      } finally {
        if (requestId === runDetailRequestId.current) {
          setBusy(false);
        }
      }
    };

  const exportActiveRun =
    async (
      mode: 'ALL' | 'SUCCESSFUL_ONLY',
    ) => {
      if (
        activeRunState === null
        || busy === true
      ) {
        return;
      }

      setBusy(
        true,
      );

      setExportResult(null);

      setMessage(
        null,
      );

      try {
        const result =
          await window.roofroom
            .exportDesktopRun({
              run_id:
                activeRunState.run.run_id,
              mode,
            });

        if (result === null) {
          setMessage('Export cancelled. No files were exported.');
        } else {
          setExportResult(
            { ...result, run_id: activeRunState.run.run_id },
          );
        }
      } catch (error) {
        setMessage(
          error instanceof Error
            ? error.message
            : 'Run export oluşturulamadı.',
        );
      } finally {
        setBusy(
          false,
        );
      }
    };

  const buildBlogWritingPack = async () => {
    if (activeRunState === null || busy) return;
    setBusy(true);
    setMessage(null);
    setBlogWritingPackResponse(null);
    try {
      setBlogWritingPackResponse(
        await window.roofroom.buildBlogWritingPack(activeRunState.run.run_id),
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Blog Writing Pack oluşturulamadı.');
    } finally {
      setBusy(false);
    }
  };

  const actOnBlogWritingPack = async (
    action: 'OPEN' | 'REVEAL',
    packageId: string,
  ) => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const response = action === 'OPEN'
        ? await window.roofroom.openBlogWritingPack(packageId)
        : await window.roofroom.revealBlogWritingPack(packageId);
      if (response.ok === false) setMessage(formatStatus(response.error.code));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Blog Writing Pack açılamadı.');
    } finally {
      setBusy(false);
    }
  };

  const openAcceptedEvidence =
    async (jobId: string) => {
      if (activeRunState === null || busy === true) return;

      setBusy(true);
      setMessage(null);
      try {
        await window.roofroom.openDesktopAcceptedEvidence({
          run_id: activeRunState.run.run_id,
          job_id: jobId,
        });
      } catch (error) {
        setMessage(
          error instanceof Error
            ? error.message
            : 'Accepted evidence açılamadı.',
        );
      } finally {
        setBusy(false);
      }
    };

  const retryActiveRun =
    async () => {
      if (
        activeRunState === null
        || activeRunState.can_retry
          !== true
        || busy === true
      ) {
        return;
      }

      setBusy(
        true,
      );

      setMessage(
        null,
      );

      try {
        setBlogWritingPackResponse(null);
        const nextState =
          await window.roofroom
            .retryDesktopFailed(
              activeRunState.run.run_id,
            );

        setActiveRunState(
          nextState,
        );
      } catch (error) {
        setMessage(
          error instanceof Error
            ? error.message
            : 'Failed Jobs yeniden başlatılamadı.',
        );
      } finally {
        setBusy(
          false,
        );
      }
    };

  const resumeActiveRun =
    async () => {
      if (
        activeRunState === null
        || activeRunState.can_resume
          !== true
        || busy === true
      ) {
        return;
      }

      setBusy(
        true,
      );

      setMessage(
        null,
      );

      try {
        const nextState =
          await window.roofroom
            .resumeDesktopInterrupted(
              activeRunState
                .run
                .run_id,
            );

        setActiveRunState(
          nextState,
        );
      } catch (error) {
        setMessage(
          error instanceof Error
            ? error.message
            : 'Interrupted Run devam ettirilemedi.',
        );
      } finally {
        setBusy(
          false,
        );
      }
    };

  const continueActiveRun =
    async () => {
      if (
        activeRunState === null
        || activeRunState.run.run_status
          !== 'MANUAL_ACTION_REQUIRED'
        || busy === true
      ) {
        return;
      }

      setBusy(
        true,
      );

      setMessage(
        null,
      );

      try {
        const nextState =
          await window.roofroom
            .continueDesktopManual(
              activeRunState
                .run
                .run_id,
            );

        setActiveRunState(
          nextState,
        );
      } catch (error) {
        setMessage(
          error instanceof Error
            ? error.message
            : 'Run devam ettirilemedi.',
        );
      } finally {
        setBusy(
          false,
        );
      }
    };

  const cancelActiveRun =
    async () => {
      if (
        activeRunState === null
        || activeRunState.can_cancel
          !== true
        || busy === true
      ) {
        return;
      }

      setBusy(
        true,
      );

      setMessage(
        null,
      );

      try {
        const nextState =
          await window.roofroom
            .cancelDesktopRun(
              activeRunState
                .run
                .run_id,
            );

        setActiveRunState(
          nextState,
        );
      } catch (error) {
        setMessage(
          error instanceof Error
            ? error.message
            : 'Run iptal edilemedi.',
        );
      } finally {
        setBusy(
          false,
        );
      }
    };

  const createPreset =
    async () => {
      const presetName =
        newPresetName
          .trim();

      if (
        !workspaceId
        || !presetName
        || newPresetTaskIds.length === 0
        || busy
      ) {
        return;
      }

      setBusy(
        true,
      );
      setMessage(
        null,
      );

      try {
        const sources = Object.fromEntries(
          newPresetTaskIds.flatMap((taskId) => {
            const task = DESKTOP_TASK_CATALOG.find((candidate) => (
              candidate.task_id === taskId
            ));
            if (task === undefined || task.task_kind !== 'COLLECTION') return [];
            return [[task.source_id, createPresetTaskConfiguration(task, presetTaskContext, undefined)]];
          }),
        );

        const created =
          await window
            .roofroom
            .createDesktopPreset({
              workspace_id:
                workspaceId,
              preset_name:
                presetName,
              reusable_configuration: {
                sources,
              },
            });

        const next =
          await window
            .roofroom
            .getDesktopPresets(
              workspaceId,
            );

        setPresets(
          next,
        );

        setPresetCreating(
          false,
        );
        setPresetTab('CONFIGURE');
        setPresetId(
          created
            .preset_id,
        );

        setNewPresetName(
          '',
        );
        setNewPresetTaskIds([]);

        setMessage(
          `Preset kaydedildi: ${created.preset_name}`,
        );
      } catch (error) {
        setMessage(
          error
            instanceof Error
            ? error.message
            : 'Preset kaydedilemedi.',
        );
      } finally {
        setBusy(
          false,
        );
      }
    };

  const createBlogSixPlusOnePreset = async () => {
    if (!workspaceId || busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const saved = await window.roofroom.createBlogSixPlusOnePreset(workspaceId);
      setPresets(await window.roofroom.getDesktopPresets(workspaceId));
      setPresetId(saved.preset_id);
      setMessage(`Preset ready: ${saved.preset_name} (${saved.preset_id})`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Blog 6+1 preset could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  const normalizedPresetConfiguration = () => {
    const sources = getReusableSources(presetEditorConfiguration);
    const overrides: JsonObject = {};

    if (presetKwpEnabled && presetKwpGroups.length > 0) {
      const groups = parseKeywordPlannerGroups(
        presetKwpGroups.map((group, index) => ({
          row_id: index + 1,
          group_id: typeof group.group_id === 'string'
            ? group.group_id
            : '',
          group_name: typeof group.group_name === 'string'
            ? group.group_name
            : '',
          keywords: Array.isArray(group.keywords)
            ? group.keywords.join(', ')
            : '',
        })),
      );

      if (groups === null) {
        throw new Error('Keyword Planner Preset groups are invalid.');
      }

      overrides['google-keyword-planner'] = {
        ...(sources['google-keyword-planner'] as JsonObject),
        groups,
      };
    }

    if (presetSerpApiEnabled && presetSerpApiQueries.length > 0) {
      const queries = parseSerpApiQueries(presetSerpApiDrafts);

      if (queries === null) {
        throw new Error('SerpApi Preset queries are invalid.');
      }

      overrides.serpapi = {
        ...(sources.serpapi as JsonObject),
        queries,
      };
    }

    if (Object.keys(overrides).length === 0) {
      return presetEditorConfiguration;
    }

    return {
      ...presetEditorConfiguration,
      sources: {
        ...sources,
        ...overrides,
      },
    };
  };

  const updatePreset = async () => {
    if (!workspaceId || !presetId || !presetEditorName.trim() || busy || !presetKwpValid || !presetSerpApiValid) return;

    setBusy(true);
    setMessage(null);
    try {
      const updated = await window.roofroom.updateDesktopPreset({
        workspace_id: workspaceId,
        preset_id: presetId,
        preset_name: presetEditorName.trim(),
        reusable_configuration: normalizedPresetConfiguration(),
        ...(presetSelectedIkasFile ? { ikas_products_file: presetSelectedIkasFile.file_path }
          : typeof presetIkasConfiguration === 'object' && presetIkasConfiguration !== null && !Array.isArray(presetIkasConfiguration)
            && presetIkasConfiguration.saved_snapshot === null ? { ikas_products_file: null } : {}),
      });
      const next = await window.roofroom.getDesktopPresets(workspaceId);
      setPresets(next);
      setPresetId(updated.preset_id);
      setPresetEditorConfiguration(updated.reusable_configuration);
      setPresetSelectedIkasFile(null);
    setSelectedOrdersFile(null);
      setPresetReview(null);
      setPresetEditorDirty(false);
      setMessage(`Preset updated: ${updated.preset_name}`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Preset could not be updated.');
    } finally {
      setBusy(false);
    }
  };

  const duplicatePreset = async () => {
    if (!workspaceId || !presetId || busy || !presetKwpValid || !presetSerpApiValid) return;

    setBusy(true);
    setMessage(null);
    try {
      const created = await window.roofroom.createDesktopPreset({
        workspace_id: workspaceId,
        preset_name: `${presetEditorName.trim()} copy`,
        reusable_configuration: structuredClone(normalizedPresetConfiguration()),
      });
      const next = await window.roofroom.getDesktopPresets(workspaceId);
      setPresets(next);
      setPresetCreating(false);
      setPresetTab('CONFIGURE');
      setPresetId(created.preset_id);
      setMessage(`Preset duplicated: ${created.preset_name}`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Preset could not be duplicated.');
    } finally {
      setBusy(false);
    }
  };

  const createPresetReview = async (
    targetWorkspaceId: string,
    targetPresetId: string,
    selectedIkasFile: typeof presetSelectedIkasFile,
    isCurrent: () => boolean = () => true,
  ): Promise<{
    draft: DesktopRunDraft;
    review: DesktopReview;
  } | null> => {
    const nextDraft = await window.roofroom.createDesktopDraft({
      workspace_id: targetWorkspaceId,
      origin: { kind: 'SAVED_PRESET', preset_id: targetPresetId },
    });
    if (!isCurrent()) return null;

    const ikasConfiguration =
      getReusableSources(
        nextDraft.reusable_configuration,
      )['ikas-products'];

    const includesIkasProducts =
      typeof ikasConfiguration === 'object'
      && ikasConfiguration !== null
      && !Array.isArray(ikasConfiguration)
      && (ikasConfiguration as JsonObject).included === true
      && (ikasConfiguration as JsonObject).task_id
        === 'ikas-products-import';

    if (includesIkasProducts && selectedIkasFile !== null) {
      nextDraft.run_scoped_inputs = {
        sources: {
          'ikas-products': {
            file_path: selectedIkasFile.file_path,
          },
        },
      };
    }

    const review = await window.roofroom.reviewDesktopDraft(nextDraft);
    if (!isCurrent()) return null;

    return {
      draft: nextDraft,
      review,
    };
  };

  const reviewPreset = async () => {
    if (!workspaceId || !presetId || presetEditorDirty || busy || presetTaskBlockers.length > 0) return;

    setBusy(true);
    setMessage(null);
    try {
      const result = await createPresetReview(
        workspaceId,
        presetId,
        presetSelectedIkasFile,
      );
      if (result !== null) {
        setPresetReview(result);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Preset review could not be created.');
    } finally {
      setBusy(false);
    }
  };

  const startReviewedPreset = async () => {
    if (
      presetReview === null
      || !presetReview.review.can_start
      || presetReview.review.reviewed_draft === null
      || busy
    ) return;

    setBusy(true);
    setMessage(null);
    try {
      const state = await window.roofroom.startDesktopDraft(
        presetReview.review.reviewed_draft,
      );
      if ('review_required' in state) {
        setPresetReview({ ...presetReview, review: state.review_required });
        setMessage('GSC finality was refreshed. Confirm the updated Review before Start.');
        return;
      }
      setActiveRunState(state);
      setPresetReview(null);
      setPresetSelectedIkasFile(null);
    setSelectedOrdersFile(null);
      setPresetTab('RESULTS');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Preset run could not be started.');
    } finally {
      setBusy(false);
    }
  };

  const setPresetKwpGroups = (groups: JsonObject[]) => {
    setPresetEditorConfiguration((current) => {
      const sources = getReusableSources(current);
      const source = sources['google-keyword-planner'];

      if (typeof source !== 'object' || source === null
        || Array.isArray(source)) return current;

      return {
        ...current,
        sources: {
          ...sources,
          'google-keyword-planner': {
            ...(source as JsonObject),
            groups,
          },
        },
      };
    });
    setPresetEditorDirty(true);
    setPresetReview(null);
  };

  const updatePresetSitemaps = (urls: string[]) => {
    const contexts = urls.length === 0
      ? []
      : parseBitkimarkSitemapUrls(urls.join('\n'));

    if (contexts === null) return;

    setPresetEditorConfiguration((current) => {
      const sources = getReusableSources(current);
      const source = sources['bitkimark-sitemap'];
      if (typeof source !== 'object' || source === null
        || Array.isArray(source)) return current;

      return {
        ...current,
        sources: {
          ...sources,
          'bitkimark-sitemap': {
            ...(source as JsonObject),
            sitemaps: contexts,
          },
        },
      };
    });

    setPresetEditorDirty(true);
    setPresetReview(null);
  };

  const updatePresetSerpApiQueries = (queries: JsonObject[]) => {
    setPresetEditorConfiguration((current) => {
      const sources = getReusableSources(current);
      const source = sources.serpapi;

      if (typeof source !== 'object' || source === null
        || Array.isArray(source)) return current;

      return {
        ...current,
        sources: {
          ...sources,
          serpapi: {
            ...(source as JsonObject),
            queries,
          },
        },
      };
    });

    setPresetEditorDirty(true);
    setPresetReview(null);
  };

  // Presets own their inputs: defaults come from Workspace connections and the shared query config, never Tasks-form state.
  const presetTaskContext: PresetTaskContext = {
    connections: workspaceConnections,
    query_group_ids: trendsQueryGroups.map((group) => group.query_group_id),
  };

  const replacePresetSource = (sourceId: string, configuration: JsonObject) => {
    setPresetEditorConfiguration((current) => ({
      ...current,
      sources: { ...getReusableSources(current), [sourceId]: configuration },
    }));
    setPresetEditorDirty(true);
    setPresetReview(null);
  };

  const patchPresetSource = (sourceId: string, patch: JsonObject) => {
    setPresetEditorConfiguration((current) => ({
      ...current,
      sources: {
        ...getReusableSources(current),
        [sourceId]: { ...(getReusableSources(current)[sourceId] as JsonObject), ...patch },
      },
    }));
    setPresetEditorDirty(true);
    setPresetReview(null);
  };

  const setPresetTaskIncluded = (
    task: CollectionDesktopTaskDefinition,
    included: boolean,
  ) => {
    const currentSources = getReusableSources(presetEditorConfiguration);
    const nextSources = { ...currentSources };

    if (included) {
      const configuration =
        task.source_id === 'ikas-products'
          ? {
              ...(currentSources[task.source_id] as JsonObject ?? {}),
              included: true,
              task_id: task.task_id,
            }
          : createPresetTaskConfiguration(task, presetTaskContext, currentSources[task.source_id]);

      nextSources[task.source_id] = configuration;
    } else {
      if (task.source_id === 'ikas-products') nextSources[task.source_id] = { ...currentSources[task.source_id] as JsonObject, included: false };
      else delete nextSources[task.source_id];

      if (task.source_id === 'ikas-products') {
        setPresetSelectedIkasFile(null);
    setSelectedOrdersFile(null);
      }
    }

    setPresetEditorConfiguration({
      ...presetEditorConfiguration,
      sources: nextSources,
    });
    setPresetEditorDirty(true);
    setPresetReview(null);
  };

  const toggleNewPresetTask = (
    task: CollectionDesktopTaskDefinition,
    included: boolean,
  ) => {
    setNewPresetTaskIds((current) => {
      const withoutSameSource = current.filter((taskId) => {
        const candidate = DESKTOP_TASK_CATALOG.find((item) => item.task_id === taskId);
        return candidate?.task_kind !== 'COLLECTION'
          || candidate.source_id !== task.source_id;
      });
      return included ? [...withoutSameSource, task.task_id] : withoutSameSource;
    });
  };

  const deletePreset =
    async (
      preset:
        SavedCollectionPresetRecord,
    ) => {
      if (
        busy
        || !window.confirm(
          `"${preset.preset_name}" presetini silmek istiyor musunuz?`,
        )
      ) {
        return;
      }

      setBusy(
        true,
      );

      setMessage(
        null,
      );

      try {
        await window
          .roofroom
          .deleteDesktopPreset({
            workspace_id:
              preset
                .workspace_id,
            preset_id:
              preset
                .preset_id,
          });

        const next =
          await window
            .roofroom
            .getDesktopPresets(
              preset
                .workspace_id,
            );

        setPresets(
          next,
        );

        setPresetId(
          next[0]
            ?.preset_id
          ?? '',
        );
      } catch (error) {
        setMessage(
          error
            instanceof Error
            ? error.message
            : 'Preset silinemedi.',
        );
      } finally {
        setBusy(
          false,
        );
      }
    };

  const updateWorkspaceConnectionDraft = (
    sourceId: DesktopCredentialManagedSourceId,
    field: keyof WorkspaceConnectionDraft,
    value: string,
  ): void => {
    setWorkspaceConnectionDrafts((current) => ({
      ...current,
      [sourceId]: {
        ...EMPTY_WORKSPACE_CONNECTION_DRAFT,
        ...current[sourceId],
        [field]: value,
      },
    }));
  };

  const configureGoogleProvider = async (
    component: GoogleProviderConfigurationComponent,
  ): Promise<void> => {
    if (pendingGoogleProviderComponent !== null) return;
    setPendingGoogleProviderComponent(component);
    setMessage(null);
    try {
      const response = await window.roofroom.configureGoogleProvider({
        component,
      });
      if (response.ok === true) {
        setGoogleProviderConfiguration(response.result.status);
        setMessage('Google provider configuration updated.');
      } else {
        const copy: Record<string, string> = {
          INVALID_PROVIDER_CONFIGURATION_INTENT:
            'Google provider setup request is invalid.',
          SECRET_INGRESS_CANCELLED:
            'Provider credential entry was cancelled. Existing configuration was preserved.',
          SECRET_INGRESS_FAILED:
            'Provider credential entry could not be completed.',
          SECRET_INPUT_INVALID:
            'The provider credential value is invalid.',
          CREDENTIAL_PERSISTENCE_FAILED:
            'The protected provider configuration could not be saved.',
        };
        setMessage(copy[response.error.code]
          ?? 'Google provider configuration could not be updated.');
      }
    } catch {
      setMessage('Google provider configuration could not be updated.');
    } finally {
      try {
        const status = await window.roofroom
          .getGoogleProviderConfigurationStatus();
        setGoogleProviderConfiguration(status);
        if (workspaceId.length > 0) {
          const refreshed = await window.roofroom
            .getDesktopWorkspaceConnections(workspaceId);
          setWorkspaceConnections(refreshed);
        }
      } catch {
        setMessage('Google provider configuration state could not be refreshed.');
      }
      setPendingGoogleProviderComponent(null);
    }
  };

  const mutateWorkspaceConnection = async (
    sourceId: DesktopCredentialManagedSourceId,
    action: WorkspaceConnectionAction,
  ): Promise<void> => {
    if (
      workspaceId.length === 0
      || pendingWorkspaceConnectionSource !== null
    ) {
      return;
    }

    const draft = workspaceConnectionDrafts[sourceId]
      ?? EMPTY_WORKSPACE_CONNECTION_DRAFT;
    setPendingWorkspaceConnectionSource(sourceId);
    setMessage(null);

    try {
      let response;
      if (action === 'PROVISION_SERPAPI') {
        response = await window.roofroom
          .provisionSerpApiDesktopWorkspaceConnection({
            workspace_id: workspaceId,
            source_id: 'serpapi',
          });
      } else if (action === 'DISCONNECT') {
        response = await window.roofroom.disconnectDesktopWorkspaceConnection({
          workspace_id: workspaceId,
          source_id: sourceId,
        });
      } else if (sourceId === 'serpapi') {
        return;
      } else if (sourceId === 'google-analytics-4') {
        const propertyId = draft.property_id.trim();

        if (
          action !== 'RECONNECT_GOOGLE'
          && propertyId.length === 0
        ) {
          setMessage(
            'Enter a Property ID before updating this connection.',
          );
          return;
        }

        const metadata = propertyId.length === 0
          ? undefined
          : { property_id: propertyId };

        if (action === 'MANAGE') {
          response = await window.roofroom
            .manageDesktopWorkspaceConnection({
              workspace_id: workspaceId,
              source_id: sourceId,
              metadata: metadata!,
            });
        } else if (action === 'CONNECT_GOOGLE') {
          response = await window.roofroom
            .connectGoogleDesktopWorkspaceConnection({
              workspace_id: workspaceId,
              source_id: sourceId,
              metadata: metadata!,
            });
        } else {
          response = await window.roofroom
            .reconnectGoogleDesktopWorkspaceConnection({
              workspace_id: workspaceId,
              source_id: sourceId,
              ...(metadata === undefined
                ? {}
                : { metadata }),
            });
        }
      } else if (sourceId === 'google-search-console-query-page') {
        const siteUrl = draft.site_url.trim();
        if (action !== 'RECONNECT_GOOGLE' && siteUrl.length === 0) {
          setMessage('Enter a Site URL before updating this connection.');
          return;
        }
        const metadata = siteUrl.length === 0
          ? undefined
          : { site_url: siteUrl };
        if (action === 'MANAGE') {
          response = await window.roofroom.manageDesktopWorkspaceConnection({
            workspace_id: workspaceId,
            source_id: sourceId,
            metadata: metadata!,
          });
        } else if (action === 'CONNECT_GOOGLE') {
          response = await window.roofroom.connectGoogleDesktopWorkspaceConnection({
            workspace_id: workspaceId,
            source_id: sourceId,
            metadata: metadata!,
          });
        } else {
          response = await window.roofroom.reconnectGoogleDesktopWorkspaceConnection({
            workspace_id: workspaceId,
            source_id: sourceId,
            ...(metadata === undefined ? {} : { metadata }),
          });
        }
      } else {
        const customerId = draft.customer_id.trim();
        const loginCustomerId = draft.login_customer_id.trim();
        if (action !== 'RECONNECT_GOOGLE' && customerId.length === 0) {
          setMessage('Enter a Customer ID before updating this connection.');
          return;
        }
        const metadata = customerId.length === 0
          ? undefined
          : {
            customer_id: customerId,
            ...(loginCustomerId.length === 0
              ? {}
              : { login_customer_id: loginCustomerId }),
          };
        if (action === 'MANAGE') {
          response = await window.roofroom.manageDesktopWorkspaceConnection({
            workspace_id: workspaceId,
            source_id: sourceId,
            metadata: metadata!,
          });
        } else if (action === 'CONNECT_GOOGLE') {
          response = await window.roofroom.connectGoogleDesktopWorkspaceConnection({
            workspace_id: workspaceId,
            source_id: sourceId,
            metadata: metadata!,
          });
        } else {
          response = await window.roofroom.reconnectGoogleDesktopWorkspaceConnection({
            workspace_id: workspaceId,
            source_id: sourceId,
            ...(metadata === undefined ? {} : { metadata }),
          });
        }
      }

      if (response.ok === false) {
        setMessage(
          CONNECTION_ERROR_COPY[response.error.code]
            ?? 'The Workspace connection could not be updated.',
        );
      } else if (response.result.outcome === 'SUCCEEDED_WITH_CLEANUP_WARNING') {
        setMessage(
          'Connection updated, but obsolete credential cleanup needs attention.',
        );
      } else {
        setMessage('Workspace connection updated.');
      }
    } catch {
      setMessage('The Workspace connection could not be updated.');
    } finally {
      try {
        const refreshed = await window.roofroom
          .getDesktopWorkspaceConnections(workspaceId);
        setWorkspaceConnections(refreshed);
      } catch {
        setMessage('Workspace connection state could not be refreshed.');
      }
      setPendingWorkspaceConnectionSource(null);
    }
  };

  const presetEditorSources = getReusableSources(
    presetEditorConfiguration,
  );
  const presetTaskBlockers = getPresetExecutionBlockers(DESKTOP_TASK_CATALOG.flatMap((task) => {
    if (task.task_kind !== 'COLLECTION') return [];
    const configuration = presetEditorSources[task.source_id];
    if (typeof configuration !== 'object' || configuration === null || Array.isArray(configuration)) return [];
    if (configuration.included !== true || configuration.task_id !== task.task_id) return [];
    return [{ task: { task_id: task.task_id, source_id: task.source_id, date_policy: task.date_policy ?? null }, config: configuration as JsonObject }];
  }), presetTaskContext).map((blocker) => `${findDesktopTask(blocker.task_id)?.task_name ?? blocker.task_id}: ${blocker.reason}`);

  // History grouped by the collection that started each Run; Runs without a link are kept apart, never guessed.
  const historyGroups = (() => {
    const names = new Map(presets.map((preset) => [preset.preset_id, preset.preset_name]));
    const groups = new Map<string, { key: string; label: string; runs: typeof runHistory }>();
    for (const run of runHistory) {
      const id = collectionIdOfRun(run);
      const key = id ?? '';
      const label = id === null ? 'Not linked to a collection' : (names.get(id) ?? 'Deleted collection');
      const group = groups.get(key) ?? { key, label, runs: [] };
      group.runs.push(run);
      groups.set(key, group);
    }
    return [...groups.values()];
  })();

  const presetCollectionTasks = DESKTOP_TASK_CATALOG
    .filter((task): task is CollectionDesktopTaskDefinition => task.task_kind === 'COLLECTION');
  const presetIncludedTasks = presetCollectionTasks.filter((task) => isPresetTaskChecked(presetEditorSources, task));
  // The active dataset owns the inline configuration; falls back to the first selected dataset.
  const presetActiveTask = presetIncludedTasks.find((task) => task.task_id === presetFocusedTaskId)
    ?? presetIncludedTasks[0] ?? null;
  const presetActiveBlocker = presetActiveTask === null ? null
    : getPresetTaskBlocker(presetActiveTask, presetEditorSources[presetActiveTask.source_id] as JsonObject, presetTaskContext);
  const presetActiveConfig: JsonObject = presetActiveTask === null
    ? {}
    : (presetEditorSources[presetActiveTask.source_id] as JsonObject);
  const presetConfigOf = (task: CollectionDesktopTaskDefinition) => presetEditorSources[task.source_id] as JsonObject;
  const presetDateTasks = presetIncludedTasks.filter((task) => applyCollectionDateRange(
    task, presetConfigOf(task), presetTaskContext, collectionStart, collectionEnd) !== null);
  const presetKeywordTasks = presetIncludedTasks.filter((task) => (
    applyCollectionKeywords(task, presetConfigOf(task), []).status !== 'NOT_APPLICABLE'));
  const datasetCount = (count: number) => `${String(count)} ${count === 1 ? 'dataset' : 'datasets'}`;
  const applyPresetCollectionDates = () => {
    const skipped = presetIncludedTasks.filter((task) => !presetDateTasks.includes(task)).map((task) => task.task_name);
    for (const task of presetDateTasks) {
      const next = applyCollectionDateRange(task, presetConfigOf(task), presetTaskContext, collectionStart, collectionEnd);
      if (next !== null) replacePresetSource(task.source_id, next);
    }
    setCollectionInputsNote({ preset_id: presetId, text: `Dates ${collectionStart} – ${collectionEnd} applied to ${datasetCount(presetDateTasks.length)}.`
      + (skipped.length > 0 ? ` Unchanged (own window or no dates): ${skipped.join(', ')}.` : '') });
  };
  const applyPresetCollectionKeywords = () => {
    const applied: string[] = [];
    const skipped: string[] = [];
    for (const task of presetKeywordTasks) {
      const result = applyCollectionKeywords(task, presetConfigOf(task), collectionTerms);
      if (result.status === 'APPLIED') {
        replacePresetSource(task.source_id, result.config);
        applied.push(task.task_name);
      } else skipped.push(task.task_name);
    }
    setCollectionInputsNote({ preset_id: presetId, text: `${String(collectionTerms.length)} keywords applied to ${applied.join(', ')}.`
      + (skipped.length > 0 ? ` Not changed (several keyword groups, edit them in the dataset): ${skipped.join(', ')}.` : '') });
  };
  // Per-dataset status in the picker: the named blocker first, otherwise the readiness of the saved dataset.
  // Truthful readiness for a saved collection: the editor's blocker rules applied to its persisted sources.
  // Advanced holds one-off Tasks and Blog v2; both are reached from one destination.
  const advancedTabs = (
    <div className="rr-tabs rr-advanced-tabs" role="tablist" aria-label="Advanced">
      <button type="button" role="tab" aria-selected={view === 'TASKS'} className={view === 'TASKS' ? 'is-active' : ''} onClick={() => navigateTo('TASKS')}>One-off tasks</button>
      <button type="button" role="tab" aria-selected={view === 'BLOG V2'} className={view === 'BLOG V2' ? 'is-active' : ''} onClick={() => navigateTo('BLOG V2')}>Blog v2</button>
    </div>
  );
  const presetSavedReadiness = (preset: (typeof presets)[number]) => {
    const sources = getReusableSources(preset.reusable_configuration);
    const included = DESKTOP_TASK_CATALOG.flatMap((task) => {
      if (task.task_kind !== 'COLLECTION') return [];
      const configuration = sources[task.source_id];
      if (typeof configuration !== 'object' || configuration === null || Array.isArray(configuration)) return [];
      if (configuration.included !== true || configuration.task_id !== task.task_id) return [];
      return [{ task: { task_id: task.task_id, source_id: task.source_id, date_policy: task.date_policy ?? null }, config: configuration as JsonObject }];
    });
    return { included: included.length, blockers: getPresetExecutionBlockers(included, presetTaskContext).length };
  };
  // The most recent Run this collection started, from persisted Run records only.
  const lastRunFor = (presetKey: string) => runHistory
    .filter((run) => collectionIdOfRun(run) === presetKey)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null;

  const presetTaskStatus = (task: CollectionDesktopTaskDefinition) => {
    if (!isPresetTaskChecked(presetEditorSources, task)) return null;
    const config = presetEditorSources[task.source_id] as JsonObject;
    const blocker = getPresetTaskBlocker(task, config, presetTaskContext);
    if (blocker !== null) {
      return <small data-testid={`preset-task-blocker-${task.task_id}`}>Dataset blocked: {blocker}</small>;
    }
    // No blocker means every input this dataset needs is present under the same rules the blocker uses.
    return <small>Dataset ready</small>;
  };

  const renderPresetTaskFields = (task: CollectionDesktopTaskDefinition, config: JsonObject) => {
    const source = task.source_id;
    const connection = presetTaskContext.connections.find((entry) => entry.source_id === source);
    const dateFields = (startKey: string, endKey: string) => (
      <div className="rr-preset-task-dates">
        <label>
          <span>Start date</span>
          <input type="date" aria-label={`${task.task_name} start date`} value={String(config[startKey] ?? '')}
            onChange={(event) => patchPresetSource(source, { [startKey]: event.target.value })} />
        </label>
        <label>
          <span>End date</span>
          <input type="date" aria-label={`${task.task_name} end date`} value={String(config[endKey] ?? '')}
            onChange={(event) => patchPresetSource(source, { [endKey]: event.target.value })} />
        </label>
      </div>
    );
    const modeField = (rollingLabel: string) => (
      <label>
        <span>Date mode</span>
        <select aria-label={`${task.task_name} date mode`}
          value={config.date_mode === 'EXPLICIT' ? 'EXPLICIT' : 'ROLLING'}
          onChange={(event) => replacePresetSource(source, createPresetTaskConfiguration(task, presetTaskContext,
            { ...config, date_mode: event.target.value }))}>
          <option value="ROLLING">{rollingLabel}</option>
          <option value="EXPLICIT">Explicit dates</option>
        </select>
      </label>
    );
    const checkList = (field: string, values: string[], label: string) => {
      const selected = Array.isArray(config[field]) ? (config[field] as unknown[]).map(String) : [];
      return (
        <fieldset>
          <legend>{label}</legend>
          {values.map((value) => (
            <label key={value}>
              <input type="checkbox" aria-label={`${task.task_name} ${label} ${value}`} checked={selected.includes(value)}
                onChange={(event) => patchPresetSource(source, { [field]: event.target.checked
                  ? [...selected, value] : selected.filter((entry) => entry !== value) })} />
              {value}
            </label>
          ))}
        </fieldset>
      );
    };
    const dependency = source === 'google-search-console-query-page'
      ? `Property: ${connection?.site_url ?? 'not connected'}`
      : source.startsWith('google-ads-')
        ? `Account: ${connection?.customer_id ?? 'not connected'}`
        : null;
    const groupIds = Array.isArray(config.query_group_ids) ? config.query_group_ids.map(String) : [];
    const datasets = Array.isArray(config.datasets) ? config.datasets.map(String) : [];

    return (
      <div className="rr-preset-task-fields" data-testid={`preset-task-fields-${task.task_id}`}>
        {dependency !== null && <p>{dependency} · Workspace connection</p>}
        {(task.task_id === 'google-ads-search-terms-period' || task.task_id === 'google-ads-conversion-date-performance')
          && dateFields('requested_date_start', 'requested_date_end')}
        {source === 'google-analytics-4' && dateFields('start_date', 'end_date')}
        {(source === 'google-ads-search-terms' || source === 'google-trends') && modeField(`Rolling (${String(task.date_policy ?? 'default')})`)}
        {(source === 'google-ads-search-terms' || source === 'google-trends') && config.date_mode === 'EXPLICIT'
          && dateFields('requested_date_start', 'requested_date_end')}
        {task.task_id === 'google-ads-action-conversions' && (
          <>
            <label>
              <span>Accepted Conversion Actions artifact ID</span>
              <input aria-label={`${task.task_name} artifact ID`} value={String(config.action_artifact_id ?? '')}
                onChange={(event) => patchPresetSource(source, { action_artifact_id: event.target.value })} />
            </label>
            <label>
              <span>Conversion action resources (one per line; remove blank lines)</span>
              <textarea aria-label={`${task.task_name} resources`}
                value={Array.isArray(config.action_resources) ? config.action_resources.map(String).join('\n') : ''}
                onChange={(event) => patchPresetSource(source, { action_resources: event.target.value.split(/\r?\n/u).map((line) => line.trim()) })} />
            </label>
            {checkList('grains', ['CAMPAIGN', 'AD_GROUP', 'KEYWORD'], 'Grain')}
            {checkList('date_bases', ['INTERACTION_DATE', 'CONVERSION_DATE'], 'Date basis')}
            {modeField('Rolling windows')}
            {config.date_mode === 'EXPLICIT'
              ? dateFields('requested_date_start', 'requested_date_end')
              : checkList('windows', ['W7', 'W30', 'WP30'], 'Reporting window')}
          </>
        )}
        {source === 'google-keyword-planner-csv' && (
          <div>
            <button type="button" disabled={busy} aria-label={`${task.task_name} choose file`}
              onClick={async () => {
                setMessage(null);
                try {
                  const result = await window.roofroom.selectDesktopInputFile({ input_kind: 'KEYWORD_PLANNER_CSV' });
                  if (!result.canceled && result.file_path !== null) patchPresetSource(source, { file_path: result.file_path });
                } catch (error) {
                  setMessage(error instanceof Error ? error.message : 'Keyword Planner CSV could not be selected.');
                }
              }}>
              Choose Keyword Planner CSV
            </button>
            <p>{typeof config.file_path === 'string' && config.file_path.length > 0 ? `File: ${config.file_path}` : 'No file selected'}</p>
          </div>
        )}
        {source === 'google-trends' && trendsQueryGroups.map((group) => (
          <label key={group.query_group_id}>
            <input type="checkbox" checked={groupIds.includes(group.query_group_id)}
              onChange={(event) => patchPresetSource('google-trends', { query_group_ids: event.target.checked
                ? [...groupIds, group.query_group_id] : groupIds.filter((id) => id !== group.query_group_id) })} />
            {group.query_group_id} — {group.query_group_name}
          </label>
        ))}
        {source === 'google-ads-configuration' && GOOGLE_ADS_CONFIGURATION_DATASET_TYPES.map((dataset) => (
          <label key={dataset}>
            <input type="checkbox" checked={datasets.includes(dataset)}
              onChange={(event) => patchPresetSource(source, { datasets: event.target.checked
                ? [...datasets, dataset] : datasets.filter((entry) => entry !== dataset) })} />
            {dataset}
          </label>
        ))}
      </div>
    );
  };

  const presetSavedSources = Object.entries(presetEditorSources).flatMap(([sourceId, configuration]) => {
    if (typeof configuration !== 'object' || configuration === null || Array.isArray(configuration)
      || typeof configuration.included !== 'boolean') return [];
    const represented = DESKTOP_TASK_CATALOG.some(task => task.task_kind === 'COLLECTION'
      && task.source_id === sourceId && task.task_id === configuration.task_id);
    return represented ? [] : [{ sourceId, configuration }];
  });

  const presetIncludedSaved = presetSavedSources.filter(({ configuration }) => configuration.included === true);
  const presetIncludedCount = presetIncludedTasks.length + presetIncludedSaved.length;
  const presetCatalogVisible = presetCatalogOpen || presetIncludedCount === 0;
  const presetCollectionState = presetIncludedCount === 0 ? 'needs datasets'
    : presetTaskBlockers.length === 0 ? 'ready' : 'needs attention';
  const presetRunHint = presetEditorDirty ? 'Save, then Review, to enable Run'
    : presetTaskBlockers.length > 0 ? 'Resolve the blockers, then Review' : 'Review to enable Run';
  const presetCollectionRuns = (runHistory ?? [])
    .filter((run) => collectionIdOfRun(run) === presetId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const presetLastRun = presetCollectionRuns[0] ?? null;
  const setPresetSavedSourceIncluded = (sourceId: string, configuration: JsonObject, included: boolean) => {
    setPresetEditorConfiguration((current) => ({
      ...current,
      sources: { ...getReusableSources(current), [sourceId]: { ...configuration, included } },
    }));
    setPresetEditorDirty(true);
    setPresetReview(null);
  };
  const renderSavedSourceRow = (sourceId: string, configuration: JsonObject) => (
    <label key={sourceId} className="rr-ws-included-row" data-testid={`preset-saved-source-${sourceId}`}>
      <input
        type="checkbox"
        checked={configuration.included === true}
        onChange={(event) => setPresetSavedSourceIncluded(sourceId, configuration, event.target.checked)}
      />
      <span>{draft?.source_cards.find((card) => card.source_id === sourceId)?.source_name ?? sourceId}</span>
      <small>Saved configuration</small>
    </label>
  );
  const presetOrdersSource = presetEditorSources['current-orders-csv'];
  const presetOrdersImportId = typeof presetOrdersSource === 'object' && presetOrdersSource !== null && !Array.isArray(presetOrdersSource)
    && typeof presetOrdersSource.accepted_import_artifact_id === 'string' ? presetOrdersSource.accepted_import_artifact_id : '';
  const blogFinalizePreset = presets.find((preset) => preset.preset_name === 'Blog 6+1 - Manual Review');
  const blogFinalizeGa4 = blogFinalizePreset
    ? getReusableSources(blogFinalizePreset.reusable_configuration)['google-analytics-4']
    : null;
  const blogFinalizeNeedsRepair = typeof blogFinalizeGa4 === 'object'
    && blogFinalizeGa4 !== null
    && !Array.isArray(blogFinalizeGa4)
    && blogFinalizeGa4.included === true
    && Array.isArray(blogFinalizeGa4.datasets)
    && blogFinalizeGa4.datasets.includes('GA4_CONTENT_PERFORMANCE')
    && blogFinalizeGa4.task_id !== 'google-analytics-4';
  const presetKwpSource = presetEditorSources['google-keyword-planner'];

  const presetKwpEnabled =
    typeof presetKwpSource === 'object'
    && presetKwpSource !== null
    && !Array.isArray(presetKwpSource)
    && (presetKwpSource as JsonObject).included === true
    && (presetKwpSource as JsonObject).task_id
      === 'keyword-planner-historical-metrics';

  const presetKwpGroups: JsonObject[] =
    presetKwpEnabled
    && Array.isArray((presetKwpSource as JsonObject).groups)
      ? (presetKwpSource as JsonObject).groups as JsonObject[]
      : [];

  const presetKwpValid = !presetKwpEnabled
    || presetKwpGroups.length === 0
    || parseKeywordPlannerGroups(presetKwpGroups.map((group, index) => ({
      row_id: index + 1,
      group_id: typeof group.group_id === 'string' ? group.group_id : '',
      group_name: typeof group.group_name === 'string' ? group.group_name : '',
      keywords: Array.isArray(group.keywords)
        ? group.keywords.join(', ')
        : '',
    }))) !== null;

  const presetSitemapSource = presetEditorSources['bitkimark-sitemap'];
  const presetSitemapEnabled =
    typeof presetSitemapSource === 'object'
    && presetSitemapSource !== null
    && !Array.isArray(presetSitemapSource)
    && (presetSitemapSource as JsonObject).included === true
    && (presetSitemapSource as JsonObject).task_id === 'bitkimark-sitemap';

  const presetSitemapContexts =
    presetSitemapEnabled
    && Array.isArray((presetSitemapSource as JsonObject).sitemaps)
      ? (presetSitemapSource as JsonObject).sitemaps as JsonObject[]
      : [];

  const presetSitemapUrls = presetSitemapContexts.flatMap((item) =>
    typeof item.requested_url === 'string' ? [item.requested_url] : []);

  const presetSerpApiSource = presetEditorSources.serpapi;

  const presetSerpApiEnabled =
    typeof presetSerpApiSource === 'object'
    && presetSerpApiSource !== null
    && !Array.isArray(presetSerpApiSource)
    && (presetSerpApiSource as JsonObject).included === true
    && (presetSerpApiSource as JsonObject).task_id
      === 'serpapi-serp-snapshot';

  const presetSerpApiQueries: JsonObject[] =
    presetSerpApiEnabled
    && Array.isArray((presetSerpApiSource as JsonObject).queries)
      ? (presetSerpApiSource as JsonObject).queries as JsonObject[]
      : [];

  const presetSerpApiDrafts: SerpApiQueryDraft[] =
    presetSerpApiQueries.map((query, index) => ({
      row_id: index + 1,
      job_key: typeof query.job_key === 'string' ? query.job_key : '',
      query: typeof query.query === 'string' ? query.query : '',
    }));

  const presetSerpApiValid =
    !presetSerpApiEnabled
    || presetSerpApiQueries.length === 0
    || parseSerpApiQueries(presetSerpApiDrafts) !== null;

  const presetIkasConfiguration =
    presetEditorSources['ikas-products'];
  const presetIncludesIkasProducts =
    typeof presetIkasConfiguration === 'object'
    && presetIkasConfiguration !== null
    && !Array.isArray(presetIkasConfiguration)
    && (presetIkasConfiguration as JsonObject).included === true
    && (presetIkasConfiguration as JsonObject).task_id
      === 'ikas-products-import';
  const presetSavedIkasSnapshot = typeof presetIkasConfiguration === 'object' && presetIkasConfiguration !== null
    && !Array.isArray(presetIkasConfiguration) && typeof presetIkasConfiguration.saved_snapshot === 'object'
    && presetIkasConfiguration.saved_snapshot !== null
      ? presetIkasConfiguration.saved_snapshot as unknown as IkasProductsSnapshot : null;

  const workspacePresets = presets.filter((preset) => (
    preset.workspace_id === workspaceId
  ));
  const selectedPreset = workspacePresets.find((preset) => (
    preset.preset_id === presetId
  )) ?? null;

  const ikasSnapshotReady = ikasState?.workspace_id === workspaceId && ikasState.active.status === 'READY';
  const dashboardSourceCards = draft?.source_cards ?? [];
  const dashboardReadyCount = dashboardSourceCards.filter((card) => (
    card.readiness_status === 'READY'
  )).length;
  const dashboardConnectionCount = dashboardSourceCards.filter((card) => (
    card.readiness_status === 'CONNECTION_REQUIRED'
  )).length;
  const dashboardImportCount = dashboardSourceCards.filter((card) => (
    card.readiness_status === 'FILE_REQUIRED'
  )).length;
  const dashboardAttentionCount = dashboardSourceCards.filter((card) => (
    card.readiness_status === 'CONFIGURATION_REQUIRED'
    || card.readiness_status === 'MANUAL_ACTION_REQUIRED'
  )).length;

  const hasUnsavedTaskInputs =
    selectedIkasFile !== null
    || selectedOrdersFile !== null
    || selectedKeywordPlannerCsvFile !== null
    || keywordPlannerGroupDrafts.some((row) => (
      row.group_id.length > 0
      || row.group_name.length > 0
      || row.keywords.length > 0
    ))
    || bitkimarkSitemapUrlsInput
      !== BITKIMARK_VERIFIED_SITEMAP_URLS.join('\n')
    || serpApiQueryDrafts.some((row) => (
      row.job_key.length > 0
      || row.query.length > 0
    ));
  const hasUnsavedRunInputs =
    hasUnsavedTaskInputs || presetSelectedIkasFile !== null;

  const hasUnsavedPresetEdits =
    presetEditorDirty
    || newPresetName.trim().length > 0
    || newPresetTaskIds.length > 0;

  const hasTransientEdits =
    hasUnsavedRunInputs || hasUnsavedPresetEdits;

  const resetTransientEditors = () => {
    setSelectedIkasFile(null);
    setSelectedOrdersFile(null);
    setPresetSelectedIkasFile(null);
    setSelectedOrdersFile(null);
    setSelectedKeywordPlannerCsvFile(null);
    setKeywordPlannerGroupDrafts([{
      row_id: 1,
      group_id: '',
      group_name: '',
      keywords: '',
    }]);
    setBitkimarkSitemapUrlsInput(
      BITKIMARK_VERIFIED_SITEMAP_URLS.join('\n'),
    );
    setSerpApiQueryDrafts([{
      row_id: 1,
      job_key: '',
      query: '',
    }]);
    setNewPresetName('');
    setNewPresetTaskIds([]);
    setPresetEditorDirty(false);
    setPresetReview(null);
  };

  const confirmDiscardTransientEdits = () => (
    hasTransientEdits === false
    || window.confirm(
      hasUnsavedRunInputs && hasUnsavedPresetEdits
        ? 'Discard current Run inputs and unsaved preset edits?'
        : hasUnsavedRunInputs
          ? 'Discard current Run inputs?'
          : 'Discard unsaved preset edits?',
    )
  );

  const navigateTo = (
    nextView: View,
  ) => {
    if (blogV2Dirty && nextView !== view && !window.confirm('Discard unfrozen Blog v2 edits?')) return;
    if (!confirmDiscardTransientEdits()) return;
    setMessage(null);
    homePresetReviewRequestId.current += 1;
    if (hasTransientEdits) {
      resetTransientEditors();
    }
    setSelectedTask(null);
    // History always opens as the list; a Run stays reachable through its collection or the list.
    if (nextView === 'RUNS') setActiveRunState(null);
    setQuickRunReview(null);
    setView(nextView);
  };

  const changeWorkspace = (
    nextWorkspaceId: string,
  ) => {
    if (blogV2Dirty && !window.confirm('Discard unfrozen Blog v2 edits?')) return;
    if (!confirmDiscardTransientEdits()) return;
    homePresetReviewRequestId.current += 1;
    resetTransientEditors();
    workspaceIdRef.current = nextWorkspaceId;
    runDetailRequestId.current += 1;
    setWorkspaceId(nextWorkspaceId);
    setSelectedTask(null);
    setQuickRunReview(null);
    setActiveRunState(null);
    setRunHistory([]);
    setRunHistoryLoadState(null);
    setBusy(false);
    setView('PRESETS');
  };

  const publishedBlogWritingPack =
    blogWritingPackResponse?.ok === true
    && blogWritingPackResponse.result.status === 'PACKAGE_PUBLISHED'
    && blogWritingPackResponse.result.package.run_id === activeRunState?.run.run_id
      ? blogWritingPackResponse.result.package
      : null;

  // inCollection: the Run opened from a collection's Results tab; global History keeps its own back control.
  const renderRunDetail = (inCollection = false) => (
                <section
                  className={inCollection ? 'rr-run-detail rr-run-detail-in-collection' : 'rr-panel'}
                  data-testid="run-detail"
                >
                  <div className="rr-run-detail-bar">
                    <button
                      type="button"
                      className="rr-back-button"
                      onClick={() => {
                        setActiveRunState(null);
                        if (!inCollection) void loadRunHistory(workspaceId);
                      }}
                    >
                      {inCollection ? 'Back to collection Results' : 'Back to Run History'}
                    </button>
                    {inCollection && (
                      <button type="button" className="rr-link-action" onClick={() => navigateTo('RUNS')}>
                        Open in History
                      </button>
                    )}
                  </div>

                  <span
                    className="rr-kicker"
                  >
                    RUN
                  </span>

                  {inCollection ? <h3>Run detail</h3> : <h1>Run Detail</h1>}

                  <h2>
                    {getRunDisplayName(activeRunState.run)}
                  </h2>

                  <p>
                    Run Status: {formatStatus(activeRunState.run.run_status)}
                  </p>

                  <dl className="rr-detail-list rr-run-summary">
                    <div>
                      <dt>Created</dt>
                      <dd>{formatTimestamp(activeRunState.run.created_at)}</dd>
                    </div>
                    <div>
                      <dt>Started</dt>
                      <dd>{formatTimestamp(activeRunState.run.started_at)}</dd>
                    </div>
                    <div>
                      <dt>Completed</dt>
                      <dd>{formatTimestamp(activeRunState.run.completed_at)}</dd>
                    </div>
                  </dl>

                  <details className="rr-technical-details">
                    <summary>Technical identifiers</summary>
                    <code>{activeRunState.run.run_id}</code>
                  </details>

                  <p>
                    {activeRunState.completed_jobs}
                    {' / '}
                    {activeRunState.jobs.length}
                    {' completed · '}
                    {activeRunState.failed_jobs}
                    {' failed'}
                  </p>

                  <section className="rr-run-monitoring" data-testid="run-monitoring">
                    {(() => {
                      const monitoring = summarizeRunMonitoring(activeRunState.jobs);
                      return (
                        <>
                          <p>Configured Jobs: {monitoring.configured_jobs} · Executed: {monitoring.executed_jobs} · Not executed: {monitoring.not_executed_jobs}</p>
                          <p>Completed: {monitoring.completed_jobs} · Failed: {monitoring.failed_jobs} · Manual action: {monitoring.manual_action_jobs}</p>
                          <p>Validation: {Object.entries(monitoring.validation_counts).map(([status, count]) => `${formatStatus(status)} ${count}`).join(' · ') || 'none yet'}</p>
                          <p>Accepted artifacts: {monitoring.artifact_count}</p>
                        </>
                      );
                    })()}
                  </section>

                  <h2>
                    Jobs
                  </h2>

                  <div>
                    {activeRunState.jobs.map(
                      (job) => (
                        <article
                          key={job.job_id}
                          className="rr-run-job"
                        >
                          <h3>{getJobDisplayName(job)}</h3>

                          <strong>
                            {job.job_key}
                          </strong>

                          <p>
                            Source: {job.source_id}
                          </p>

                          <p>
                            Execution: {formatStatus(job.execution_status)}
                          </p>

                          <p>
                            Validation: {formatStatus(job.validation_status)}
                          </p>

                          {getJobBlockerReason(job, activeRunState.job_attempts
                            ?.filter((attempt) => attempt.job_id === job.job_id)
                            .slice(-1)[0]?.error_code ?? null) !== null && (
                            <p className="rr-field-error" data-testid={`job-blocker-${job.job_id}`}>
                              Blocked: {getJobBlockerReason(job, activeRunState.job_attempts
                                ?.filter((attempt) => attempt.job_id === job.job_id)
                                .slice(-1)[0]?.error_code ?? null)}
                            </p>
                          )}

                          <p>
                            Attempts: {job.attempt_count}
                          </p>

                          {activeRunState.job_attempts
                            ?.filter((attempt) => attempt.job_id === job.job_id)
                            .slice(-1)
                            .map((attempt) => attempt.error_code === null
                              ? null
                              : (
                                <p key={`${attempt.job_id}-${attempt.attempt_number}`}>
                                  Error: {attempt.error_code}
                                </p>
                              ))}

                          <p>
                            Started: {formatTimestamp(job.started_at)}
                          </p>

                          <p>
                            Completed: {formatTimestamp(job.completed_at)}
                          </p>

                          <details className="rr-technical-details">
                            <summary>Job identifier</summary>
                            <code>{job.job_id}</code>
                          </details>

                          {job.accepted_artifact_id !== null
                            && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void openAcceptedEvidence(job.job_id)}
                              >
                                Open Accepted Evidence
                              </button>
                            )}
                        </article>
                      ),
                    )}
                  </div>

                  {
                    activeRunState.can_resume
                      === true
                    && (
                      <button
                        type="button"
                        className="rr-primary-action"
                        disabled={
                          busy
                        }
                        onClick={
                          () =>
                            void resumeActiveRun()
                        }
                      >
                        Resume Run
                      </button>
                    )
                  }

                  {
                    activeRunState.run.run_status === 'MANUAL_ACTION_REQUIRED'
                    && (
                      <button
                        type="button"
                        className="rr-primary-action"
                        disabled={
                          busy
                        }
                        onClick={
                          () =>
                            void continueActiveRun()
                        }
                      >
                        Continue Run
                      </button>
                    )
                  }

                  {
                    activeRunState.can_retry
                      === true
                    && (
                      <button
                        type="button"
                        className="rr-primary-action"
                        disabled={
                          busy
                        }
                        onClick={
                          () =>
                            void retryActiveRun()
                        }
                      >
                        Retry Failed
                      </button>
                    )
                  }

                  {
                    activeRunState.can_cancel
                      === true
                    && (
                      <button
                        type="button"
                        className="rr-primary-action"
                        disabled={
                          busy
                        }
                        onClick={
                          () =>
                            void cancelActiveRun()
                        }
                      >
                        Cancel Run
                      </button>
                    )
                  }

                  {
                    (
                      activeRunState.run.run_status === 'COMPLETED'
                      || activeRunState.run.run_status === 'COMPLETED_WITH_WARNINGS'
                      || activeRunState.run.run_status === 'FAILED'
                      || activeRunState.run.run_status === 'CANCELLED'
                    )
                    && taskPackageCollectionIntent !== null
                    && taskPackageCollectionRunId === activeRunState.run.run_id
                    && (
                      <button
                        type="button"
                        className="rr-primary-action"
                        disabled={busy}
                        onClick={() => void reviewTaskPackageAgain()}
                      >
                        Review Kampanya Gelişim Again
                      </button>
                    )
                  }

                  {
                    (
                      activeRunState.can_export ?? (activeRunState.run.run_status === 'COMPLETED'
                      || activeRunState.run.run_status === 'COMPLETED_WITH_WARNINGS'
                      || activeRunState.run.run_status === 'FAILED'
                      || activeRunState.run.run_status === 'CANCELLED')
                    )
                    && (
                      <div
                        className="rr-task-detail-actions"
                      >
                        {activeRunState.run.run_status === 'RETRY_REQUIRED'
                          && <p>Partial evidence export · Collection incomplete</p>}
                        <button
                          type="button"
                          className="rr-primary-action"
                          disabled={
                            busy
                          }
                          onClick={
                            () =>
                              void exportActiveRun(
                                'ALL',
                              )
                          }
                        >
                          Export All
                        </button>

                        <button
                          type="button"
                          disabled={
                            busy
                          }
                          onClick={
                            () =>
                              void exportActiveRun(
                                'SUCCESSFUL_ONLY',
                              )
                          }
                        >
                          Export Successful Only
                        </button>
                        {['COMPLETED', 'COMPLETED_WITH_WARNINGS', 'FAILED', 'CANCELLED'].includes(activeRunState.run.run_status) && <button
                          type="button"
                          disabled={busy}
                          onClick={() => void buildBlogWritingPack()}
                        >
                          Build Blog Writing Pack
                        </button>}
                      </div>
                    )
                  }

                  {blogWritingPackResponse?.ok === false
                    && <p>Blog Writing Pack: {formatStatus(blogWritingPackResponse.error.code)}</p>}

                  {blogWritingPackResponse?.ok === true
                    && blogWritingPackResponse.result.status === 'NOT_READY'
                    && blogWritingPackResponse.result.run_id === activeRunState.run.run_id
                    && (
                      <div>
                        <p>Blog Writing Pack: NOT READY</p>
                        <p>Missing: {blogWritingPackResponse.result.missing_datasets.join(', ')}</p>
                      </div>
                    )}

                  {publishedBlogWritingPack !== null
                    && (
                      <div>
                        <p>Blog Writing Pack: {publishedBlogWritingPack.coverage_status}</p>
                        <p>Package: {publishedBlogWritingPack.package_id}</p>
                        <p>Present: {publishedBlogWritingPack.present_datasets.join(', ') || 'None'}</p>
                        <p>No Data: {publishedBlogWritingPack.no_data_datasets.join(', ') || 'None'}</p>
                        <p>Incomplete: {publishedBlogWritingPack.incomplete_datasets.join(', ') || 'None'}</p>
                        <p>Missing: {publishedBlogWritingPack.missing_datasets.join(', ') || 'None'}</p>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void actOnBlogWritingPack(
                            'OPEN',
                            publishedBlogWritingPack.package_id,
                          )}
                        >
                          Open Blog Writing Pack
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void actOnBlogWritingPack(
                            'REVEAL',
                            publishedBlogWritingPack.package_id,
                          )}
                        >
                          Reveal Blog Writing Pack
                        </button>
                      </div>
                    )}

                  {exportResult !== null
                    && exportResult.run_id === activeRunState.run.run_id
                    && (
                      <div role="status" aria-live="polite">
                        <p>Export completed</p>
                        <p><strong>{exportResult.raw_file_count === undefined
                          ? 'Raw evidence file count unavailable for this export'
                          : `Raw evidence files: ${exportResult.raw_file_count}`}</strong></p>
                        <p>Normalized dataset files: {exportResult.normalized_file_count ?? exportResult.dataset_count}</p>
                        <p>
                          Failed or cancelled jobs: {exportResult.failed_count}
                          {exportResult.unavailable_evidence_count !== undefined
                            && ` · Jobs without raw evidence: ${exportResult.unavailable_evidence_count}`}
                        </p>
                        {(exportResult.normalization_unavailable_count ?? 0) > 0
                          && <p>Normalized representations unavailable: {exportResult.normalization_unavailable_count}</p>}
                        {((exportResult.no_data_file_count ?? 0) + (exportResult.low_data_file_count ?? 0)) > 0
                          && <p>Accepted NO_DATA files: {exportResult.no_data_file_count ?? 0} · Accepted LOW_DATA files: {exportResult.low_data_file_count ?? 0}</p>}
                        <p>{exportResult.collection_status === 'INCOMPLETE'
                          ? 'Collection incomplete'
                          : exportResult.collection_status === 'COMPLETE_WITH_WARNINGS'
                            ? 'Collection completed with warnings'
                            : exportResult.collection_status === 'COMPLETE'
                              ? 'Collection complete'
                              : 'Collection status unavailable for this export'}</p>
                        <p>Export destination: <code>{exportResult.export_directory}</code></p>
                      </div>
                    )}
                </section>
  );

  return (
    <main
      className="rr-shell"
    >
      <aside
        className="rr-sidebar"
      >
        <div
          className="rr-brand"
        >
          <span
            className="rr-logo"
          >
            RR
          </span>

          <span>
            <strong>
              RoofRoom
            </strong>

            <small>
              Data Collector
            </small>
          </span>
        </div>

        <nav
          aria-label="Main navigation"
        >
          {NAV_ITEMS.map(
            (item) => (
              <button
                key={item}
                type="button"
                className={
                  view === item || item === 'TASKS' && view === 'BLOG V2'
                    ? 'active'
                    : ''
                }
                onClick={
                  () => navigateTo(item)
                }
              >
                {NAV_LABELS[item]}
              </button>
            ),
          )}
        </nav>
      </aside>

      <section
        className="rr-main"
      >
        <header
          className="rr-context"
        >
          <div>
            <span
              className="rr-kicker"
            >
              ROOFROOM OPERATIONS
            </span>

            <strong>
              Data Collection Console
            </strong>
          </div>

          <div
            className="rr-context-right"
          >
            <label>
              <span>
                Workspace
              </span>

              <select
                aria-label="Active Workspace"
                value={
                  workspaceId
                }
                onChange={
                  (event) => changeWorkspace(event.target.value)
                }
              >
                {workspaceView
                  ?.workspaces
                  .map(
                    (
                      workspace,
                    ) => (
                      <option
                        key={
                          workspace
                            .workspace_id
                        }
                        value={
                          workspace
                            .workspace_id
                        }
                      >
                        {
                          workspace
                            .workspace_name
                        }
                      </option>
                    ),
                  )}
              </select>
            </label>

            <span
              className="rr-system"
            >
              {systemReady === null
                ? '● SYSTEM CHECKING'
                : systemReady
                  ? '● SYSTEM READY'
                  : '● SYSTEM NOT READY'}
            </span>

            {version && (
              <code>
                v{version}
              </code>
            )}
          </div>
        </header>

        <div
          className="rr-content"
        >
          {workspaceId && typeof window.roofroom.ikasProductsSnapshot === 'function'
            && (view === 'WORKSPACE' || view === 'BLOG V2' || selectedTask?.task_kind === 'COLLECTION' && selectedTask.source_id === 'ikas-products')
            && <IkasProductsSnapshotPanel key={workspaceId} workspaceId={workspaceId}
              refreshKey={`${activeRunState?.run.run_id ?? ''}:${activeRunState?.run.run_status ?? ''}`} onChange={active => {
              if (workspaceIdRef.current !== workspaceId) return;
              setIkasState({ workspace_id: workspaceId, active });
              const snapshot = active.status === 'READY' ? active.snapshot : null;
              setDraft(current => current?.workspace_id === workspaceId ? { ...current,
                source_cards: current.source_cards.map(card => card.source_id !== 'ikas-products' ? card : { ...card,
                  readiness_status: snapshot ? 'READY' : active.status === 'INVALID' ? 'CONFIGURATION_REQUIRED' : 'FILE_REQUIRED',
                  active_import: snapshot ?? undefined, freshness_status: snapshot ? 'ON_DEMAND' : 'IMPORT_NEEDED',
                  last_successful_at: snapshot?.imported_at ?? null, next_due_at: null,
                  configuration_summary: snapshot ? ikasSnapshotLabel(snapshot) : 'No verified active Products import.',
                }),
              } : current);
              setPresetReview(null); setQuickRunReview(null);
            }} />}
          {message && (
            <p
              className="rr-alert"
            >
              {message}
            </p>
          )}

          {view === 'BLOG V2' && advancedTabs}
          {view === 'BLOG V2' && workspaceId !== '' && <BlogWritingPackV2View
            key={workspaceId} workspace_id={workspaceId} onDirtyChange={setBlogV2Dirty}
          />}

          {selectedTask?.task_kind === 'TASK_PACKAGE'
            && taskPackageReview === null
            && publishedTaskPackage === null
            && (
              <section className="rr-task-detail">
                <button
                  type="button"
                  className="rr-back-button"
                  onClick={() => navigateTo('TASKS')}
                >
                  Back to Tasks
                </button>

                <header className="rr-task-detail-head">
                  <div>
                    <span className="rr-kicker">TASK PACKAGE</span>
                    <h1>{selectedTask.task_name}</h1>
                    <p>{selectedTask.description}</p>
                  </div>
                  <span className="rr-status rr-status-ready">LOCAL REVIEW</span>
                </header>

                <section className="rr-panel rr-detail-panel">
                  <span className="rr-kicker">PACKAGE SCOPE</span>
                  <h2>Default Configuration</h2>
                  <p>{selectedTask.default_summary}</p>
                  <p>Review uses local accepted evidence only.</p>
                </section>

                <div className="rr-task-detail-actions">
                  <button
                    type="button"
                    className="rr-primary-action"
                    disabled={busy}
                    onClick={() => void loadTaskPackageReview(selectedTask)}
                  >
                    Review Package
                  </button>
                </div>
              </section>
            )}

          {selectedTask?.task_kind === 'TASK_PACKAGE'
            && taskPackageReview !== null
            && (
              <section className="rr-review-page" data-testid="task-package-review">
                <button
                  type="button"
                  className="rr-back-button"
                  onClick={() => setTaskPackageReview(null)}
                >
                  Back to Task
                </button>

                <header className="rr-task-detail-head">
                  <div>
                    <span className="rr-kicker">LOCAL PACKAGE REVIEW</span>
                    <h1>{selectedTask.task_name} Review</h1>
                    <p>
                      Current window: {taskPackageReview.current_window.start}
                      {' → '}
                      {taskPackageReview.current_window.end}
                    </p>
                    <p>
                      Google Ads readiness:{' '}
                      {formatStatus(
                        taskPackageReview.requirements
                          .find((requirement) => requirement.status === 'BLOCKED')
                          ?.reason_codes[0]
                          ?? 'READY',
                      )}
                    </p>
                  </div>
                  <span className={`rr-status rr-status-${taskPackageReview.status.toLowerCase()}`}>
                    {formatStatus(taskPackageReview.status)}
                  </span>
                </header>

                <div className="rr-detail-sections rr-task-package-requirements">
                  {taskPackageReview.requirements.map((requirement) => (
                    <article className="rr-panel rr-detail-panel" key={requirement.requirement_id}>
                      <span className="rr-kicker">{requirement.dataset_type}</span>
                      <h2>{formatStatus(requirement.status)}</h2>
                      {requirement.status === 'NO_DATA' && (
                        <p>Provider-accepted no data for the exact window.</p>
                      )}
                      {requirement.status === 'COLLECT_REQUIRED' && (
                        <p>Accepted evidence is missing for this exact requirement.</p>
                      )}
                      {requirement.reason_codes.length > 0 && (
                        <p>Reason: {requirement.reason_codes.map(formatStatus).join(', ')}</p>
                      )}
                    </article>
                  ))}
                </div>

                {taskPackageReview.status === 'INITIAL_BASELINE' && (
                  <p>No prior comparison exists; this package contains CURRENT evidence only.</p>
                )}

                {taskPackageReview.status === 'COMPARISON'
                  && taskPackageReview.previous_window !== undefined
                  && (
                    <div className="rr-panel rr-detail-panel">
                      <p>
                        Previous window: {taskPackageReview.previous_window.start}
                        {' → '}
                        {taskPackageReview.previous_window.end}
                      </p>
                      <p>Gap days: {taskPackageReview.gap_days}</p>
                    </div>
                  )}

                <div className="rr-task-detail-actions">
                  {taskPackageReview.collection_run_id !== null && (
                    <button
                      type="button"
                      className="rr-primary-action"
                      disabled={busy}
                      onClick={() => void openTaskPackageCollectionRun()}
                    >
                      Open Collection Run
                    </button>
                  )}
                  {taskPackageReview.status === 'EXISTING_PACKAGE'
                    && taskPackageReview.existing_package_id !== undefined
                    && (
                      <button
                        type="button"
                        className="rr-primary-action"
                        disabled={busy}
                        onClick={() => void openTaskPackage(taskPackageReview.existing_package_id as string)}
                      >
                        Open Workbook
                      </button>
                    )}
                  {taskPackageReview.status === 'NOT_READY'
                    && taskPackageReview.can_start
                    && (
                      <button
                        type="button"
                        className="rr-primary-action"
                        disabled={busy}
                        onClick={() => void startSelectedTaskPackage()}
                      >
                        Start Collection
                      </button>
                    )}
                  {(taskPackageReview.status === 'INITIAL_BASELINE'
                    || taskPackageReview.status === 'COMPARISON')
                    && taskPackageReview.can_start
                    && (
                      <button
                        type="button"
                        className="rr-primary-action"
                        disabled={busy}
                        onClick={() => void startSelectedTaskPackage()}
                      >
                        Assemble Package
                      </button>
                    )}
                </div>
              </section>
            )}

          {selectedTask?.task_kind === 'TASK_PACKAGE'
            && publishedTaskPackage !== null
            && (
              <section className="rr-review-page">
                <span className="rr-kicker">TASK PACKAGE</span>
                <h1>Package Published</h1>
                <p>Package ID: {publishedTaskPackage.package_id}</p>
                <p>Package kind: {formatStatus(publishedTaskPackage.package_kind)}</p>
                <p>
                  Current window: {publishedTaskPackage.current_window.start}
                  {' → '}
                  {publishedTaskPackage.current_window.end}
                </p>
                <button
                  type="button"
                  className="rr-primary-action"
                  disabled={busy}
                  onClick={() => void openTaskPackage(publishedTaskPackage.package_id)}
                >
                  Open Workbook
                </button>
              </section>
            )}

          {selectedTask
            && selectedTask.task_kind === 'COLLECTION'
            && quickRunReview === null
            && (() => {
            const readiness =
              readinessBySource.get(
                selectedTask.source_id,
              )
              ?? 'NOT_YET_AVAILABLE';

            const readinessReason =
              readinessReasonBySource.get(
                selectedTask.source_id,
              )
              ?? null;

            const readinessRemediation =
              readinessRemediationBySource.get(
                selectedTask.source_id,
              )
              ?? null;

            const freshness =
              freshnessBySource.get(selectedTask.source_id)
              ?? 'UNKNOWN';

            const effectiveReadiness =
              selectedTask.source_id === 'current-orders-csv' && buildCurrentTaskSourceConfiguration(selectedTask) !== null ? 'READY'
                : selectedTask.source_id === 'ikas-products'
              && selectedIkasFile !== null
                ? 'READY'
                : selectedTask.source_id
                    === 'google-keyword-planner-csv'
                  && selectedKeywordPlannerCsvFile !== null
                  ? 'READY'
                  : selectedTask.source_id
                      === 'bitkimark-sitemap'
                    && parseBitkimarkSitemapUrls(
                      bitkimarkSitemapUrlsInput,
                    ) !== null
                    ? 'READY'
                    : readiness;

            const hasReviewableQuickRunConfiguration =
              (selectedTask.task_id === 'google-ads-action-conversions' && buildCurrentTaskSourceConfiguration(selectedTask) !== null) ||
              (selectedTask.task_id === 'google-ads-search-terms-period' && buildCurrentTaskSourceConfiguration(selectedTask) !== null) ||
              (selectedTask.source_id === 'current-orders-csv' && buildCurrentTaskSourceConfiguration(selectedTask) !== null) ||
              (selectedTask.source_id === 'google-ads-configuration' && buildCurrentTaskSourceConfiguration(selectedTask) !== null) ||
              isGoogleAdsSixReportsTask(selectedTask.task_id)
              || (
                selectedTask.task_id === 'gsc-query-current-previous-28-days'
              )
              || (
                selectedTask.source_id === 'ikas-products'
                && (selectedIkasFile !== null || ikasSnapshotReady)
              )
              || (
                selectedTask.source_id
                  === 'google-keyword-planner-csv'
                && selectedKeywordPlannerCsvFile !== null
              )
              || (
                selectedTask.source_id
                  === 'bitkimark-sitemap'
                && parseBitkimarkSitemapUrls(
                  bitkimarkSitemapUrlsInput,
                ) !== null
              )
              || (
                (
                  selectedTask.source_id
                    === 'google-trends'
                )
                && buildCurrentTaskSourceConfiguration(selectedTask) !== null
              )
              || (selectedTask.source_id === 'google-search-console-query-page'
                && buildCurrentTaskSourceConfiguration(selectedTask) !== null)
              || (selectedTask.source_id === 'google-ads-search-terms'
                && buildCurrentTaskSourceConfiguration(selectedTask) !== null)
              || (
                selectedTask.source_id
                  === 'google-analytics-4'
                && isValidAbsoluteDateRange(
                  ga4StartDate,
                  ga4EndDate,
                )
              )
              || (
                selectedTask.task_id === 'google-ads-conversion-date-performance'
                && isValidAbsoluteDateRange(conversionDateStart, conversionDateEnd)
              )
              || (
                selectedTask.source_id
                  === 'google-keyword-planner'
                && parseKeywordPlannerGroups(
                  keywordPlannerGroupDrafts,
                ) !== null
              )
              || (
                selectedTask.source_id === 'serpapi'
                && parseSerpApiQueries(serpApiQueryDrafts) !== null
              );

            const keywordPlannerGroupIds = keywordPlannerGroupDrafts
              .map((row) => row.group_id.trim())
              .filter((groupId) => groupId.length > 0);
            const hasDuplicateKeywordPlannerGroupIds =
              new Set(keywordPlannerGroupIds).size
              !== keywordPlannerGroupIds.length;
            const selectedBitkimarkSitemapUrls = new Set(
              bitkimarkSitemapUrlsInput.split(/\r?\n/u),
            );
            const preparedKeywordPlannerGroups = parseKeywordPlannerGroups(
              keywordPlannerGroupDrafts,
            );
            const preparedSerpApiQueries = parseSerpApiQueries(
              serpApiQueryDrafts,
            );
            const recentTaskRuns = runHistory
              .filter((run) => runIncludesTask(run, selectedTask))
              .slice(0, 5);

            const canReview =
              effectiveReadiness === 'READY'
              && hasReviewableQuickRunConfiguration;

            return (
              <section
                className="rr-task-detail"
              >
                <button
                  type="button"
                  className="rr-back-button"
                  onClick={() => navigateTo('TASKS')}
                >
                  Back to Tasks
                </button>

                <header
                  className="rr-task-detail-head"
                >
                  <div>
                    <span
                      className="rr-kicker"
                    >
                      DATASET TASK
                    </span>

                    <h1>
                      {selectedTask.task_name}
                    </h1>

                    <p>
                      {selectedTask.description}
                    </p>
                  </div>

                  <span
                    className={
                      `rr-status rr-status-${effectiveReadiness.toLowerCase()}`
                    }
                  >
                    {effectiveReadiness.replaceAll(
                      '_',
                      ' ',
                    )}
                  </span>
                </header>

                <div
                  className="rr-detail-sections"
                >
                  <section
                    className="rr-panel rr-detail-panel"
                  >
                    <span
                      className="rr-kicker"
                    >
                      SYSTEM STATE
                    </span>

                    <h2>
                      Readiness
                    </h2>

                    <dl
                      className="rr-detail-list"
                    >
                      <div>
                        <dt>
                          Status
                        </dt>
                        <dd>
                          {effectiveReadiness.replaceAll(
                            '_',
                            ' ',
                          )}
                        </dd>
                      </div>

                      <div>
                        <dt>
                          Source
                        </dt>
                        <dd>
                          {selectedTask.source_id}
                        </dd>
                      </div>

                      <div>
                        <dt>
                          Freshness
                        </dt>
                        <dd>
                          {freshness.replaceAll('_', ' ')}
                        </dd>
                      </div>
                    </dl>
                  </section>

                  <section
                    className="rr-panel rr-detail-panel"
                  >
                    <span
                      className="rr-kicker"
                    >
                      WORKSPACE DEFAULT
                    </span>

                    <h2>
                      Default Configuration
                    </h2>

                    <p>
                      {selectedTask.default_summary}
                    </p>

                    {selectedTask.task_id === 'google-ads-search-terms-period' && (
                      <>
                        <label>Requested start (inclusive)
                          <input type="date" aria-label="Search Terms period start" value={searchTermsPeriodStart}
                            onChange={e => { setSearchTermsPeriodStart(e.target.value); setQuickRunReview(null); }} />
                        </label>
                        <label>Requested end (inclusive)
                          <input type="date" aria-label="Search Terms period end" value={searchTermsPeriodEnd}
                            onChange={e => { setSearchTermsPeriodEnd(e.target.value); setQuickRunReview(null); }} />
                        </label>
                      </>
                    )}

                    {selectedTask.task_id === 'google-ads-action-conversions' && (
                      <>
                        <label>Action reporting customer account
                          <select aria-label="Action reporting customer account" value={actionCustomerId}
                            onChange={e => { setActionCustomerId(e.target.value); setQuickRunReview(null); }}>
                            <option value="">Select an account</option>
                            {workspaceConnections.filter(c => c.source_id === 'google-ads-search-reporting' && c.customer_id)
                              .map(c => <option key={c.source_id} value={c.customer_id ?? ''}>{c.customer_id}</option>)}
                          </select>
                        </label>
                        <label>Accepted Conversion Actions artifact ID
                          <input aria-label="Accepted Conversion Actions artifact ID" value={actionArtifactId}
                            onChange={e => { setActionArtifactId(e.target.value); setQuickRunReview(null); }} />
                        </label>
                        <label>Conversion action resources (one per line)
                          <textarea aria-label="Conversion action resources" value={actionResourcesInput}
                            onChange={e => { setActionResourcesInput(e.target.value); setQuickRunReview(null); }} />
                        </label>
                        <label>Reporting period
                          <select aria-label="Action reporting period" value={actionDateMode}
                            onChange={e => { setActionDateMode(e.target.value as 'ROLLING' | 'EXPLICIT'); setQuickRunReview(null); }}>
                            <option value="ROLLING">Rolling windows through yesterday</option>
                            <option value="EXPLICIT">Explicit inclusive dates</option>
                          </select>
                        </label>
                        {actionDateMode === 'EXPLICIT' && (
                          <>
                            <label>Requested start (inclusive)
                              <input type="date" aria-label="Action requested start" value={actionPeriodStart}
                                onChange={e => { setActionPeriodStart(e.target.value); setQuickRunReview(null); }} />
                            </label>
                            <label>Requested end (inclusive)
                              <input type="date" aria-label="Action requested end" value={actionPeriodEnd}
                                onChange={e => { setActionPeriodEnd(e.target.value); setQuickRunReview(null); }} />
                            </label>
                          </>
                        )}
                        {[
                          { label: 'Grains', values: ['CAMPAIGN', 'AD_GROUP', 'KEYWORD'], selected: actionGrains, set: setActionGrains },
                          ...(actionDateMode === 'EXPLICIT' ? [] : [{ label: 'Reporting windows', values: ['W7', 'W30', 'WP30'], selected: actionWindows, set: setActionWindows }]),
                          { label: 'Date bases', values: ['INTERACTION_DATE', 'CONVERSION_DATE'], selected: actionDateBases, set: setActionDateBases },
                        ].map(group => <fieldset key={group.label}>
                          <legend>{group.label}</legend>
                          {group.values.map(value => <label key={value}>
                            <input type="checkbox" checked={group.selected.includes(value)} onChange={e => {
                              const checked = e.target.checked;
                              group.set(current => checked ? [...current, value] : current.filter(v => v !== value));
                              setQuickRunReview(null);
                            }} />{value}
                          </label>)}
                        </fieldset>)}
                        <p>Uses existing accepted evidence without recollecting configuration. W7 and W30 end yesterday in the advertiser timezone; WP30 is the preceding 30 days.</p>
                        <p>Native PURCHASE categories do not establish confirmed commercial purchases. Every action remains separate.</p>
                      </>
                    )}

                    {selectedTask.source_id === 'google-ads-configuration' && (
                      <>
                        <label>
                          Configuration customer account
                          <select aria-label="Configuration customer account" value={adsCustomerId}
                            onChange={(event) => { setAdsCustomerId(event.target.value); setQuickRunReview(null); }}>
                            <option value="">Select an account</option>
                            {workspaceConnections.filter((connection) => connection.source_id === 'google-ads-configuration' && connection.customer_id)
                              .map((connection) => <option key={connection.source_id} value={connection.customer_id ?? ''}>{connection.customer_id}</option>)}
                          </select>
                        </label>
                        <fieldset>
                          <legend>Google Ads Configuration datasets</legend>
                          {GOOGLE_ADS_CONFIGURATION_DATASET_TYPES.map((dataset) => (
                            <label key={dataset}>
                              <input type="checkbox" checked={configurationDatasets.includes(dataset)}
                                onChange={(event) => {
                                  setConfigurationDatasets((current) => event.target.checked
                                    ? [...current, dataset] : current.filter((value) => value !== dataset));
                                  setQuickRunReview(null);
                                }} />
                              {dataset}
                            </label>
                          ))}
                          <p>{configurationDatasets.length} datasets selected · current snapshots, no date window.</p>
                        </fieldset>
                      </>
                    )}

                    {selectedTask.source_id === 'google-search-console-query-page' && (
                      <>
                        <label>
                          GSC Query × Page property
                          <select aria-label="GSC Query × Page property" value={gscSiteUrl}
                            onChange={(event) => { setGscSiteUrl(event.target.value); setQuickRunReview(null); }}>
                            <option value="">Select a property</option>
                            {workspaceConnections.filter((connection) => connection.source_id === 'google-search-console-query-page' && connection.site_url)
                              .map((connection) => <option key={connection.source_id} value={connection.site_url ?? ''}>{connection.site_url}</option>)}
                          </select>
                        </label>
                        <p>Date scope: {selectedTask.date_policy?.replaceAll('_', ' ')}</p>
                      </>
                    )}

                    {selectedTask.source_id === 'google-search-console-query-page' && (
                      <p>Selected property: {gscSiteUrl || 'Unselected'}</p>
                    )}
                {selectedTask.source_id === 'google-ads-search-terms' && (
                      <>
                        <p>Scope: SEARCH campaigns · search_term_view</p>
                        <p>Dataset: SEARCH_TERMS</p>
                        <label>
                          Search Terms customer account
                          <select aria-label="Search Terms customer account" value={adsCustomerId}
                            onChange={(event) => { setAdsCustomerId(event.target.value); setQuickRunReview(null); }}>
                            <option value="">Select an account</option>
                            {workspaceConnections.filter((connection) => connection.source_id === 'google-ads-search-terms' && connection.customer_id)
                              .map((connection) => <option key={connection.source_id} value={connection.customer_id ?? ''}>{connection.customer_id}</option>)}
                          </select>
                        </label>
                        <label>
                          Date window
                          <select aria-label="Search Terms date mode" value={adsDateMode}
                            onChange={(event) => { setAdsDateMode(event.target.value as 'ROLLING' | 'EXPLICIT'); setQuickRunReview(null); }}>
                            <option value="ROLLING">Rolling task window through yesterday</option>
                            <option value="EXPLICIT">Explicit inclusive dates</option>
                          </select>
                        </label>
                        {adsDateMode === 'EXPLICIT' && (
                          <>
                            <label>Requested start (inclusive)
                              <input type="date" aria-label="Search Terms requested start" value={adsStart}
                                onChange={(event) => { setAdsStart(event.target.value); setQuickRunReview(null); }} />
                            </label>
                            <label>Requested end (inclusive)
                              <input type="date" aria-label="Search Terms requested end" value={adsEnd}
                                onChange={(event) => { setAdsEnd(event.target.value); setQuickRunReview(null); }} />
                            </label>
                          </>
                        )}
                      </>
                    )}

                    {selectedTask.source_id === 'google-trends' && (
                      <fieldset className="rr-config-fieldset">
                        <legend>Google Trends Scope</legend>
                        <p>Choose existing comparison groups. Search terms remain bound to the configured group.</p>
                        {trendsQueryGroups.map((group) => (
                          <label key={group.query_group_id}>
                            <input type="checkbox" checked={trendsSelectedIds.includes(group.query_group_id)}
                              onChange={(event) => {
                                setTrendsSelectedIds((ids) => event.target.checked
                                  ? [...ids, group.query_group_id] : ids.filter((id) => id !== group.query_group_id));
                                setQuickRunReview(null);
                              }} />
                            {group.query_group_id} — {group.query_group_name}
                            <span>{' · '}{group.queries.join(' · ')}</span>
                          </label>
                        ))}
                        <label>
                          Date window
                          <select aria-label="Trends date mode" value={trendsDateMode}
                            onChange={(event) => { setTrendsDateMode(event.target.value as 'ROLLING' | 'EXPLICIT'); setQuickRunReview(null); }}>
                            <option value="ROLLING">Rolling 24 months through yesterday</option>
                            <option value="EXPLICIT">Explicit dates</option>
                          </select>
                        </label>
                        {trendsDateMode === 'EXPLICIT' && (
                          <>
                            <label>Requested start
                              <input type="date" aria-label="Trends requested start" value={trendsStart}
                                onChange={(event) => { setTrendsStart(event.target.value); setQuickRunReview(null); }} />
                            </label>
                            <label>Requested end
                              <input type="date" aria-label="Trends requested end" value={trendsEnd}
                                onChange={(event) => { setTrendsEnd(event.target.value); setQuickRunReview(null); }} />
                            </label>
                          </>
                        )}
                        <p>Türkiye · All Categories · Web Search · Search Term</p>
                      </fieldset>
                    )}

                    {selectedTask.task_id === 'google-ads-conversion-date-performance' && (
                      <>
                        <p>Conversion-date metrics assign conversions to the date they occurred; standard conversion metrics remain separate.</p>
                        <p>Datasets: Campaign Performance · Ad Group Performance · Keyword Performance.</p>
                        <p>Account: {workspaceConnections.find((connection) => connection.source_id === 'google-ads-search-reporting')?.customer_id ?? 'Connect Google Ads in Workspace'}</p>
                      </>
                    )}

                    {selectedTask.source_id === 'google-keyword-planner'
                      && preparedKeywordPlannerGroups !== null
                      && (
                        <p>
                          Prepared input: {preparedKeywordPlannerGroups.length} groups
                          {' · '}
                          {preparedKeywordPlannerGroups.reduce(
                            (count, group) => count + group.keywords.length,
                            0,
                          )}
                          {' keywords'}
                        </p>
                      )}

                    {selectedTask.source_id === 'bitkimark-sitemap' && (
                      <p>
                        Requests prepared: {selectedBitkimarkSitemapUrls.size}
                        {' · verified allowlist only'}
                      </p>
                    )}

                    {selectedTask.source_id === 'serpapi'
                      && preparedSerpApiQueries !== null
                      && (
                        <>
                          <p>
                            Requests prepared: {preparedSerpApiQueries.length}
                            {' · 1 provider request per query'}
                          </p>
                          <p>Result scope: Google · Turkey · Turkish · Desktop · 10 organic</p>
                        </>
                      )}
                  </section>

                  <section
                    className="rr-panel rr-detail-panel"
                  >
                    <span
                      className="rr-kicker"
                    >
                      PROVIDER INPUT
                    </span>

                    <h2>
                      Input / Connection
                    </h2>

                    {selectedTask.source_id === 'current-orders-csv'
                      ? (
                        <div className="rr-file-input">
                          <p>Select an already-anonymized orders CSV. The original file is retained without order analysis.</p>
                          <div className="rr-input-actions">
                            <button type="button" className="rr-secondary-action" onClick={() => void selectOrdersCsvFile()}>
                              {selectedOrdersFile ? 'Replace Orders CSV' : 'Select Orders CSV'}
                            </button>
                            {selectedOrdersFile && <button type="button" className="rr-secondary-action" onClick={() => setSelectedOrdersFile(null)}>Remove Orders CSV</button>}
                          </div>
                          {selectedOrdersFile && <p>{selectedOrdersFile.file_name} · CSV · {formatFileSize(selectedOrdersFile.file_size_bytes)}</p>}
                          {renderOrdersImportSelect(selectedOrdersImport, (artifactId) => { setSelectedOrdersImport(artifactId); setSelectedOrdersFile(null); })}
                        </div>
                      )
                      : selectedTask.source_id === 'ikas-products'
                      ? (
                        <div
                          className="rr-file-input"
                        >
                          <p>
                            Import a Products XLSX to create or explicitly replace the active Workspace snapshot.
                          </p>
                          <p>
                            An active accepted import is reused without selecting a file. A replacement becomes active only after successful acceptance; original Run provenance is preserved.
                          </p>

                          <div className="rr-input-actions">
                            <button
                              type="button"
                              className="rr-secondary-action"
                              onClick={() => void selectIkasProductsFile()}
                            >
                              {selectedIkasFile === null
                                ? 'Select Products XLSX'
                                : 'Replace Products XLSX'}
                            </button>

                            {selectedIkasFile && (
                              <button
                                type="button"
                                className="rr-secondary-action"
                                onClick={() => setSelectedIkasFile(null)}
                              >
                                Remove Products XLSX
                              </button>
                            )}
                          </div>

                          {selectedIkasFile && (
                            <div
                              className="rr-selected-file"
                            >
                              <strong>
                                {selectedIkasFile.file_name}
                              </strong>

                              <span>
                                {selectedIkasFile.file_type}
                                {' · '}
                                {formatFileSize(selectedIkasFile.file_size_bytes)}
                              </span>

                              <code>
                                {selectedIkasFile.file_path}
                              </code>
                            </div>
                          )}
                        </div>
                      )
                      : selectedTask.source_id
                          === 'google-analytics-4'
                        ? (
                          <div
                            className="rr-structured-editor"
                          >
                            <label className="rr-field">
                              <span>
                                GA4 start date
                              </span>
                              <input
                                aria-label="GA4 start date"
                                type="text"
                                value={ga4StartDate}
                                placeholder="YYYY-MM-DD"
                                onChange={(event) => {
                                  setGa4StartDate(
                                    event.target.value,
                                  );
                                }}
                              />
                            </label>

                            <label className="rr-field">
                              <span>
                                GA4 end date
                              </span>
                              <input
                                aria-label="GA4 end date"
                                type="text"
                                value={ga4EndDate}
                                placeholder="YYYY-MM-DD"
                                onChange={(event) => {
                                  setGa4EndDate(
                                    event.target.value,
                                  );
                                }}
                              />
                            </label>
                          </div>
                        )
                      : selectedTask.task_id === 'google-ads-conversion-date-performance'
                        ? (
                          <div className="rr-structured-editor">
                            <p>The connected Google Ads account is resolved during Review.</p>
                            <label className="rr-field">
                              <span>Conversion-Date start date</span>
                              <input aria-label="Conversion-Date start date" type="text"
                                value={conversionDateStart} placeholder="YYYY-MM-DD"
                                onChange={(event) => setConversionDateStart(event.target.value)} />
                            </label>
                            <label className="rr-field">
                              <span>Conversion-Date end date</span>
                              <input aria-label="Conversion-Date end date" type="text"
                                value={conversionDateEnd} placeholder="YYYY-MM-DD"
                                onChange={(event) => setConversionDateEnd(event.target.value)} />
                            </label>
                          </div>
                        )
                      : selectedTask.source_id
                          === 'google-keyword-planner-csv'
                        ? (
                          <div
                            className="rr-file-input"
                          >
                            <p>
                              A current Keyword Stats CSV export is required for this fallback task.
                            </p>

                            <div className="rr-input-actions">
                              <button
                                type="button"
                                className="rr-secondary-action"
                                onClick={() => void selectKeywordPlannerCsvFile()}
                              >
                                {selectedKeywordPlannerCsvFile === null
                                  ? 'Select Keyword Stats CSV'
                                  : 'Replace Keyword Stats CSV'}
                              </button>

                              {selectedKeywordPlannerCsvFile && (
                                <button
                                  type="button"
                                  className="rr-secondary-action"
                                  onClick={() => setSelectedKeywordPlannerCsvFile(null)}
                                >
                                  Remove Keyword Stats CSV
                                </button>
                              )}
                            </div>

                            {selectedKeywordPlannerCsvFile && (
                              <div
                                className="rr-selected-file"
                              >
                                <strong>
                                  {selectedKeywordPlannerCsvFile.file_name}
                                </strong>

                                <span>
                                  {selectedKeywordPlannerCsvFile.file_type}
                                  {' · '}
                                  {formatFileSize(selectedKeywordPlannerCsvFile.file_size_bytes)}
                                </span>

                                <code>
                                  {selectedKeywordPlannerCsvFile.file_path}
                                </code>
                              </div>
                            )}
                          </div>
                        )
                      : selectedTask.source_id
                          === 'bitkimark-sitemap'
                        ? (
                          <div
                            className="rr-file-input"
                          >
                            <p>
                              One reviewed request is made for each selected evidence-backed sitemap URL. No discovered link is crawled automatically.
                            </p>

                            <strong>
                              {selectedBitkimarkSitemapUrls.size}
                              {' of '}
                              {BITKIMARK_VERIFIED_SITEMAP_URLS.length}
                              {' sitemap URLs selected'}
                            </strong>

                            <div className="rr-checkbox-list">
                              {BITKIMARK_VERIFIED_SITEMAP_URLS.map((url, index) => (
                                <label key={url}>
                                  <input
                                    type="checkbox"
                                    checked={selectedBitkimarkSitemapUrls.has(url)}
                                    disabled={index === 0}
                                    onChange={(event) => setBitkimarkSitemapSelected(
                                      url,
                                      event.target.checked,
                                    )}
                                  />
                                  <span>{url}</span>
                                </label>
                              ))}
                            </div>
                          </div>
                        )
                      : selectedTask.source_id
                          === 'google-keyword-planner'
                        ? (
                          <div
                            className="rr-file-input"
                          >
                            <p>
                              Define explicit named groups. Separate keywords with commas.
                            </p>
                            <p>Upload Keywords CSV populates an API request group only; it does not import Google Ads metrics.</p>

                            <div className="rr-input-actions">
                              <button
                                type="button"
                                className="rr-secondary-action"
                                disabled={busy}
                                onClick={() => void selectKeywordListCsvFile()}
                              >
                                Upload Keywords CSV
                              </button>
                              <button
                                type="button"
                                className="rr-primary-action"
                                disabled={busy || !workspaceId
                                  || parseKeywordPlannerGroups(keywordPlannerGroupDrafts) === null}
                                onClick={() => void saveKeywordPlannerGroups()}
                              >
                                Save Changes
                              </button>
                            </div>
                            {keywordPlannerImported && (
                              <p data-testid="keyword-list-import-count">
                                Imported {keywordPlannerImported.keyword_count} keywords from {keywordPlannerImported.file_name}.
                              </p>
                            )}

                            <div className="rr-structured-editor">
                              {keywordPlannerGroupDrafts.map((row, index) => (
                                <fieldset key={row.row_id}>
                                  <legend>Keyword group {index + 1}</legend>
                                  <label>
                                    <span>Group ID</span>
                                    <input
                                      aria-label={`Keyword group ${index + 1} ID`}
                                      value={row.group_id}
                                      onChange={(event) => updateKeywordPlannerGroupDraft(
                                        row.row_id,
                                        'group_id',
                                        event.target.value,
                                      )}
                                    />
                                  </label>
                                  <label>
                                    <span>Group name</span>
                                    <input
                                      aria-label={`Keyword group ${index + 1} name`}
                                      value={row.group_name}
                                      onChange={(event) => updateKeywordPlannerGroupDraft(
                                        row.row_id,
                                        'group_name',
                                        event.target.value,
                                      )}
                                    />
                                  </label>
                                  <label>
                                    <span>Keywords</span>
                                    <textarea
                                      aria-label={`Keyword group ${index + 1} keywords`}
                                      value={row.keywords}
                                      onChange={(event) => updateKeywordPlannerGroupDraft(
                                        row.row_id,
                                        'keywords',
                                        event.target.value,
                                      )}
                                    />
                                  </label>
                                  {keywordPlannerGroupDrafts.length > 1 && (
                                    <button
                                      type="button"
                                      className="rr-secondary-action"
                                      onClick={() => removeKeywordPlannerGroupDraft(row.row_id)}
                                    >
                                      Remove keyword group {index + 1}
                                    </button>
                                  )}
                                </fieldset>
                              ))}
                            </div>

                            {hasDuplicateKeywordPlannerGroupIds && (
                              <p className="rr-field-error">Group IDs must be unique.</p>
                            )}

                            <button
                              type="button"
                              className="rr-secondary-action"
                              onClick={addKeywordPlannerGroupDraft}
                            >
                              Add keyword group
                            </button>
                          </div>
                        )
                      : selectedTask.source_id === 'serpapi'
                        ? (
                          <div className="rr-file-input" data-testid="serpapi-bulk-input">
                            <p>Enter SERP queries in one go. Each query becomes one SERP snapshot Job.</p>
                            <BulkTermsInput
                              label="SERP queries"
                              noun="query"
                              terms={serpApiQueryDrafts.map((row) => row.query).filter((query) => query.trim().length > 0)}
                              onChange={setSerpApiQueryTerms}
                              disabled={busy}
                            />
                            {preparedSerpApiQueries !== null && (
                              <details className="rr-ws-details">
                                <summary>Query IDs</summary>
                                <ul>{preparedSerpApiQueries.map((query) => <li key={query.job_key}><code>{query.job_key}</code> · {query.query}</li>)}</ul>
                              </details>
                            )}
                          </div>
                        )
                      : (
                        <p>
                          Provider input and connection state are managed through the source-neutral collection boundary.
                        </p>
                      )}
                  </section>

                  <section
                    className="rr-panel rr-detail-panel"
                  >
                    <span
                      className="rr-kicker"
                    >
                      HISTORY
                    </span>

                    <h2>
                      Recent Runs
                    </h2>

                    <div
                      className="rr-operational-list"
                      data-testid="task-recent-runs"
                    >
                      {recentTaskRuns.length === 0
                        ? <p>No persisted runs for this task yet.</p>
                        : recentTaskRuns.map((run) => {
                            const state = taskRecentRunStates[run.run_id];
                            const acceptedValidationCount = state?.jobs.filter((job) => (
                              job.validation_status === 'VALID'
                              || job.validation_status === 'LOW_DATA'
                              || job.validation_status === 'NO_DATA'
                            )).length ?? 0;
                            const attentionValidationCount = state === undefined
                              ? 0
                              : state.jobs.length - acceptedValidationCount;

                            return (
                              <article key={run.run_id}>
                                <strong>{formatStatus(run.run_status)}</strong>
                                <span>Created: {formatTimestamp(run.created_at)}</span>
                                {state && (
                                  <span>
                                    Validation: {acceptedValidationCount} valid
                                    {' · '}
                                    {attentionValidationCount} needs attention
                                  </span>
                                )}
                                <button
                                  type="button"
                                  className="rr-secondary-action"
                                  disabled={busy}
                                  onClick={() => {
                                    setSelectedTask(null);
                                    setView('RUNS');
                                    void openHistoryRun(run.run_id);
                                  }}
                                >
                                  Open Run
                                </button>
                              </article>
                            );
                          })}
                    </div>
                  </section>
                </div>

                <div
                  className="rr-task-detail-actions"
                >
                  {!canReview && (
                    <p>
                      {effectiveReadiness !== 'READY'
                        ? readinessReason
                          ?? 'Resolve the current readiness requirement before reviewing a Quick Run.'
                        : 'Complete the task-specific Quick Run configuration before Review.'}
                    </p>
                  )}


                  {canReview
                    || effectiveReadiness === 'READY'
                    || readinessRemediation === null
                    ? null
                    : (
                      <button
                        type="button"
                        className="rr-secondary-action"
                        onClick={() => void followReadinessRemediation(
                          readinessRemediation,
                        )}
                      >
                        {readinessRemediation.label}
                      </button>
                    )}

                  <button
                    type="button"
                    className="rr-primary-action"
                    disabled={
                      !canReview
                      || busy
                    }
                    onClick={
                      () =>
                        void reviewSelectedTaskQuickRun()
                    }
                  >
                    Review Quick Run
                  </button>
                </div>
              </section>
            );
          })()}

          {selectedTask
            && selectedTask.task_kind === 'COLLECTION'
            && quickRunReview !== null
            && (
              <section
                className="rr-review-page"
              >
                <button
                  type="button"
                  className="rr-back-button"
                  onClick={
                    () =>
                      setQuickRunReview(
                        null,
                      )
                  }
                >
                  Back to Task
                </button>

                <header
                  className="rr-task-detail-head"
                >
                  <div>
                    <span
                      className="rr-kicker"
                    >
                      QUICK RUN
                    </span>

                    <h1>
                      Review Quick Run
                    </h1>

                    <p>
                      Confirm the exact Run input before any provider execution begins.
                    </p>
                  </div>

                  <span
                    className={
                      (quickRunReview.review.can_start || isIkasReuseOnlyReview(quickRunReview.review))
                        ? 'rr-status rr-status-ready'
                        : 'rr-status rr-status-file_required'
                    }
                  >
                    {
                      (quickRunReview.review.can_start || isIkasReuseOnlyReview(quickRunReview.review))
                        ? 'READY'
                        : 'BLOCKED'
                    }
                  </span>
                </header>
                {isIkasReuseOnlyReview(quickRunReview.review) && <p>
                  The active Products import is READY. No new acquisition or Run is needed. Select a new XLSX only to replace it.
                </p>}


                <div
                  className="rr-detail-sections"
                >
                  <section
                    className="rr-panel rr-detail-panel"
                  >
                    <span
                      className="rr-kicker"
                    >
                      TASK
                    </span>

                    <h2>
                      {selectedTask.task_name}
                    </h2>

                    <dl
                      className="rr-detail-list"
                    >
                      <div>
                        <dt>
                          Workspace
                        </dt>
                        <dd>
                          {
                            quickRunReview
                              .review
                              .workspace
                              .workspace_name
                          }
                        </dd>
                      </div>

                      <div>
                        <dt>
                          Jobs
                        </dt>
                        <dd>
                          {
                            quickRunReview
                              .review
                              .job_count
                          }
                        </dd>
                      </div>

                      <div>
                        <dt>
                          Readiness
                        </dt>
                        <dd>
                          {
                            quickRunReview
                              .review
                              .can_start || isIkasReuseOnlyReview(quickRunReview.review)
                              ? 'READY'
                              : 'BLOCKED'
                          }
                        </dd>
                      </div>
                    </dl>
                    <ReviewedAcceptedImports review={quickRunReview.review} />
                  </section>

                  <section
                    className="rr-panel rr-detail-panel"
                  >
                    <span
                      className="rr-kicker"
                    >
                      EXACT INPUT
                    </span>

                    <h2>
                      Input / Connection
                    </h2>

                    {
                      selectedTask.source_id === 'current-orders-csv'
                        ? <p>{selectedOrdersFile?.file_name ?? selectedOrdersImport}</p>
                        : selectedTask.source_id === 'ikas-products'
                      && selectedIkasFile !== null
                        ? (
                          <div
                            className="rr-selected-file"
                          >
                            <strong>
                              {selectedIkasFile.file_name}
                            </strong>

                            <code>
                              {selectedIkasFile.file_path}
                            </code>
                          </div>
                        )
                        : selectedTask.source_id
                            === 'google-keyword-planner-csv'
                          && selectedKeywordPlannerCsvFile !== null
                          ? (
                            <div
                              className="rr-selected-file"
                            >
                              <strong>
                                {selectedKeywordPlannerCsvFile.file_name}
                              </strong>

                              <code>
                                {selectedKeywordPlannerCsvFile.file_path}
                              </code>
                            </div>
                          )
                        : (selectedTask.source_id === 'google-ads-search-terms' || selectedTask.source_id === 'google-ads-configuration')
                          ? (
                            <div>
                              {getPresetReviewedScopes(quickRunReview.review).map((scope) => (
                                <div key={scope.sourceId}>
                                  {scope.details.map((detail) => <p key={detail}>{detail}</p>)}
                                </div>
                              ))}
                              {selectedTask.source_id === 'google-ads-search-terms' && <p>Requested dates are inclusive.</p>}
                            </div>
                          )
                        : (
                          <p>
                            Configuration is captured in the reviewed Run draft.
                          </p>
                        )
                    }
                  </section>
                </div>

                {selectedTask.source_id === 'google-ads-search-terms' && (
                  <p>Selected account: {String((((quickRunReview.review.reviewed_draft?.resolved_configuration.sources as JsonObject | undefined)?.['google-ads-search-terms']) as JsonObject | undefined)?.customer_id ?? 'Unavailable')}</p>
                )}

                {selectedTask.task_id === 'google-ads-action-conversions' && (() => {
                  const source = (quickRunReview.review.reviewed_draft?.resolved_configuration.sources as JsonObject | undefined)?.['google-ads-search-reporting'] as JsonObject | undefined;
                  const proof = source?.action_metadata_evidence as JsonObject | undefined;
                  return <section aria-label="Action-specific conversion scope" className="rr-panel rr-detail-panel">
                    <h2>Action-specific conversion scope</h2>
                    <p>{quickRunReview.review.included_sources.length} source · {quickRunReview.review.job_count} Jobs</p>
                    <p>Customer: {String(source?.customer_id ?? 'Unavailable')} · Timezone: {String(source?.time_zone ?? 'Unavailable')}</p>
                    <p>{String(source?.interpretation ?? 'Accepted evidence required before Start.')}</p>
                    {Array.isArray(proof?.rows) && proof.rows.map((item, index) => {
                      const row = item as JsonObject;
                      return <p key={index}>{String(row.conversion_action_resource_name)} · {String(row.conversion_action_name)} · {String(row.conversion_action_category)} · Owner: {String(row.owner_customer ?? 'Not returned')}</p>;
                    })}
                    {Array.isArray(source?.jobs) && source.jobs.map((item, index) => {
                      const job = item as JsonObject;
                      const query = (source.review_queries as JsonObject[] | undefined)?.[index]?.query;
                      return <details key={index}>
                        <summary>{String(job.dataset_type)} · {String(job.window_id)} · {String(job.date_basis)} · {String(job.requested_date_start)} → {String(job.requested_date_end)}</summary>
                        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{String(query ?? '')}</pre>
                      </details>;
                    })}
                  </section>;
                })()}
                {isGoogleAdsSixReportsTask(selectedTask.task_id) && (() => {
                  const source = (quickRunReview.review.reviewed_draft?.resolved_configuration.sources as JsonObject | undefined)?.['google-ads-search-reporting'] as JsonObject | undefined;
                  if (!source) return null;
                  return <section className="rr-panel rr-detail-panel" aria-label="Six SEARCH reports scope">
                    <h2>{`Six SEARCH Reports — ${GOOGLE_ADS_SIX_REPORTS_WINDOWS[selectedTask.task_id]?.window_label ?? 'W30'}`}</h2>
                    <p>Source: google-ads-search-reporting · Schema v2 · SEARCH only</p>
                    <p>Account: {String(source.customer_id)} · Advertiser timezone: {String(source.time_zone)}</p>
                    <p>Dates: {String(source.requested_date_start)} → {String(source.requested_date_end)} (inclusive)</p>
                    <p>Account and calendar verified from ACCEPTED metadata. A changed advertiser day requires a new Review.</p>
                    {(source.review_queries as JsonObject[]).map(query => <details key={String(query.job_key)}>
                      <summary>{String(query.job_key)} — native query</summary><pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{String(query.query)}</pre>
                    </details>)}
                  </section>;
                })()}

                {selectedTask.task_id === 'google-ads-conversion-date-performance' && (
                  <section className="rr-panel rr-detail-panel">
                    <span className="rr-kicker">CONVERSION-DATE SCOPE</span>
                    <h2>Google Ads — Conversion-Date Performance</h2>
                    <p>Datasets: Campaign Performance · Ad Group Performance · Keyword Performance.</p>
                    <p>Schema v3 acquisition is explicit for these three datasets. Standard conversion metrics remain separate.</p>
                    <p>Account: {String((((quickRunReview.review.reviewed_draft?.resolved_configuration.sources as JsonObject | undefined)?.['google-ads-search-reporting']) as JsonObject | undefined)?.customer_id ?? 'Unavailable')}</p>
                    <p>Planning: {quickRunReview.review.can_start ? 'Complete' : 'Blocked'}</p>
                  </section>
                )}

                {selectedTask.source_id === 'google-analytics-4' && (() => {
                  const source = (quickRunReview.review.reviewed_draft?.resolved_configuration.sources as JsonObject | undefined)?.['google-analytics-4'] as JsonObject | undefined;
                  if (typeof source?.start_date !== 'string' || typeof source.end_date !== 'string') return null;
                  return (
                    <section className="rr-panel rr-detail-panel">
                      <h2>GA4 Date Range</h2>
                      <p>Start date: {source.start_date}</p>
                      <p>End date: {source.end_date}</p>
                    </section>
                  );
                })()}

                {[GSC_FINALITY_DISCOVERY_TASK, GSC_FINALIZED_REPORTS_TASK].includes(selectedTask.task_id) && (() => {
                  const sources = quickRunReview.review.reviewed_draft?.resolved_configuration.sources as JsonObject | undefined;
                  const page = sources?.['google-search-console-query-page'] as JsonObject | undefined;
                  const ranges = page?.date_ranges as JsonObject[] | undefined;
                  const proof = page?.finality_evidence as JsonObject | undefined;
                  return <section className="rr-panel rr-detail-panel" aria-label="GSC finalized scope">
                    <h2>{selectedTask.task_id === GSC_FINALITY_DISCOVERY_TASK ? 'GSC Finality Discovery' : 'Finalized GSC — Two Current Jobs'}</h2>
                    <p>Property: {String(page?.site_url ?? gscSiteUrl)}</p>
                    <p>Calendar: America/Los_Angeles · Search: web · Country: TUR</p>
                    {ranges?.map(range => <p key={String(range.job_key)}>{String(range.requested_date_start)} → {String(range.requested_date_end)}</p>)}
                    {proof && <><p>Provider incomplete boundary: {String(proof.first_incomplete_date)}</p>
                      <p>Boundary received: {String(proof.response_received_at)}</p><p>Evidence artifact: {String(proof.artifact_id)}</p></>}
                    {selectedTask.task_id === GSC_FINALIZED_REPORTS_TASK && <><p>gsc-query-current-28 · google-search-console-query</p>
                      <p>gsc-query-page-current-28-days · google-search-console-query-page</p>
                      <p>No previous-period Job. Provider query/page row limits remain; missing rows are not zero.</p></>}
                  </section>;
                })()}

                {selectedTask.task_id === 'gsc-query-current-previous-28-days' && (() => {
                  const source = (quickRunReview.review.reviewed_draft?.resolved_configuration.sources as JsonObject | undefined)?.['google-search-console-query'] as JsonObject | undefined;
                  const ranges = source?.date_ranges;
                  if (!Array.isArray(ranges) || ranges.length !== 2) return null;
                  const [current, previous] = ranges as JsonObject[];
                  return (
                    <section className="rr-panel rr-detail-panel">
                      <h2>Exact GSC Query Windows</h2>
                      <p>Current: {String(current.requested_date_start)} → {String(current.requested_date_end)}</p>
                      <p>Previous: {String(previous.requested_date_start)} → {String(previous.requested_date_end)}</p>
                    </section>
                  );
                })()}

                {(() => {
                  const summaries =
                    getReviewedDateSummaries(
                      quickRunReview.review,
                    );

                  return summaries.length === 0
                    ? null
                    : (
                      <section
                        className="rr-panel rr-detail-panel"
                      >
                        <span
                          className="rr-kicker"
                        >
                          RESOLVED RUN WINDOW
                        </span>

                        <h2>
                          Exact Dates
                        </h2>

                        <p>
                          {
                            [
                              'Reference date: ',
                              summaries[0].referenceDate,
                            ].join('')
                          }
                        </p>

                        {summaries.map((summary) => (
                          <p key={summary.groupId ?? 'shared'}>
                            {summary.groupId ?? 'Resolved range'}: {summary.start} → {summary.end}
                          </p>
                        ))}
                      </section>
                    );
                })()}

                {(() => {
                  const summary =
                    getReviewedGoogleTrendsSummary(
                      quickRunReview.review,
                    );

                  return summary === null
                    ? null
                    : (
                      <section
                        className={
                          'rr-panel rr-detail-panel'
                        }
                      >
                        <span
                          className={
                            'rr-kicker'
                          }
                        >
                          COMPARISON CONTEXT
                        </span>

                        <h2>
                          Google Trends Scope
                        </h2>

                        <p>
                          {
                            [
                              'Configured groups: ',
                              String(
                                summary.groupIds.length,
                              ),
                            ].join('')
                          }
                        </p>

                        <p>
                          {
                            [
                              'Query groups: ',
                              summary.groupIds.join(
                                ', ',
                              ),
                            ].join('')
                          }
                        </p>

                        {summary.groups.map((group) => (
                          <p key={group.id}>{group.id}: {group.queries.join(' · ')}</p>
                        ))}
                        <p>
                          Fixed scope: Türkiye · All Categories · Web Search · Search Term
                        </p>
                      </section>
                    );
                })()}

                {(() => {
                  const scope =
                    getReviewedKeywordPlannerScope(
                      quickRunReview.review,
                    );

                  return scope === null
                    ? null
                    : (
                      <section
                        className="rr-panel rr-detail-panel"
                      >
                        <span
                          className="rr-kicker"
                        >
                          REQUESTED KEYWORDS
                        </span>

                        <h2>
                          Keyword Planner Groups
                        </h2>

                        <p>Customer: …{scope.customerId.slice(-4)}</p>
                        <p>Dataset: {scope.datasetType}</p>
                        <p>Keyword groups: {scope.groups.length}</p>
                        <p>
                          Historical scope: {scope.groups[0]?.requested_date_start}
                          {' → '}
                          {scope.groups[0]?.requested_date_end}
                        </p>

                        {scope.groups.map(
                          (group) => (
                            <div key={group.group_id}>
                              <p>{group.group_id} — {group.group_name}</p>
                              <p>Keywords: {JSON.stringify(group.keywords)}</p>
                              <p>
                                Historical dates: {group.requested_date_start}
                                {' → '}
                                {group.requested_date_end}
                              </p>
                              <p>{group.group_id} targeting: {group.country_code === 'TR' ? 'Turkey (TR)' : group.country_code} · {group.language_code === 'tr' ? 'Turkish (tr)' : group.language_code} · {group.keyword_plan_network === 'GOOGLE_SEARCH' ? 'Google Search (GOOGLE_SEARCH)' : group.keyword_plan_network}</p>
                            </div>
                          ),
                        )}
                      </section>
                    );
                })()}

                {(() => {
                  const sitemaps =
                    getReviewedBitkimarkSitemaps(
                      quickRunReview.review,
                    );

                  return sitemaps === null
                    ? null
                    : (
                      <section
                        className="rr-panel rr-detail-panel"
                      >
                        <span
                          className="rr-kicker"
                        >
                          REQUESTED HTTP/XML
                        </span>

                        <h2>
                          Bitkimark Sitemaps
                        </h2>

                        <p>
                          Sitemap URLs: {sitemaps.length}
                        </p>

                        {sitemaps.map(
                          (sitemap) => (
                            <p
                              key={sitemap.requested_url}
                            >
                              {sitemap.requested_url}
                            </p>
                          ),
                        )}
                      </section>
                    );
                })()}

                {(() => {
                  const queries = getReviewedSerpApiQueries(quickRunReview.review);
                  return queries === null
                    ? null
                    : (
                      <section className="rr-panel rr-detail-panel">
                        <span className="rr-kicker">
                          ON-DEMAND BATCH
                        </span>

                        <h2>
                          SerpApi Queries
                        </h2>

                        <p>
                          SERP queries: {queries.length}
                        </p>

                        {queries.map((query) => (
                          <p key={query.job_key}>
                            {query.job_key}: {query.query}
                          </p>
                        ))}

                        <p>
                          Fixed scope: Google · Turkey · Turkish · Desktop · First page · 10 organic
                        </p>
                      </section>
                    );
                })()}

                {
                  quickRunReview
                    .review
                    .blocking_sources
                    .length > 0
                  && (
                    <p
                      className="rr-alert"
                    >
                      Blocking sources:
                      {' '}
                      {
                        quickRunReview
                          .review
                          .blocking_sources
                          .join(', ')
                      }
                    </p>
                  )
                }

                {Boolean(quickRunReview.review.planning_blocking_sources?.length) && (
                  <p className="rr-alert">
                    Planning blocked: {quickRunReview.review.planning_blocking_sources.join(', ')}
                  </p>
                )}
                {quickRunReview.review.planning_blocking_reasons?.map((reason) => (
                  <p className="rr-alert" key={reason}>{reason}</p>
                ))}

                <div
                  className="rr-task-detail-actions"
                >
                  <p>
                    Provider execution has not started.
                  </p>

                  <button
                    type="button"
                    className="rr-primary-action"
                    disabled={
                      quickRunReview.review.can_start === false
                      || quickRunReview.review.reviewed_draft === null
                      || busy
                    }
                    onClick={
                      () =>
                        void startReviewedQuickRun()
                    }
                  >
                    Start Run
                  </button>
                </div>
              </section>
            )}


          {!selectedTask
            && view ===
            'TASKS'
            && (
              <>
                {advancedTabs}
                <div
                  className="rr-page-head"
                >
                  <div>
                    <span
                      className="rr-kicker"
                    >
                      TASK CATALOG
                    </span>

                    <h1>
                      Tasks
                    </h1>

                    <p>
                      Every dataset is an independent collection task.
                    </p>
                  </div>
                </div>

                {
                  renderTaskCatalog()
                }
              </>
            )}

          {!selectedTask && view === 'RUNS' && activeRunState !== null && renderRunDetail()}

          {!selectedTask
            && view === 'RUNS'
            && activeRunState === null
            && (
              <section className="rr-panel" data-testid="history">
                <span className="rr-kicker">HISTORY</span>
                <h1>History</h1>
                <p>Every Run, grouped by the collection that started it. Open a Run to see its results and export.</p>
                {runHistory.length === 0 ? (
                  <p>No persisted Runs yet.</p>
                ) : (
                  historyGroups.map((group) => (
                    <section key={group.key || 'unlinked'} className="rr-history-group" data-testid="history-group">
                      <h2>{group.label} <small>{group.runs.length} Runs</small></h2>
                      <div className="rr-operational-list">
                        {group.runs.map((run) => (
                          <article key={run.run_id}>
                            <button
                              type="button"
                              className="rr-run-history-action"
                              disabled={busy}
                              onClick={() => void openHistoryRun(run.run_id)}
                            >
                              <strong>{getRunDisplayName(run)}</strong>
                              <span>{formatStatus(run.run_status)}</span>
                              <small>{run.run_id}</small>
                            </button>
                            <p>Created: {formatTimestamp(run.created_at)}</p>
                            <p>Sources: {run.selected_sources.join(', ')}</p>
                          </article>
                        ))}
                      </div>
                    </section>
                  ))
                )}
              </section>
            )}

          {!selectedTask
            && view ===
            'PRESETS'
            && (
              <>
                <div className="rr-page-head">
                  <div>
                    <span className="rr-kicker">COLLECTIONS</span>
                    <h1>Collections</h1>
                    <p>Configure a collection's datasets, review it, run it, then export from its Results tab.</p>
                  </div>
                  <div className="rr-readiness-strip" data-testid="readiness-strip">
                    <button type="button" onClick={() => navigateTo('TASKS')}>
                      <strong>{dashboardReadyCount}</strong> ready
                    </button>
                    <button type="button" onClick={() => navigateTo('WORKSPACE')}>
                      <strong>{dashboardConnectionCount}</strong> need connection
                    </button>
                    <button type="button" onClick={() => navigateTo('TASKS')}>
                      <strong>{dashboardImportCount}</strong> need import
                    </button>
                    <button type="button" onClick={() => navigateTo('TASKS')}>
                      <strong>{dashboardAttentionCount}</strong> need attention
                    </button>
                  </div>
                </div>

                <div className="rr-collections-layout">
                <aside className="rr-collection-list" data-testid="collection-strip">
                  <div className="rr-collection-list-head">
                    <input
                      type="search"
                      aria-label="Search collections"
                      placeholder="Search collections"
                      value={presetSearch}
                      onChange={(event) => setPresetSearch(event.target.value)}
                    />
                    <button
                      type="button"
                      className="rr-btn rr-btn-primary"
                      disabled={busy || !workspaceId}
                      onClick={() => setPresetCreating(true)}
                    >
                      New collection
                    </button>
                  </div>
                  <ul className="rr-collection-rows">
                    {presets
                      .filter((preset) => preset.preset_name.toLowerCase().includes(presetSearch.trim().toLowerCase()))
                      .map((preset) => {
                        const readiness = presetSavedReadiness(preset);
                        const last = lastRunFor(preset.preset_id);
                        const selected = !presetCreating && preset.preset_id === presetId;
                        const ready = readiness.included > 0 && readiness.blockers === 0;
                        return (
                          <li key={preset.preset_id}>
                            <button
                              type="button"
                              className={`rr-collection-row${selected ? ' is-selected' : ''}`}
                              aria-current={selected ? 'true' : undefined}
                              disabled={busy}
                              onClick={() => {
                                setPresetCreating(false);
                                setPresetTab('CONFIGURE');
                                setPresetCatalogOpen(false);
                                setPresetId(preset.preset_id);
                              }}
                            >
                              <strong>{preset.preset_name}</strong>
                              <span>
                                {readiness.included} {readiness.included === 1 ? 'dataset' : 'datasets'}
                                {' · '}
                                <span className={`rr-status rr-status-${ready ? 'ready' : 'attention'}`}>
                                  {readiness.included === 0 ? 'Needs datasets'
                                    : ready ? 'Ready' : `${readiness.blockers} need attention`}
                                </span>
                              </span>
                              <small>
                                {last === null
                                  ? 'No Runs yet'
                                  : `Last Run ${formatStatus(last.run_status)} · ${formatTimestamp(last.created_at)}`}
                              </small>
                            </button>
                          </li>
                        );
                      })}
                  </ul>
                  {presets.length === 0 && (
                    <p className="rr-collection-empty">No collections yet. Create one to choose its datasets.</p>
                  )}
                  {presets.length > 0
                    && presets.every((preset) => !preset.preset_name.toLowerCase().includes(presetSearch.trim().toLowerCase())) && (
                    <p className="rr-collection-empty">No collection matches “{presetSearch}”.</p>
                  )}
                  {(!blogFinalizePreset || blogFinalizeNeedsRepair) && (
                    <button
                      type="button"
                      className="rr-btn rr-btn-ghost"
                      disabled={busy || !workspaceId}
                      onClick={() => void createBlogSixPlusOnePreset()}
                    >
                      {blogFinalizePreset ? 'Complete Blog 6+1 GA4 mapping' : 'Create Blog 6+1 - Manual Review'}
                    </button>
                  )}
                </aside>

                {presetCreating || presets.length === 0 ? (
                  <section className="rr-panel rr-workspace-main rr-new-preset" data-testid="new-preset">
                    <div className="rr-workspace-actions">
                      <button
                        type="button"
                        className="rr-primary-action"
                        disabled={busy || !workspaceId || !newPresetName.trim() || newPresetTaskIds.length === 0}
                        onClick={() => void createPreset()}
                      >
                        Create Preset
                      </button>
                      {presets.length > 0 && (
                        <button type="button" className="rr-secondary-action" onClick={() => setPresetCreating(false)}>
                          Cancel
                        </button>
                      )}
                    </div>
                    <label className="rr-field">
                      <span>Collection name</span>
                      <input
                        aria-label="New preset name"
                        value={newPresetName}
                        onChange={(event) => setNewPresetName(event.target.value)}
                      />
                    </label>
                    <div className="rr-starters" role="group" aria-label="Suggested collections">
                      <span className="rr-ws-label">Start from a suggestion</span>
                      <div className="rr-starter-list">
                        {COLLECTION_STARTERS.map((starter) => (
                          <button key={starter.id} type="button" className="rr-starter" disabled={busy}
                            aria-pressed={starter.task_ids.length === newPresetTaskIds.length
                              && starter.task_ids.every((taskId) => newPresetTaskIds.includes(taskId))}
                            onClick={() => {
                              setNewPresetTaskIds(starter.task_ids.filter((taskId) => findDesktopTask(taskId) !== undefined));
                              if (!newPresetName.trim()) setNewPresetName(starter.name);
                            }}>
                            <strong>{starter.name}</strong>
                            <small>{starter.description}</small>
                          </button>
                        ))}
                      </div>
                    </div>
                    <p className="rr-workspace-summary">
                      {newPresetTaskIds.length} datasets selected. Choose a suggestion or pick datasets below.
                    </p>
                    <PresetDatasetPicker
                      tasks={presetCollectionTasks}
                      isSelected={(task) => newPresetTaskIds.includes(task.task_id)}
                      onToggle={(task, checked) => toggleNewPresetTask(task, checked)}
                      disabled={busy}
                    />
                  </section>
                ) : selectedPreset === null ? (
                  <p>Choose a collection above.</p>
                ) : (
                  <section className="rr-panel rr-workspace-main rr-ws" data-testid="preset-editor">
                    <header className="rr-ws-header">
                      <div className="rr-ws-title">
                        <span className="rr-kicker">COLLECTION</span>
                        <label className="rr-ws-name">
                          <span className="rr-ws-label">Collection name</span>
                          <input
                            aria-label="Edit preset name"
                            value={presetEditorName}
                            onChange={(event) => {
                              setPresetEditorName(event.target.value);
                              setPresetEditorDirty(true);
                              setPresetReview(null);
                            }}
                          />
                        </label>
                        <p className="rr-ws-readiness" data-testid="collection-readiness">
                          <span className={`rr-status rr-status-${presetCollectionState === 'ready' ? 'ready' : 'attention'}`}>
                            Collection {presetCollectionState}
                          </span>
                          <span>{presetIncludedCount} {presetIncludedCount === 1 ? 'dataset' : 'datasets'} included</span>
                          <span>
                            {presetLastRun === null
                              ? 'No Runs yet'
                              : `Last Run ${formatStatus(presetLastRun.run_status)} · ${formatTimestamp(presetLastRun.created_at)}`}
                          </span>
                        </p>
                      </div>
                      <div className="rr-ws-actions">
                        <button
                          type="button"
                          className="rr-primary-action"
                          disabled={busy || !presetEditorDirty || !presetEditorName.trim() || !presetKwpValid || !presetSerpApiValid}
                          onClick={() => void updatePreset()}
                        >
                          Save Changes
                        </button>
                        <button
                          type="button"
                          className="rr-secondary-action"
                          disabled={busy || !presetKwpValid || !presetSerpApiValid}
                          onClick={() => void duplicatePreset()}
                        >
                          Duplicate
                        </button>
                        <button
                          type="button"
                          className="rr-secondary-action"
                          disabled={busy || presetEditorDirty || presetTaskBlockers.length > 0}
                          onClick={() => void reviewPreset()}
                        >
                          Review Preset
                        </button>
                        {presetReview?.review.can_start === true && presetReview.review.reviewed_draft !== null ? (
                          <button
                            type="button"
                            className="rr-primary-action"
                            disabled={busy}
                            onClick={() => void startReviewedPreset()}
                          >
                            Start Preset Run
                          </button>
                        ) : (
                          <span className="rr-ws-run-hint">{presetRunHint}</span>
                        )}
                        {selectedPreset !== null && (
                          <button
                            type="button"
                            className="rr-btn rr-btn-danger rr-action-end"
                            disabled={busy}
                            onClick={() => void deletePreset(selectedPreset)}
                          >
                            Delete collection
                          </button>
                        )}
                        {presetEditorDirty && <span className="rr-field-error">Unsaved preset changes.</span>}
                      </div>
                    </header>
                    {presetTaskBlockers.length > 0 && (
                      <div className="rr-ws-blockers">
                        <ul className="rr-field-error" data-testid="preset-blockers">
                          {presetTaskBlockers.map((entry) => <li key={entry}>{entry}</li>)}
                        </ul>
                        <button type="button" className="rr-secondary-action" onClick={() => setSourcesDrawerOpen(true)}>
                          Open Sources
                        </button>
                      </div>
                    )}
                          {presetReview && (
                            <div className="rr-preset-review" data-testid="preset-review">
                              <strong>
                                {presetReview.review.included_sources.length}
                                {' sources · '}
                                {presetReview.review.job_count}
                                {' jobs'}
                              </strong>
                              <ReviewedAcceptedImports review={presetReview.review} />
                              {presetReview.review.reviewed_draft !== null
                                && presetReview.review.included_sources.some(id => id.startsWith('google-search-console-')) && (
                                <>
                                  <p>Reference date: {presetReview.review.reviewed_draft.reference_date}</p>
                                  {getPresetReviewedScopes(presetReview.review)
                                    .filter(scope => scope.sourceId.startsWith('google-search-console-'))
                                    .map(scope => (
                                      <div key={scope.sourceId}>
                                        <strong>{scope.sourceName}</strong>
                                        {scope.details.map(detail => <p key={detail}>{detail}</p>)}
                                      </div>
                                    ))}
                                </>
                              )}
                              {presetReview.review.source_cards
                                .filter((card) => card.included)
                                .map((card) => (
                                  <p key={card.source_id}>
                                    {card.source_name}: {formatStatus(card.readiness_status)}
                                  </p>
                                ))}
                              {presetReview.review.blocking_sources.length > 0 && (
                                <p className="rr-field-error">
                                  Blocked: {presetReview.review.blocking_sources.join(', ')}
                                </p>
                              )}

                              {Boolean(presetReview.review.planning_blocking_sources?.length) && (
                                <p className="rr-field-error">
                                  Planning blocked: {presetReview.review.planning_blocking_sources.join(', ')}
                                </p>
                              )}
                              {presetReview.review.planning_blocking_reasons?.map((reason) => (
                                <p className="rr-field-error" key={reason}>{reason}</p>
                              ))}
                            </div>
                          )}

                    <div className="rr-tabs" role="tablist" aria-label="Collection sections">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={presetTab === 'CONFIGURE'}
                        className={presetTab === 'CONFIGURE' ? 'is-active' : ''}
                        onClick={() => setPresetTab('CONFIGURE')}
                      >
                        Configure
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={presetTab === 'RESULTS'}
                        className={presetTab === 'RESULTS' ? 'is-active' : ''}
                        onClick={() => setPresetTab('RESULTS')}
                      >
                        Results
                      </button>
                    </div>


                    {presetTab === 'CONFIGURE' ? (
                      <>
                        {(presetDateTasks.length > 0 || presetKeywordTasks.length > 0) && (
                          <section className="rr-collection-inputs" data-testid="collection-inputs" aria-label="Collection inputs">
                            <div className="rr-collection-inputs-head">
                              <h3>Collection inputs</h3>
                              <p>Enter once, apply to every dataset that uses it. Each dataset can still be adjusted below.</p>
                            </div>
                            {presetDateTasks.length > 0 && (
                              <div className="rr-collection-inputs-row">
                                <span className="rr-ws-label">Date range · {presetDateTasks.map((task) => task.task_name).join(', ')}</span>
                                <label>
                                  <span>Start date</span>
                                  <input type="date" aria-label="Collection start date" value={collectionStart}
                                    onChange={(event) => setCollectionStart(event.target.value)} />
                                </label>
                                <label>
                                  <span>End date</span>
                                  <input type="date" aria-label="Collection end date" value={collectionEnd}
                                    onChange={(event) => setCollectionEnd(event.target.value)} />
                                </label>
                                <div className="rr-quick-ranges">
                                  {[7, 28, 90].map((days) => (
                                    <button key={days} type="button" className="rr-link-action" onClick={() => {
                                      const range = lastCompleteDays(days, new Date());
                                      setCollectionStart(range.start);
                                      setCollectionEnd(range.end);
                                    }}>
                                      Last {days} days
                                    </button>
                                  ))}
                                </div>
                                <button type="button" className="rr-secondary-action"
                                  disabled={busy || !isValidPresetDateRange(collectionStart, collectionEnd)}
                                  onClick={applyPresetCollectionDates}>
                                  Apply dates to {datasetCount(presetDateTasks.length)}
                                </button>
                              </div>
                            )}
                            {presetKeywordTasks.length > 0 && (
                              <div className="rr-collection-inputs-row">
                                <span className="rr-ws-label">Keywords · {presetKeywordTasks.map((task) => task.task_name).join(', ')}</span>
                                <BulkTermsInput label="Collection keywords" terms={collectionTerms}
                                  onChange={setCollectionTerms} disabled={busy} />
                                <button type="button" className="rr-secondary-action"
                                  disabled={busy || collectionTerms.length === 0}
                                  onClick={applyPresetCollectionKeywords}>
                                  Apply keywords to {datasetCount(presetKeywordTasks.length)}
                                </button>
                              </div>
                            )}
                            {collectionInputsNote !== null && collectionInputsNote.preset_id === presetId && (
                              <p className="rr-collection-inputs-note" role="status">{collectionInputsNote.text}</p>
                            )}
                          </section>
                        )}
                        <div className="rr-dataset-workspace">
                          <div className="rr-dataset-list" data-testid="dataset-list">
                            <div className="rr-ws-list-head">
                              <p className="rr-workspace-summary" data-testid="preset-dataset-summary">
                                {presetIncludedTasks.length} of {presetCollectionTasks.length} datasets selected
                                {' · '}
                                {presetTaskBlockers.length === 0
                                  ? 'all selected datasets ready'
                                  : `${presetTaskBlockers.length} need attention`}
                              </p>
                              {presetIncludedCount > 0 && (
                                <button
                                  type="button"
                                  className="rr-secondary-action"
                                  aria-expanded={presetCatalogVisible}
                                  onClick={() => setPresetCatalogOpen(!presetCatalogOpen)}
                                >
                                  {presetCatalogVisible ? 'Done' : 'Add or remove datasets'}
                                </button>
                              )}
                            </div>
                            {presetCatalogVisible ? (
                              <>
                                <PresetDatasetPicker
                                  tasks={presetCollectionTasks}
                                  isSelected={(task) => isPresetTaskChecked(presetEditorSources, task)}
                                  onToggle={(task, checked) => {
                                    setPresetTaskIncluded(task, checked);
                                    if (checked) setPresetFocusedTaskId(task.task_id);
                                  }}
                                  activeTaskId={presetActiveTask?.task_id ?? null}
                                  onConfigure={(task) => setPresetFocusedTaskId(task.task_id)}
                                  statusFor={presetTaskStatus}
                                  disabled={busy}
                                />
                                {presetSavedSources.map(({ sourceId, configuration }) => renderSavedSourceRow(sourceId, configuration))}
                              </>
                            ) : (
                              <div className="rr-ws-included" data-testid="included-datasets">
                                {presetIncludedTasks.map((task) => {
                                  const active = presetActiveTask?.task_id === task.task_id;
                                  return (
                                    <div key={task.task_id} className={`rr-ws-included-row${active ? ' is-active' : ''}`}>
                                      <button
                                        type="button"
                                        className="rr-ws-included-select"
                                        aria-pressed={active}
                                        aria-label={`Configure ${task.task_name}`}
                                        onClick={() => setPresetFocusedTaskId(task.task_id)}
                                      >
                                        <span>{task.task_name}</span>
                                        {presetTaskStatus(task)}
                                      </button>
                                      <button
                                        type="button"
                                        className="rr-link-action"
                                        aria-label={`Remove ${task.task_name}`}
                                        disabled={busy}
                                        onClick={() => setPresetTaskIncluded(task, false)}
                                      >
                                        Remove
                                      </button>
                                    </div>
                                  );
                                })}
                                {presetIncludedSaved.map(({ sourceId, configuration }) => renderSavedSourceRow(sourceId, configuration))}
                              </div>
                            )}
                          </div>
                          <div className="rr-dataset-config" data-testid="dataset-config">
                            {presetActiveTask === null ? (
                              <p>Select a dataset to configure it.</p>
                            ) : (
                              <>
                                <h2>{presetActiveTask.task_name}</h2>
                                {presetActiveBlocker !== null && (
                                  <p className="rr-blocker" data-testid="dataset-blocker">
                                    <span>{presetActiveBlocker}</span>
                                    {/Connect|connection/u.test(presetActiveBlocker) && (
                                      <button type="button" className="rr-btn rr-btn-secondary" onClick={() => setSourcesDrawerOpen(true)}>
                                        Open Sources
                                      </button>
                                    )}
                                  </p>
                                )}
                                {presetActiveTask.source_id === 'current-orders-csv' && (
                          renderOrdersImportSelect(presetOrdersImportId, (artifactId) => {
                            setSelectedOrdersImport(artifactId); setSelectedOrdersFile(null);
                            const configuration = getReusableSources(presetEditorConfiguration)['current-orders-csv'];
                            if (artifactId && typeof configuration === 'object' && configuration !== null && !Array.isArray(configuration) && configuration.included === true) {
                              setPresetEditorConfiguration({ ...presetEditorConfiguration, sources: { ...getReusableSources(presetEditorConfiguration), 'current-orders-csv': { included: true, task_id: 'current-orders-csv-import', accepted_import_artifact_id: artifactId } } });
                              setPresetEditorDirty(true); setPresetReview(null);
                            }
                          })
                                )}
                                {renderPresetTaskFields(presetActiveTask, presetActiveConfig)}
                          {presetKwpEnabled && presetActiveTask?.source_id === 'google-keyword-planner' && (
                            <div
                              className="rr-file-input"
                              data-testid="preset-keyword-planner-input"
                            >
                              <p>Enter keywords for Keyword Planner. Add groups only when you need separate Jobs.</p>
                              {(presetKwpGroups.length > 0 ? presetKwpGroups : [{ group_id: 'keywords', group_name: 'Keywords', keywords: [] }] as JsonObject[]).map((group, index, shown) => (
                                <fieldset key={index}>
                                  <legend>Keyword group {index + 1}</legend>
                                  {(['group_id', 'group_name'] as const).map((field) => (
                                    <label key={field}>
                                      <span>{field === 'group_id' ? 'Group ID' : 'Group name'}</span>
                                      <input
                                        aria-label={`Preset keyword group ${index + 1} ${field}`}
                                        value={typeof group[field] === 'string' ? String(group[field]) : ''}
                                        onChange={(event) => setPresetKwpGroups(
                                          shown.map((row, i) => i === index ? { ...row, [field]: event.target.value } : row),
                                        )}
                                      />
                                    </label>
                                  ))}
                                  <BulkTermsInput
                                    label={`Preset keyword group ${index + 1} keywords`}
                                    terms={Array.isArray(group.keywords) ? group.keywords.map(String) : []}
                                    onChange={(terms) => setPresetKwpGroups(presetKwpGroups.length === 0
                                      ? toKeywordPlannerGroups(terms, [])
                                      : presetKwpGroups.map((row, i) => i === index ? { ...row, keywords: terms } : row))}
                                    disabled={busy}
                                  />
                                  {presetKwpGroups.length > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => setPresetKwpGroups(
                                        presetKwpGroups.filter((_, i) => i !== index),
                                      )}
                                    >
                                      Remove keyword group {index + 1}
                                    </button>
                                  )}
                                </fieldset>
                              ))}
                              {!presetKwpValid && (
                                <p className="rr-field-error">
                                  Complete each group with a unique valid ID, name and keywords.
                                </p>
                              )}
                              <button
                                type="button"
                                onClick={() => setPresetKwpGroups([
                                  ...presetKwpGroups,
                                  { group_id: `group-${presetKwpGroups.length + 1}`, group_name: `Group ${presetKwpGroups.length + 1}`, keywords: [] },
                                ])}
                              >
                                Add keyword group
                              </button>
                            </div>
                          )}
                          {presetSitemapEnabled && presetActiveTask?.source_id === 'bitkimark-sitemap' && (
                            <div className="rr-file-input" data-testid="preset-bitkimark-sitemap-input">
                              <p>Select explicit verified sitemap URLs. Select the root first.</p>
                              {BITKIMARK_VERIFIED_SITEMAP_URLS.map((url, index) => (
                                <label key={url}>
                                  <input
                                    type="checkbox"
                                    checked={presetSitemapUrls.includes(url)}
                                    disabled={index > 0
                                      && !presetSitemapUrls.includes(BITKIMARK_VERIFIED_SITEMAP_URLS[0])}
                                    onChange={(event) => {
                                      if (index === 0 && !event.target.checked) {
                                        updatePresetSitemaps([]);
                                        return;
                                      }
                                      const next = new Set(presetSitemapUrls);
                                      if (event.target.checked) next.add(url);
                                      else next.delete(url);
                                      updatePresetSitemaps(
                                        BITKIMARK_VERIFIED_SITEMAP_URLS.filter((item) => next.has(item)),
                                      );
                                    }}
                                  />
                                  <span>{url}</span>
                                </label>
                              ))}
                              <p>{presetSitemapUrls.length} sitemap URLs selected.</p>
                            </div>
                          )}
                          {presetSerpApiEnabled && presetActiveTask?.source_id === 'serpapi' && (
                            <div className="rr-file-input" data-testid="preset-serpapi-input">
                              <p>Enter the SERP queries for this collection. Each query becomes one SERP snapshot Job.</p>
                              <BulkTermsInput
                                label="Preset SERP queries"
                                noun="query"
                                terms={presetSerpApiDrafts.map((row) => row.query).filter((query) => query.trim().length > 0)}
                                onChange={(terms) => updatePresetSerpApiQueries(toSerpApiQueries(terms, presetSerpApiQueries,
                                  { withQueryId: (presetSerpApiSource as JsonObject).contract_version === 2 }))}
                                disabled={busy}
                              />
                              {!presetSerpApiValid && (
                                <p className="rr-field-error">Each SERP query must be 512 characters or fewer.</p>
                              )}
                              {presetSerpApiDrafts.length > 0 && (
                                <details className="rr-ws-details">
                                  <summary>Query IDs</summary>
                                  <ul>{presetSerpApiDrafts.map((row) => <li key={row.job_key}><code>{row.job_key}</code> · {row.query}</li>)}</ul>
                                </details>
                              )}
                            </div>
                          )}
                          {presetIncludesIkasProducts && presetActiveTask?.source_id === 'ikas-products' && (
                            <div
                              className="rr-file-input"
                              data-testid="preset-ikas-file-input"
                            >
                              <p>
                                Select Products XLSX and Save Changes to import and save this preset's product data.
                              </p>
                              <p>
                                Reviews and Runs reuse the saved accepted data. Change or Remove, then Save Changes, to update this selection.
                              </p>
                              {presetSavedIkasSnapshot && <p data-testid="preset-ikas-saved-ready">
                                {presetSavedIkasSnapshot.filename} — READY — {ikasImportAgeDays(presetSavedIkasSnapshot.imported_at)} gün önce yüklendi
                                {' · '}{new Date(presetSavedIkasSnapshot.imported_at).toLocaleString()}
                              </p>}

                              <div className="rr-input-actions">
                                <button
                                  type="button"
                                  className="rr-secondary-action"
                                  onClick={() => void selectPresetIkasProductsFile()}
                                >
                                  {presetSelectedIkasFile !== null || presetSavedIkasSnapshot !== null
                                    ? 'Change' : 'Select Products XLSX for Preset'}
                                </button>

                                {(presetSelectedIkasFile || presetSavedIkasSnapshot) && (
                                  <button
                                    type="button"
                                    className="rr-secondary-action"
                                    onClick={() => {
                                      setPresetSelectedIkasFile(null);
    setSelectedOrdersFile(null);
                                      setPresetEditorConfiguration(current => ({ ...current, sources: {
                                        ...getReusableSources(current), 'ikas-products': {
                                          ...getReusableSources(current)['ikas-products'] as JsonObject, file_path: null, saved_snapshot: null,
                                        },
                                      } }));
                                      setPresetEditorDirty(true);
                                      setPresetReview(null);
                                    }}
                                  >
                                    Remove
                                  </button>
                                )}
                              </div>

                              {presetSelectedIkasFile && (
                                <div className="rr-selected-file">
                                  <strong>
                                    {presetSelectedIkasFile.file_name}
                                  </strong>
                                  <span>
                                    {presetSelectedIkasFile.file_type}
                                    {' · '}
                                    {formatFileSize(
                                      presetSelectedIkasFile.file_size_bytes,
                                    )}
                                  </span>
                                  <code>
                                    {presetSelectedIkasFile.file_path}
                                  </code>
                                </div>
                              )}
                            </div>
                          )}
                              </>
                            )}
                          </div>
                        </div>
                          <details className="rr-ws-details"><summary>Configuration details</summary>
                          <dl className="rr-preset-model" data-testid="preset-config-model">
                            <dt>Persistent configuration</dt>
                            <dd>{Object.values(presetEditorSources).filter((value) => typeof value === 'object' && value !== null
                              && !Array.isArray(value) && (value as JsonObject).included === true).length} saved sources · stored only by Save Changes</dd>
                            <dt>Temporary overrides</dt>
                            <dd>{presetSelectedIkasFile !== null
                              ? `Products file ${presetSelectedIkasFile.file_path} for the next Review only (not saved)`
                              : 'None'}</dd>
                            <dt>Execution-time parameters</dt>
                            <dd>{presetReview?.review.reviewed_draft
                              ? `Reference date ${presetReview.review.reviewed_draft.reference_date} · reviewed ${presetReview.review.reviewed_draft.resolved_at}`
                              : 'Computed at Review; Start recomputes and compares them before reserving Jobs'}</dd>
                            <dt>Revalidated dependencies</dt>
                            <dd>{workspaceConnections.length > 0
                              ? workspaceConnections.map((connection) => `${connection.source_id}${connection.customer_id ? ` ${connection.customer_id}` : ''}${connection.site_url ? ` ${connection.site_url}` : ''}`).join(' · ')
                              : 'No Workspace connections'} · accepted imports and advertiser day re-checked at Start</dd>
                          </dl></details>
                      </>
                    ) : (
                      <div className="rr-collection-runs" data-testid="collection-runs">
                        {activeRunState !== null && collectionIdOfRun(activeRunState.run) === presetId ? (
                          renderRunDetail(true)
                        ) : presetLastRun === null ? (
                          <p className="rr-ws-empty">
                            No Runs yet. Review the collection, then Start Preset Run. Results and export appear here.
                          </p>
                        ) : (
                          <>
                            <div className="rr-ws-latest">
                              <span className="rr-kicker">LATEST RUN</span>
                              <strong>{formatStatus(presetLastRun.run_status)}</strong>
                              <span>{formatTimestamp(presetLastRun.created_at)}</span>
                              <button type="button" className="rr-primary-action" onClick={() => void openHistoryRun(presetLastRun.run_id)}>
                                Open results and export
                              </button>
                            </div>
                            {presetCollectionRuns.length > 1 && (
                              <>
                                <h3>Previous Runs</h3>
                                <ul className="rr-collection-run-list">
                                  {presetCollectionRuns.slice(1).map((run) => (
                                    <li key={run.run_id}>
                                      <button type="button" className="rr-secondary-action" onClick={() => void openHistoryRun(run.run_id)}>
                                        {formatStatus(run.run_status)} · {formatTimestamp(run.created_at)}
                                      </button>
                                      <code>{run.run_id}</code>
                                    </li>
                                  ))}
                                </ul>
                              </>
                            )}
                            <button type="button" className="rr-link-action" onClick={() => navigateTo('RUNS')}>
                              Open History (all Runs)
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </section>
                )}
              </div>
              </>
            )}

          {!selectedTask
            && (view === 'WORKSPACE' || sourcesDrawerOpen && view === 'PRESETS')
            && (
              <section
                className={view === 'WORKSPACE' ? 'rr-panel' : 'rr-panel rr-drawer'}
              >
                {view !== 'WORKSPACE' && (
                  <button type="button" className="rr-btn rr-btn-secondary rr-drawer-close" onClick={() => setSourcesDrawerOpen(false)}>
                    Close Sources
                  </button>
                )}
                <span
                  className="rr-kicker"
                >
                  SHARED INFRASTRUCTURE
                </span>

                <h1>
                  Workspace
                </h1>

                <p>
                  Connections and local data live here. Task configuration does not.
                </p>

                <article
                  className="rr-panel rr-detail-panel rr-connection-panel"
                  data-testid="google-provider-configuration"
                >
                  <h2>Application / Provider Credentials</h2>
                  <p>
                    Shared Google credentials are stored by the main process. Values never enter this page.
                  </p>
                  <p>
                    OAuth application: {googleProviderConfiguration
                      ?.oauth_application_status ?? 'NOT_CONFIGURED'}
                  </p>
                  <div className="rr-connection-actions">
                    <button
                      type="button"
                      disabled={pendingGoogleProviderComponent !== null}
                      onClick={() => {
                        void configureGoogleProvider('OAUTH_APPLICATION');
                      }}
                    >
                      {googleProviderConfiguration?.oauth_application_status
                        === 'AVAILABLE'
                        ? 'Replace OAuth application'
                        : 'Configure OAuth application'}
                    </button>
                  </div>
                </article>

                <div
                  className="rr-detail-sections"
                  data-testid="workspace-connections"
                >
                  {workspaceConnections.map(
                    (connection) => {
                      const draft = workspaceConnectionDrafts[
                        connection.source_id
                      ] ?? EMPTY_WORKSPACE_CONNECTION_DRAFT;
                      const pending = pendingWorkspaceConnectionSource
                        === connection.source_id;
                      const isGoogle = connection.source_id !== 'serpapi';
                      const requiredMetadataReady = connection.source_id
                        === 'google-analytics-4'
                        ? draft.property_id.trim().length > 0
                        : connection.source_id
                          === 'google-search-console-query-page'
                          ? draft.site_url.trim().length > 0
                          : draft.customer_id.trim().length > 0;
                      const providerReady = googleProviderConfiguration
                        ?.oauth_application_status === 'AVAILABLE';

                      return (
                        <article
                          key={connection.source_id}
                          className="rr-panel rr-detail-panel rr-connection-panel"
                          data-testid={`workspace-connection-${connection.source_id}`}
                        >
                          <strong>
                            {connection.source_id}
                          </strong>

                          <p>
                            Credential: {connection.credential_status}
                          </p>

                          <p>
                            Readiness: {connection.readiness_status}
                          </p>

                          {isGoogle && (
                            <div className="rr-connection-fields">
                              {connection.source_id
                                === 'google-analytics-4'
                                ? (
                                  <label className="rr-field">
                                    <span>Property ID</span>
                                    <input
                                      aria-label={`Property ID for ${connection.source_id}`}
                                      type="text"
                                      inputMode="numeric"
                                      autoComplete="off"
                                      value={draft.property_id}
                                      onChange={(event) => {
                                        updateWorkspaceConnectionDraft(
                                          connection.source_id,
                                          'property_id',
                                          event.target.value,
                                        );
                                      }}
                                    />
                                  </label>
                                )
                                : connection.source_id
                                    === 'google-search-console-query-page'
                                  ? (
                                    <label className="rr-field">
                                      <span>Site URL</span>
                                      <input
                                        aria-label={`Site URL for ${connection.source_id}`}
                                        type="text"
                                        autoComplete="off"
                                        value={draft.site_url}
                                        onChange={(event) => {
                                          updateWorkspaceConnectionDraft(
                                            connection.source_id,
                                            'site_url',
                                            event.target.value,
                                          );
                                        }}
                                      />
                                    </label>
                                  )
                                  : (
                                    <>
                                      <label className="rr-field">
                                        <span>Customer ID</span>
                                        <input
                                          aria-label={`Customer ID for ${connection.source_id}`}
                                          type="text"
                                          autoComplete="off"
                                          value={draft.customer_id}
                                          onChange={(event) => {
                                            updateWorkspaceConnectionDraft(
                                              connection.source_id,
                                              'customer_id',
                                              event.target.value,
                                            );
                                          }}
                                        />
                                      </label>
                                      <label className="rr-field">
                                        <span>Login customer ID (optional)</span>
                                        <input
                                          aria-label={`Login customer ID for ${connection.source_id}`}
                                          type="text"
                                          autoComplete="off"
                                          value={draft.login_customer_id}
                                          onChange={(event) => {
                                            updateWorkspaceConnectionDraft(
                                              connection.source_id,
                                              'login_customer_id',
                                              event.target.value,
                                            );
                                          }}
                                        />
                                      </label>
                                    </>
                                  )}
                            </div>
                          )}

                          {connection.source_id === 'serpapi' && (
                            <p className="rr-connection-note">
                              API-key entry opens in a native masked prompt and never enters this renderer.
                            </p>
                          )}

                          <div className="rr-connection-actions">
                            {isGoogle
                              && connection.credential_status === 'AVAILABLE'
                              && (
                                <button
                                  type="button"
                                  disabled={pending || !requiredMetadataReady}
                                  onClick={() => {
                                    void mutateWorkspaceConnection(
                                      connection.source_id,
                                      'MANAGE',
                                    );
                                  }}
                                >
                                  Manage
                                </button>
                              )}
                            {isGoogle
                              && connection.credential_status === 'MISSING'
                              && (
                                <button
                                  type="button"
                                  disabled={pending || !providerReady}
                                  onClick={() => {
                                    void mutateWorkspaceConnection(
                                      connection.source_id,
                                      'RECONNECT_GOOGLE',
                                    );
                                  }}
                                >
                                  Reconnect
                                </button>
                              )}
                            {isGoogle
                              && connection.credential_status === 'NOT_CONFIGURED'
                              && (
                                <button
                                  type="button"
                                  disabled={pending || !requiredMetadataReady || !providerReady}
                                  onClick={() => {
                                    void mutateWorkspaceConnection(
                                      connection.source_id,
                                      'CONNECT_GOOGLE',
                                    );
                                  }}
                                >
                                  Connect
                                </button>
                              )}
                            {!isGoogle && (
                              <button
                                type="button"
                                disabled={pending}
                                onClick={() => {
                                  void mutateWorkspaceConnection(
                                    connection.source_id,
                                    'PROVISION_SERPAPI',
                                  );
                                }}
                              >
                                {connection.credential_status === 'AVAILABLE'
                                  ? 'Replace API key'
                                  : connection.credential_status === 'MISSING'
                                    ? 'Re-provision API key'
                                    : 'Provision API key'}
                              </button>
                            )}
                            {connection.credential_status !== 'NOT_CONFIGURED' && (
                              <button
                                type="button"
                                disabled={pending}
                                onClick={() => {
                                  void mutateWorkspaceConnection(
                                    connection.source_id,
                                    'DISCONNECT',
                                  );
                                }}
                              >
                                Disconnect
                              </button>
                            )}
                          </div>
                        </article>
                      );
                    },
                  )}
                </div>
              </section>
            )}
        </div>
      </section>
    </main>
  );
}
