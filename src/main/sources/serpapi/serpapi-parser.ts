import {
  SERPAPI_CONTRACT_VERSION_V2,
  type SerpApiNormalizedRow,
  type SerpApiParsedResponse,
  type SerpApiRequestContext,
  type SerpApiResponseAcquisition,
  type SerpApiSectionStatus,
} from '../../../shared/serpapi';

export type SerpApiParseErrorCode =
  | 'ERROR_NOT_DATA'
  | 'INVALID_SCHEMA'
  | 'QUERY_MISMATCH'
  | 'CONTEXT_MISMATCH';

export class SerpApiParseError extends Error {
  constructor(
    public readonly code: SerpApiParseErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'SerpApiParseError';
  }
}

const isRecord = (
  value: unknown,
): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const parseSerpApiResponseAcquisition = (value: unknown): SerpApiResponseAcquisition => {
  if (!isRecord(value) || typeof value.response_received_at !== 'string'
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value.response_received_at)
    || !Number.isFinite(Date.parse(value.response_received_at))
    || new Date(value.response_received_at).toISOString() !== value.response_received_at
    || value.response_received_at_origin !== 'COLLECTOR_OBSERVED_RESPONSE_RECEIPT') {
    throw new SerpApiParseError('INVALID_SCHEMA', 'SERP response acquisition metadata is invalid.');
  }
  return { response_received_at: value.response_received_at,
    response_received_at_origin: value.response_received_at_origin };
};

const nullableString = (
  value: unknown,
  field: string,
): string | null => {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') {
    throw new SerpApiParseError(
      'INVALID_SCHEMA',
      `SerpApi ${field} must be a string or missing.`,
    );
  }
  return value;
};

const normalizedLink = (
  value: unknown,
): { url: string | null; domain: string | null } => {
  const url = nullableString(value, 'link');
  if (url === null) return { url: null, domain: null };
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new SerpApiParseError('INVALID_SCHEMA', 'SerpApi result link is not a valid URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SerpApiParseError('INVALID_SCHEMA', 'SerpApi result link must use HTTP(S).');
  }
  return { url, domain: parsed.hostname.toLowerCase() || null };
};

const requiredPosition = (value: unknown): number => {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 1
  ) {
    throw new SerpApiParseError(
      'INVALID_SCHEMA',
      'SerpApi organic result position must be a positive integer.',
    );
  }
  return value;
};

const observedContext = (
  parameters: Record<string, unknown> | null,
) => ({
  query: typeof parameters?.q === 'string' ? parameters.q : null,
  country_code: typeof parameters?.gl === 'string' ? parameters.gl : null,
  language_code: typeof parameters?.hl === 'string' ? parameters.hl : null,
  device: typeof parameters?.device === 'string' ? parameters.device : null,
  engine: typeof parameters?.engine === 'string' ? parameters.engine : null,
});

// A provider link that is not an HTTP(S) URL makes only its own item raw-only; the response itself still normalizes.
const isHttpUrl = (value: string): boolean => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

// Removes absent (undefined and null) attributes, so a key exists only when the provider returned a value.
const compact = (value: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined && item !== null));

const optionalString = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null);

const optionalInteger = (value: unknown): number | null => (
  typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : null
);

// True only when the value holds no content at any depth: empty strings, empty arrays and objects whose values are all empty.
const holdsNoContent = (value: unknown): boolean => {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.length === 0;
  if (Array.isArray(value)) return value.every(holdsNoContent);
  if (typeof value === 'object') return Object.values(value).every(holdsNoContent);
  return false;
};

// Status for an optional feature value. NOT_RETURNED is a missing key; EMPTY_OBSERVED is a returned value with no content.
const presenceOf = (value: unknown): SerpApiSectionStatus => {
  if (value === undefined || value === null) return 'NOT_RETURNED';
  return holdsNoContent(value) ? 'EMPTY_OBSERVED' : 'RETURNED_RAW_ONLY';
};

const presenceAcross = (body: Record<string, unknown>, keys: readonly string[]): SerpApiSectionStatus => {
  const statuses = keys.map((key) => presenceOf(body[key]));
  if (statuses.includes('RETURNED_RAW_ONLY')) return 'RETURNED_RAW_ONLY';
  if (statuses.includes('EMPTY_OBSERVED')) return 'EMPTY_OBSERVED';
  return 'NOT_RETURNED';
};

interface SerpApiSectionOutcome {
  status: SerpApiSectionStatus;
  rows: SerpApiNormalizedRow[];
}

// Array sections: an item that the builder cannot normalize is counted as raw-only, never dropped or guessed.
const arraySection = (
  value: unknown,
  build: (entry: Record<string, unknown>) => SerpApiNormalizedRow | null,
): SerpApiSectionOutcome => {
  if (value === undefined || value === null) return { status: 'NOT_RETURNED', rows: [] };
  if (!Array.isArray(value)) return { status: 'RETURNED_RAW_ONLY', rows: [] };
  if (value.length === 0) return { status: 'EMPTY_OBSERVED', rows: [] };
  const rows: SerpApiNormalizedRow[] = [];
  let raw = 0;
  for (const entry of value) {
    const row = isRecord(entry) ? build(entry) : null;
    if (row === null) raw += 1;
    else rows.push(row);
  }
  if (rows.length === 0) return { status: 'RETURNED_RAW_ONLY', rows };
  return { status: raw === 0 ? 'NORMALIZED' : 'PARTIALLY_NORMALIZED', rows };
};

// Sponsored results from the documented ads array. Organic results never become paid rows.
const paidAdRow = (entry: Record<string, unknown>, query: string): SerpApiNormalizedRow | null => {
  if (typeof entry.link === 'string' && !isHttpUrl(entry.link)) return null;
  if (typeof entry.title !== 'string' || typeof entry.link !== 'string') return null;
  const link = normalizedLink(entry.link);
  return {
    query,
    position: optionalInteger(entry.position),
    title: entry.title,
    url: link.url,
    domain: link.domain,
    snippet: null,
    paa: null,
    result_type: 'PAID_AD',
    attributes: compact({
      block_position: optionalString(entry.block_position),
      description: optionalString(entry.description),
      advertiser: optionalString(entry.source),
      display_url: optionalString(entry.displayed_link),
      tracking_url: optionalString(entry.tracking_link),
      sitelinks: Array.isArray(entry.sitelinks) ? entry.sitelinks : undefined,
      extensions: Array.isArray(entry.extensions) ? entry.extensions : undefined,
    }),
  };
};

// Documented answer-box types with scalar fields. Other types (weather, flights, hotels, ...) stay raw-only.
const answerBoxRow = (entry: Record<string, unknown>, query: string): SerpApiNormalizedRow | null => {
  if (typeof entry.link === 'string' && !isHttpUrl(entry.link)) return null;
  if (entry.type === 'organic_result') {
    const link = normalizedLink(entry.link);
    return {
      query,
      position: null,
      title: optionalString(entry.title),
      url: link.url,
      domain: link.domain,
      snippet: optionalString(entry.snippet),
      paa: null,
      result_type: 'ANSWER_BOX',
      attributes: compact({
        answer_type: entry.type,
        display_url: optionalString(entry.displayed_link),
        date: optionalString(entry.date),
        list: Array.isArray(entry.list) ? entry.list : undefined,
      }),
    };
  }
  if (entry.type === 'calculator_result' || entry.type === 'time') {
    const result = typeof entry.result === 'string' || typeof entry.result === 'number' ? String(entry.result) : null;
    return {
      query,
      position: null,
      title: entry.type === 'calculator_result' ? optionalString(entry.problem) : null,
      url: null,
      domain: null,
      snippet: optionalString(entry.description),
      paa: null,
      result_type: 'ANSWER_BOX',
      attributes: compact({ answer_type: entry.type, answer: result, date: optionalString(entry.date) }),
    };
  }
  return null;
};

const relatedSearchRow = (entry: Record<string, unknown>, query: string): SerpApiNormalizedRow | null => {
  if (typeof entry.link === 'string' && !isHttpUrl(entry.link)) return null;
  if (typeof entry.query !== 'string' || !entry.query.trim() || typeof entry.link !== 'string') return null;
  const link = normalizedLink(entry.link);
  return {
    query,
    position: null,
    title: null,
    url: link.url,
    domain: link.domain,
    snippet: null,
    paa: null,
    result_type: 'RELATED_SEARCH',
    related_query: entry.query,
    attributes: compact({
      block_position: typeof entry.block_position === 'number' || typeof entry.block_position === 'string' ? entry.block_position : undefined,
    }),
  };
};

// Inline images are documented as flat objects; no image position is documented, so none is invented.
const inlineImageRow = (entry: Record<string, unknown>, query: string): SerpApiNormalizedRow | null => {
  if (typeof entry.link === 'string' && !isHttpUrl(entry.link)) return null;
  const title = optionalString(entry.title);
  const original = optionalString(entry.original);
  const thumbnail = optionalString(entry.thumbnail);
  if (typeof entry.link !== 'string' && title === null && original === null && thumbnail === null) return null;
  const link = normalizedLink(entry.link);
  return {
    query,
    position: null,
    title,
    url: link.url,
    domain: link.domain,
    snippet: null,
    paa: null,
    result_type: 'IMAGE',
    attributes: compact({
      image_url: original,
      thumbnail,
      source: optionalString(entry.source),
      source_name: optionalString(entry.source_name),
    }),
  };
};

// Inline videos: position is documented as an integer; platform and channel are the documented source fields.
const inlineVideoRow = (entry: Record<string, unknown>, query: string): SerpApiNormalizedRow | null => {
  if (typeof entry.link === 'string' && !isHttpUrl(entry.link)) return null;
  const title = optionalString(entry.title);
  if (typeof entry.link !== 'string' && title === null) return null;
  const link = normalizedLink(entry.link);
  return {
    query,
    position: optionalInteger(entry.position),
    title,
    url: link.url,
    domain: link.domain,
    snippet: null,
    paa: null,
    result_type: 'VIDEO',
    attributes: compact({
      thumbnail: optionalString(entry.thumbnail),
      channel: optionalString(entry.channel),
      platform: optionalString(entry.platform),
      duration: optionalString(entry.duration),
      date: optionalString(entry.date),
      snippet: optionalString(entry.snippet),
      short_clip: optionalString(entry.short_clip),
      key_moments: Array.isArray(entry.key_moments) ? entry.key_moments : undefined,
    }),
  };
};

// AI Overview: embedded text blocks are normalized when paragraph or heading; a page_token alone is deferred and never fetched.
const aiOverviewOutcome = (overview: unknown, query: string): SerpApiSectionOutcome => {
  if (overview === undefined || overview === null) return { status: 'NOT_RETURNED', rows: [] };
  if (!isRecord(overview)) return { status: 'RETURNED_RAW_ONLY', rows: [] };
  if (Array.isArray(overview.text_blocks)) {
    const rows: SerpApiNormalizedRow[] = [];
    let raw = 0;
    for (const block of overview.text_blocks) {
      if (isRecord(block) && (block.type === 'paragraph' || block.type === 'heading') && typeof block.snippet === 'string' && block.snippet.length > 0) {
        rows.push({
          query, position: null, title: null, url: null, domain: null, snippet: block.snippet, paa: null, result_type: 'AI_OVERVIEW',
          attributes: compact({
            block_type: block.type,
            reference_indexes: Array.isArray(block.reference_indexes) ? block.reference_indexes : undefined,
            snippet_links: Array.isArray(block.snippet_links) ? block.snippet_links : undefined,
          }),
        });
      } else {
        raw += 1;
      }
    }
    const references = Array.isArray(overview.references) ? overview.references : [];
    for (const reference of references) {
      if (!isRecord(reference) || (typeof reference.link === 'string' && !isHttpUrl(reference.link))) { raw += 1; continue; }
      const link = normalizedLink(reference.link);
      rows.push({
        query, position: null, title: optionalString(reference.title), url: link.url, domain: link.domain,
        snippet: optionalString(reference.snippet), paa: null, result_type: 'AI_OVERVIEW_REFERENCE',
        attributes: compact({ index: typeof reference.index === 'number' ? reference.index : undefined, source: optionalString(reference.source) }),
      });
    }
    if (overview.text_blocks.length === 0 && references.length === 0) return { status: 'EMPTY_OBSERVED', rows: [] };
    if (rows.length === 0) return { status: 'RETURNED_RAW_ONLY', rows: [] };
    return { status: raw === 0 ? 'NORMALIZED' : 'PARTIALLY_NORMALIZED', rows };
  }
  if (typeof overview.page_token === 'string' && overview.page_token.length > 0) {
    return { status: 'DEFERRED_NOT_FETCHED', rows: [] };
  }
  return { status: 'RETURNED_RAW_ONLY', rows: [] };
};

export const parseSerpApiResponse = (
  body: unknown,
  expected: SerpApiRequestContext,
): SerpApiParsedResponse => {
  if (!isRecord(body)) {
    throw new SerpApiParseError('ERROR_NOT_DATA', 'SerpApi response is not a JSON object.');
  }
  if (typeof body.error === 'string') {
    throw new SerpApiParseError('ERROR_NOT_DATA', 'SerpApi response contains a provider error.');
  }
  const metadata = isRecord(body.search_metadata)
    ? body.search_metadata
    : null;
  if (metadata?.status !== 'Success') {
    throw new SerpApiParseError('ERROR_NOT_DATA', 'SerpApi response is not a successful dataset.');
  }
  const parameters = isRecord(body.search_parameters)
    ? body.search_parameters
    : null;
  if (parameters === null) {
    throw new SerpApiParseError(
      'CONTEXT_MISMATCH',
      'SerpApi response context is missing.',
    );
  }
  const observed = observedContext(parameters);
  if (observed.query !== expected.query) {
    throw new SerpApiParseError('QUERY_MISMATCH', 'SerpApi response query does not match the requested Job.');
  }
  const expectedContext = {
    country_code: expected.country_code.toLowerCase(),
    language_code: expected.language_code,
    device: expected.device,
    engine: expected.engine,
  };
  if (
    observed.country_code !== expectedContext.country_code ||
    observed.language_code !== expectedContext.language_code ||
    observed.device !== expectedContext.device ||
    observed.engine !== expectedContext.engine ||
    parameters.start !== 0
  ) {
    throw new SerpApiParseError('CONTEXT_MISMATCH', 'SerpApi response context does not match the requested Job.');
  }

  const rawOrganic = body.organic_results;
  if (rawOrganic !== undefined && !Array.isArray(rawOrganic)) {
    throw new SerpApiParseError('INVALID_SCHEMA', 'SerpApi organic_results must be an array.');
  }
  const organicEntries: unknown[] = Array.isArray(rawOrganic)
    ? rawOrganic
    : [];
  const organic = organicEntries.slice(0, expected.organic_limit);
  const rows: SerpApiNormalizedRow[] = organic.map((entry, index) => {
    if (!isRecord(entry)) {
      throw new SerpApiParseError('INVALID_SCHEMA', `SerpApi organic_results[${index}] must be an object.`);
    }
    const link = normalizedLink(entry.link);
    return {
      query: expected.query,
      position: requiredPosition(entry.position),
      title: nullableString(entry.title, 'title'),
      url: link.url,
      domain: link.domain,
      snippet: nullableString(entry.snippet, 'snippet'),
      paa: null as string | null,
      result_type: 'ORGANIC',
    };
  });

  const related = body.related_questions;
  if (related !== undefined && !Array.isArray(related)) {
    throw new SerpApiParseError('INVALID_SCHEMA', 'SerpApi related_questions must be an array.');
  }
  const relatedEntries: unknown[] = Array.isArray(related) ? related : [];
  for (const [index, entry] of relatedEntries.entries()) {
    if (!isRecord(entry) || typeof entry.question !== 'string' || !entry.question.trim()) {
      throw new SerpApiParseError('INVALID_SCHEMA', `SerpApi related_questions[${index}] is missing question.`);
    }
    const link = normalizedLink(entry.link);
    rows.push({
      query: expected.query,
      position: null,
      title: null,
      url: link.url,
      domain: link.domain,
      snippet: nullableString(entry.snippet, 'snippet'),
      paa: entry.question as string,
      result_type: 'PAA',
    });
  }
  if (expected.contract_version !== SERPAPI_CONTRACT_VERSION_V2) {
    return {
      rows,
      organic_count: organic.length,
      paa_count: relatedEntries.length,
      observed_context: observed,
    };
  }
  const organicStatus: SerpApiSectionStatus = rawOrganic === undefined ? 'NOT_RETURNED'
    : organicEntries.length === 0 ? 'EMPTY_OBSERVED' : 'NORMALIZED';
  const organicDateStatus: SerpApiSectionStatus = organic.some((entry) => isRecord(entry) && entry.date !== undefined)
    ? 'RETURNED_RAW_ONLY' : 'NOT_RETURNED';
  const paaStatus: SerpApiSectionStatus = related === undefined ? 'NOT_RETURNED'
    : relatedEntries.length === 0 ? 'EMPTY_OBSERVED' : 'NORMALIZED';
  const relatedSearches = arraySection(body.related_searches, (entry) => relatedSearchRow(entry, expected.query));
  const paid = arraySection(body.ads, (entry) => paidAdRow(entry, expected.query));
  const answer = arraySection(body.answer_box !== undefined ? [body.answer_box] : body.answer_box_list,
    (entry) => answerBoxRow(entry, expected.query));
  const images = arraySection(body.inline_images, (entry) => inlineImageRow(entry, expected.query));
  const videos = arraySection(body.inline_videos, (entry) => inlineVideoRow(entry, expected.query));
  const overview = aiOverviewOutcome(body.ai_overview, expected.query);
  rows.push(...relatedSearches.rows, ...paid.rows, ...answer.rows, ...images.rows, ...videos.rows, ...overview.rows);
  return {
    rows,
    organic_count: organic.length,
    paa_count: relatedEntries.length,
    observed_context: observed,
    section_observations: {
      ORGANIC_TOP10: organicStatus,
      ORGANIC_DATES: organicDateStatus,
      PAA: paaStatus,
      RELATED_SEARCHES: relatedSearches.status,
      RAW_METADATA: 'NORMALIZED',
      ANSWER_BOX: answer.status,
      AI_OVERVIEW: overview.status,
      VIDEO: videos.status,
      IMAGE: images.status,
      PAID_ADS: paid.status,
      SHOPPING: presenceAcross(body, ['shopping_results', 'immersive_products']),
      LOCAL: presenceAcross(body, ['local_results']),
      OTHER_SERP_FEATURES: presenceAcross(body, [
        'knowledge_graph', 'top_stories', 'discussions_and_forums', 'twitter_results', 'things_to_know',
        'sports_results', 'jobs_results', 'hotels_results', 'finance_results', 'recipes_results',
      ]),
    },
  };
};
