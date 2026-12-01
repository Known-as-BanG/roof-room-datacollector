const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const [buildRoot, workRoot] = process.argv.slice(2);
if (!buildRoot || !workRoot) throw new Error('Expected compiled build root and work root.');
fs.mkdirSync(workRoot, { recursive: true });

const load = (file) => require(path.join(buildRoot, file));
const { SerpApiClient } = load('main/sources/serpapi/serpapi-client.js');
const { parseSerpApiResponse, SerpApiParseError } = load('main/sources/serpapi/serpapi-parser.js');
const { requireSerpApiJobContext, createSerpApiJobContext } = load('main/sources/serpapi/serpapi-request.js');
const { createSerpApiJobPlans, createSerpApiV2JobPlans } = load('main/sources/serpapi/serpapi-job-plans.js');

const SNAPSHOT = '2026-10-27';
const store = { readCredential: async () => 'serpapi-secret' };
const legacyContext = {
  task_id: 'serpapi-serp-snapshot', source_id: 'serpapi', source_mode: 'THIRD_PARTY_API', dataset_type: 'GOOGLE_SERP',
  job_key: 'B06-LEGACY-001', query: 'ficus çeşitleri', country_code: 'TR', language_code: 'tr', device: 'desktop',
  engine: 'google', organic_limit: 10, snapshot_date: SNAPSHOT,
};
const v2Base = {
  task_id: 'serpapi-serp-snapshot', source_id: 'serpapi', source_mode: 'THIRD_PARTY_API', dataset_type: 'GOOGLE_SERP',
  country_code: 'TR', language_code: 'tr', engine: 'google', organic_limit: 10, snapshot_date: SNAPSHOT,
  contract_version: 2, num: 10, query_id: 'B06-SERP-001', requested_sections: ['ORGANIC_TOP10', 'PAA', 'RAW_METADATA'],
};
const v2Desktop = { ...v2Base, job_key: 'B06-SERP-001-desktop', query: 'ficus çeşitleri', device: 'desktop' };
const v2Mobile = { ...v2Base, job_key: 'ADS-SERP-001-mobile', query: 'salon bitkisi', device: 'mobile', location: 'Istanbul, Istanbul, Turkey' };

const captureUrl = async (context) => {
  const requests = [];
  const client = new SerpApiClient(store, 'serpapi:workspace-a', async (request) => {
    requests.push(request);
    return { status: 200, body: { search_metadata: { status: 'Success' } } };
  });
  await client.search(requireSerpApiJobContext(context, context.job_key)).catch(() => null);
  assert.equal(requests.length, 1);
  return new URL(requests[0].url).searchParams;
};

(async () => {
  // Legacy request is byte-for-byte the accepted desktop shape: no location, no num, no contract fields.
  const legacy = await captureUrl(legacyContext);
  assert.deepEqual([...legacy.keys()].sort(), ['api_key', 'device', 'engine', 'gl', 'hl', 'output', 'q', 'start'].sort());
  assert.equal(legacy.get('device'), 'desktop');
  assert.equal(legacy.get('gl'), 'tr');
  assert.equal(legacy.get('hl'), 'tr');
  assert.equal(legacy.get('start'), '0');
  assert.equal(legacy.get('output'), 'json');

  // Version 2 sends the explicit device, location and num; a mobile request is never sent as desktop.
  const desktopParams = await captureUrl(v2Desktop);
  assert.equal(desktopParams.get('device'), 'desktop');
  assert.equal(desktopParams.get('num'), '10');
  assert.equal(desktopParams.has('location'), false, 'desktop Blog request sends no location');
  const mobileParams = await captureUrl(v2Mobile);
  assert.equal(mobileParams.get('device'), 'mobile');
  assert.equal(mobileParams.get('location'), 'Istanbul, Istanbul, Turkey');
  assert.equal(mobileParams.get('num'), '10');
  assert.equal(mobileParams.get('gl'), 'tr');
  assert.equal(mobileParams.get('hl'), 'tr');
  assert.equal(mobileParams.get('output'), 'json');
  assert.equal(mobileParams.get('start'), '0');
  assert.equal(mobileParams.get('q'), 'salon bitkisi');
  assert.equal(mobileParams.has('query_id'), false, 'internal query IDs are never sent to the provider');

  // Refusals: no silent desktop default, explicit num and ID, bounded location, and exact unsupported section names.
  assert.throws(() => requireSerpApiJobContext({ ...v2Desktop, device: undefined }), /device must be explicitly/u);
  assert.throws(() => requireSerpApiJobContext({ ...legacyContext, device: 'mobile' }), /request scope/u, 'legacy contexts cannot become mobile');
  assert.throws(() => requireSerpApiJobContext({ ...legacyContext, location: 'Istanbul, Istanbul, Turkey' }), /request scope/u, 'legacy contexts cannot carry location');
  assert.throws(() => requireSerpApiJobContext({ ...v2Desktop, num: 5 }), /num must be 10/u);
  assert.throws(() => requireSerpApiJobContext({ ...v2Desktop, query_id: 'bad id!' }), /query_id is invalid/u);
  assert.throws(() => requireSerpApiJobContext({ ...v2Mobile, location: ' Istanbul' }), /location is invalid/u);
  assert.throws(() => requireSerpApiJobContext({ ...v2Mobile, location: 'Istanbul\nTurkey' }), /location is invalid/u);
  assert.throws(() => requireSerpApiJobContext({ ...v2Desktop, contract_version: 3 }), /contract version/u);
  // Required sections without a verified normalizer are refused by name; verified sections are accepted.
  assert.throws(() => requireSerpApiJobContext({ ...v2Desktop, requested_sections: ['ORGANIC_TOP10', 'SHOPPING', 'LOCAL'] }),
    /cannot be normalized by this contract: SHOPPING, LOCAL\./u);
  assert.doesNotThrow(() => requireSerpApiJobContext({ ...v2Desktop, requested_sections: ['ORGANIC_TOP10', 'ANSWER_BOX', 'AI_OVERVIEW', 'PAID_ADS', 'IMAGE', 'VIDEO'] }));
  // Optional sections never refuse a request, and cannot repeat a required section.
  assert.doesNotThrow(() => requireSerpApiJobContext({ ...v2Desktop, optional_sections: ['SHOPPING', 'LOCAL', 'ORGANIC_DATES', 'OTHER_SERP_FEATURES'] }));
  assert.throws(() => requireSerpApiJobContext({ ...v2Desktop, optional_sections: ['ORGANIC_TOP10'] }), /optional sections are invalid/u);

  // Parser: normalized organic, PAA (answer = snippet, source link = link) and related searches; unnormalized sections are observed, not invented.
  const expected = requireSerpApiJobContext(v2Desktop, v2Desktop.job_key);
  const organic = Array.from({ length: 12 }, (_, index) => ({
    position: index + 1, title: `Başlık ${index + 1}`, link: `https://site${index + 1}.example.com/yol`, snippet: `Özet ${index + 1}`,
  }));
  const body = {
    search_metadata: { status: 'Success', id: 'search-1' },
    search_parameters: { q: 'ficus çeşitleri', gl: 'tr', hl: 'tr', device: 'desktop', engine: 'google', start: 0, num: '10' },
    organic_results: organic,
    related_questions: [{ question: 'Ficus nasıl sulanır?', snippet: 'Haftada bir sulayın.', link: 'https://kaynak.example.com/sulama' }],
    related_searches: [{ query: 'ficus bakımı', link: 'https://www.google.com/search?q=ficus+bakimi', block_position: 'bottom' }],
    answer_box: { type: 'organic_result', title: 'Ficus', snippet: 'Kısa cevap' },
    ads: [],
    shopping_results: undefined,
  };
  const parsed = parseSerpApiResponse(body, expected);
  const organicRows = parsed.rows.filter((row) => row.result_type === 'ORGANIC');
  assert.equal(organicRows.length, 10, 'organic normalization keeps the first ten results');
  assert.equal(organicRows[0].position, 1);
  assert.equal(organicRows[0].domain, 'site1.example.com');
  assert.equal(organicRows[0].snippet, 'Özet 1');
  const paaRows = parsed.rows.filter((row) => row.result_type === 'PAA');
  assert.equal(paaRows.length, 1);
  assert.equal(paaRows[0].paa, 'Ficus nasıl sulanır?');
  assert.equal(paaRows[0].snippet, 'Haftada bir sulayın.');
  assert.equal(paaRows[0].url, 'https://kaynak.example.com/sulama', 'PAA source link is the observed link');
  const relatedRows = parsed.rows.filter((row) => row.result_type === 'RELATED_SEARCH');
  assert.equal(relatedRows.length, 1);
  assert.equal(relatedRows[0].related_query, 'ficus bakımı');
  assert.equal(relatedRows[0].position, null, 'related searches never receive an organic position');
  // Organic, PAA and related searches stay distinct; no paid rows exist because no ads were normalized.
  assert.equal(parsed.rows.some((row) => row.result_type === 'PAID_AD'), false);

  const observed = parsed.section_observations;
  assert.equal(observed.ORGANIC_TOP10, 'NORMALIZED');
  assert.equal(observed.PAA, 'NORMALIZED');
  assert.equal(observed.RELATED_SEARCHES, 'NORMALIZED');
  assert.equal(observed.RAW_METADATA, 'NORMALIZED');
  assert.equal(observed.ANSWER_BOX, 'NORMALIZED', 'a documented organic_result answer box is normalized');
  assert.equal(observed.PAID_ADS, 'EMPTY_OBSERVED', 'an empty ads array is an observed empty result');
  assert.equal(observed.AI_OVERVIEW, 'NOT_RETURNED', 'absent AI overview is not reported as observed empty');
  assert.equal(observed.SHOPPING, 'NOT_RETURNED');
  assert.equal(observed.ORGANIC_DATES, 'NOT_RETURNED', 'no organic date is derived when the provider returns none');
  assert.equal(observed.VIDEO, 'NOT_RETURNED');

  // A returned organic date is observed, never silently normalized.
  const dated = parseSerpApiResponse({ ...body, organic_results: [{ ...organic[0], date: '3 Eki 2025' }] }, expected);
  assert.equal(dated.section_observations.ORGANIC_DATES, 'RETURNED_RAW_ONLY');
  assert.equal(dated.rows.find((row) => row.result_type === 'ORGANIC').date, undefined, 'no date is derived into rows');

  // Empty related searches are observed empty, distinct from an absent key.
  const emptyRelated = parseSerpApiResponse({ ...body, related_searches: [] }, expected);
  assert.equal(emptyRelated.section_observations.RELATED_SEARCHES, 'EMPTY_OBSERVED');
  assert.equal(emptyRelated.rows.filter((row) => row.result_type === 'RELATED_SEARCH').length, 0);
  const absentRelated = parseSerpApiResponse({ ...body, related_searches: undefined }, expected);
  assert.equal(absentRelated.section_observations.RELATED_SEARCHES, 'NOT_RETURNED');

  // Device and query identity are enforced: a desktop response never satisfies a mobile Job.
  assert.throws(() => parseSerpApiResponse({ ...body, search_parameters: { ...body.search_parameters, q: 'salon bitkisi', device: 'desktop' } },
    requireSerpApiJobContext(v2Mobile, v2Mobile.job_key)), (error) => error instanceof SerpApiParseError && error.code === 'CONTEXT_MISMATCH');
  assert.throws(() => parseSerpApiResponse({ ...body, search_parameters: { ...body.search_parameters, q: 'başka sorgu' } }, expected),
    (error) => error instanceof SerpApiParseError && error.code === 'QUERY_MISMATCH');

  // Legacy normalization is unchanged: no section observations and no version-2 rows.
  const legacyParsed = parseSerpApiResponse(body, requireSerpApiJobContext(legacyContext, legacyContext.job_key));
  assert.equal(legacyParsed.section_observations, undefined);
  assert.equal(legacyParsed.rows.some((row) => row.result_type === 'RELATED_SEARCH'), false);

  // Sponsored results: documented ad fields are normalized; hotel and vehicle formats without title/link stay raw-only.
  const paidBody = {
    search_metadata: { status: 'Success' },
    search_parameters: { q: 'salon bitkisi', gl: 'tr', hl: 'tr', device: 'desktop', engine: 'google', start: 0 },
    organic_results: [{ position: 1, title: 'Organik', link: 'https://organik.example.com/a', snippet: 'Organik özet' }],
    ads: [
      { position: 1, block_position: 'top', title: 'Salon Bitkisi Satın Al', link: 'https://www.reklam.example.com/satin-al?gclid=abc',
        displayed_link: 'reklam.example.com', tracking_link: 'https://www.google.com/aclk?sa=l', description: 'Ücretsiz kargo ile.',
        source: 'Reklam Mağazası', sitelinks: [{ title: 'Fiyatlar', link: 'https://reklam.example.com/fiyat' }], extensions: ['Kargo'] },
      { position: 2, block_position: 'bottom', price: '1.200 TL', rating: 4.5, reviews: 12 },
    ],
  };
  const paid = parseSerpApiResponse(paidBody, requireSerpApiJobContext({ ...v2Desktop, query: 'salon bitkisi', requested_sections: ['ORGANIC_TOP10', 'PAID_ADS'] }, v2Desktop.job_key));
  const adRows = paid.rows.filter((row) => row.result_type === 'PAID_AD');
  assert.equal(adRows.length, 1, 'only the text ad with title and link is normalized');
  assert.equal(adRows[0].position, 1);
  assert.equal(adRows[0].title, 'Salon Bitkisi Satın Al');
  assert.equal(adRows[0].url, 'https://www.reklam.example.com/satin-al?gclid=abc');
  assert.equal(adRows[0].attributes.description, 'Ücretsiz kargo ile.');
  assert.equal(adRows[0].attributes.advertiser, 'Reklam Mağazası');
  assert.equal(adRows[0].attributes.display_url, 'reklam.example.com');
  assert.equal(adRows[0].attributes.tracking_url, 'https://www.google.com/aclk?sa=l');
  assert.equal(adRows[0].attributes.block_position, 'top');
  assert.equal(paid.section_observations.PAID_ADS, 'PARTIALLY_NORMALIZED', 'the hotel-format ad is preserved raw-only, not normalized');
  assert.equal(paid.rows.filter((row) => row.result_type === 'ORGANIC').length, 1, 'organic rows are never paid rows');
  assert.equal(paid.rows.filter((row) => row.result_type === 'PAID_AD' && row.domain === 'organik.example.com').length, 0);
  const onlyHotel = parseSerpApiResponse({ ...paidBody, ads: [paidBody.ads[1]] }, requireSerpApiJobContext({ ...v2Desktop, query: 'salon bitkisi' }, v2Desktop.job_key));
  assert.equal(onlyHotel.section_observations.PAID_ADS, 'RETURNED_RAW_ONLY');
  assert.equal(parseSerpApiResponse({ ...paidBody, ads: [] }, requireSerpApiJobContext({ ...v2Desktop, query: 'salon bitkisi' }, v2Desktop.job_key)).section_observations.PAID_ADS, 'EMPTY_OBSERVED');

  // Answer box: documented types are normalized; undocumented provider types are preserved as raw-only and never guessed.
  const answerContext = requireSerpApiJobContext({ ...v2Desktop, query: 'ficus çeşitleri' }, v2Desktop.job_key);
  const calc = parseSerpApiResponse({ ...body, answer_box: { type: 'calculator_result', problem: '2+2', result: 4 } }, answerContext);
  assert.equal(calc.section_observations.ANSWER_BOX, 'NORMALIZED');
  assert.equal(calc.rows.find((row) => row.result_type === 'ANSWER_BOX').attributes.answer, '4');
  const weather = parseSerpApiResponse({ ...body, answer_box: { type: 'weather_result', temperature: '24', unit: 'Celsius' } }, answerContext);
  assert.equal(weather.section_observations.ANSWER_BOX, 'RETURNED_RAW_ONLY', 'an undocumented answer box type is never reported as normalized');
  assert.equal(weather.rows.some((row) => row.result_type === 'ANSWER_BOX'), false);
  const listed = parseSerpApiResponse({ ...body, answer_box: undefined, answer_box_list: [{ type: 'time', result: '10:00', date: '27 Ekim 2026' }, { type: 'hotels' }] }, answerContext);
  assert.equal(listed.section_observations.ANSWER_BOX, 'PARTIALLY_NORMALIZED');
  assert.equal(listed.rows.filter((row) => row.result_type === 'ANSWER_BOX').length, 1);

  // Images and videos: documented flat and array fields are normalized; no image position is invented; video position is kept when returned.
  const mediaBody = {
    search_metadata: { status: 'Success' },
    search_parameters: { q: 'ficus çeşitleri', gl: 'tr', hl: 'tr', device: 'desktop', engine: 'google', start: 0 },
    organic_results: [], inline_images: [{ link: 'https://foto.example.com/p', source: 'foto', thumbnail: 'https://img.example.com/t.jpg', original: 'https://img.example.com/o.jpg', title: 'Ficus', source_name: 'Foto Sitesi' }],
    inline_videos: [{ position: 1, title: 'Ficus bakımı', link: 'https://video.example.com/v', thumbnail: 'https://img.example.com/v.jpg', channel: 'Bahçe', duration: '5:12', platform: 'YouTube', date: '2 gün önce',
      key_moments: [{ time: '1:02', title: 'Sulama', link: 'https://video.example.com/v?t=62', thumbnail: 'https://img.example.com/k.jpg', percentage: 20 }] }],
  };
  const media = parseSerpApiResponse(mediaBody, answerContext);
  const imageRow = media.rows.find((row) => row.result_type === 'IMAGE');
  assert.equal(imageRow.position, null, 'image position is never invented');
  assert.equal(imageRow.attributes.image_url, 'https://img.example.com/o.jpg');
  assert.equal(imageRow.attributes.source_name, 'Foto Sitesi');
  const videoRow = media.rows.find((row) => row.result_type === 'VIDEO');
  assert.equal(videoRow.position, 1);
  assert.equal(videoRow.attributes.platform, 'YouTube');
  assert.equal(videoRow.attributes.key_moments.length, 1);
  assert.equal(media.section_observations.IMAGE, 'NORMALIZED');
  assert.equal(media.section_observations.VIDEO, 'NORMALIZED');
  assert.equal(parseSerpApiResponse({ ...mediaBody, inline_images: [] }, answerContext).section_observations.IMAGE, 'EMPTY_OBSERVED');

  // AI Overview: embedded text is normalized; a page_token alone is deferred and never fetched; a missing key is not reported as empty.
  const embedded = parseSerpApiResponse({ ...body, ai_overview: { text_blocks: [
    { type: 'paragraph', snippet: 'Ficus parlak ışık sever.', reference_indexes: [0] },
    { type: 'list', list: [{ title: 'Sulama' }] },
  ], references: [{ index: 0, title: 'Bahçe Rehberi', link: 'https://rehber.example.com/ficus', source: 'Rehber', snippet: 'Kaynak özeti' }] } }, answerContext);
  assert.equal(embedded.section_observations.AI_OVERVIEW, 'PARTIALLY_NORMALIZED', 'the list block is preserved raw-only');
  assert.equal(embedded.rows.filter((row) => row.result_type === 'AI_OVERVIEW').length, 1);
  assert.equal(embedded.rows.find((row) => row.result_type === 'AI_OVERVIEW_REFERENCE').url, 'https://rehber.example.com/ficus');
  const deferred = parseSerpApiResponse({ ...body, ai_overview: { page_token: 'token-not-fetched', serpapi_link: 'https://serpapi.com/search?engine=google_ai_overview' } }, answerContext);
  assert.equal(deferred.section_observations.AI_OVERVIEW, 'DEFERRED_NOT_FETCHED');
  assert.equal(deferred.rows.some((row) => row.result_type === 'AI_OVERVIEW'), false, 'deferred AI Overview content is never synthesized');
  assert.equal(parseSerpApiResponse(body, answerContext).section_observations.AI_OVERVIEW, 'NOT_RETURNED');

  // A malformed optional link makes only its item raw-only; the rest of the response still normalizes and nothing is thrown.
  const malformed = parseSerpApiResponse({ ...mediaBody, inline_images: [{ link: 'javascript:alert(1)', title: 'Zararlı' }, { link: 'https://foto.example.com/ok', title: 'Tamam' }] }, answerContext);
  assert.equal(malformed.section_observations.IMAGE, 'PARTIALLY_NORMALIZED');
  assert.equal(malformed.rows.filter((row) => row.result_type === 'IMAGE').length, 1);
  assert.equal(malformed.organic_count, 0);

  // Optional features: shopping, local results and dates are preserved raw-only; their absence is not a failure.
  const optionalBody = { ...body, shopping_results: [{ title: 'Ürün' }], local_results: { places: [] } };
  const optional = parseSerpApiResponse(optionalBody, answerContext);
  assert.equal(optional.section_observations.SHOPPING, 'RETURNED_RAW_ONLY');
  assert.equal(optional.section_observations.LOCAL, 'EMPTY_OBSERVED');
  assert.equal(optional.section_observations.OTHER_SERP_FEATURES, 'NOT_RETURNED');

  // Job plans: Blog B06 is 27 desktop Jobs; Ads is 12 queries × desktop and mobile = 24 Jobs. Unsupported sections are refused.
  const blogQueries = Array.from({ length: 27 }, (_, index) => ({
    job_key: `B06-SERP-${String(index + 1).padStart(3, '0')}`, query: `sorgu ${index + 1}`, query_id: `B06-SERP-${String(index + 1).padStart(3, '0')}`,
  }));
  const blogPlans = createSerpApiV2JobPlans({ queries: blogQueries, devices: ['desktop'], requested_sections: ['ORGANIC_TOP10', 'PAA', 'RELATED_SEARCHES', 'RAW_METADATA'] }, SNAPSHOT);
  assert.equal(blogPlans.length, 27);
  assert.equal(new Set(blogPlans.map((plan) => plan.job_key)).size, 27);
  assert.ok(blogPlans.every((plan) => plan.source_context.device === 'desktop' && plan.source_context.num === 10));
  assert.throws(() => createSerpApiV2JobPlans({ queries: blogQueries, devices: ['desktop'],
    requested_sections: ['ORGANIC_TOP10', 'ANSWER_BOX', 'SHOPPING', 'LOCAL', 'ORGANIC_DATES'] }, SNAPSHOT),
  /SHOPPING, LOCAL, ORGANIC_DATES/u);

  const adsQueries = ['salon bitkisi', 'salon çiçeği', 'saksı çiçeği', 'büyük salon bitkileri', 'büyük salon bitkisi', 'starliçe',
    'deve tabanı', 'monstera', 'paşa kılıcı', 'antoryum', 'starliçe satın al', 'canlı bitki satın al']
    .map((query, index) => ({ job_key: `ADS-SERP-${String(index + 1).padStart(3, '0')}`, query, query_id: `ADS-SERP-${String(index + 1).padStart(3, '0')}` }));
  const adsPlans = createSerpApiV2JobPlans({ queries: adsQueries, devices: ['desktop', 'mobile'], location: 'Istanbul, Istanbul, Turkey',
    requested_sections: ['ORGANIC_TOP10', 'PAA', 'RAW_METADATA'] }, SNAPSHOT);
  assert.equal(adsPlans.length, 24, '12 queries × 2 devices');
  assert.equal(new Set(adsPlans.map((plan) => plan.job_key)).size, 24, 'desktop and mobile Jobs never collide');
  assert.equal(adsPlans.filter((plan) => plan.source_context.device === 'mobile').length, 12);
  assert.ok(adsPlans.every((plan) => plan.source_context.location === 'Istanbul, Istanbul, Turkey' && plan.job_key.endsWith(plan.source_context.device)));
  assert.throws(() => createSerpApiV2JobPlans({ queries: adsQueries, devices: ['desktop', 'mobile'], location: 'Istanbul, Istanbul, Turkey',
    requested_sections: ['ORGANIC_TOP10', 'PAID_ADS', 'OTHER_SERP_FEATURES'] }, SNAPSHOT), /OTHER_SERP_FEATURES/u);
  assert.throws(() => createSerpApiV2JobPlans({ queries: adsQueries, devices: [], requested_sections: ['ORGANIC_TOP10'] }, SNAPSHOT), /devices must be/u);
  assert.throws(() => createSerpApiV2JobPlans({ queries: adsQueries, devices: ['desktop', 'desktop'], requested_sections: ['ORGANIC_TOP10'] }, SNAPSHOT), /devices must be/u);

  // Legacy job planning still produces the accepted desktop-only contexts.
  const legacyPlans = createSerpApiJobPlans([{ job_key: 'SERP-LEGACY-001', query: 'ficus' }], SNAPSHOT);
  assert.equal(legacyPlans[0].source_context.contract_version, undefined);
  assert.equal(legacyPlans[0].source_context.device, 'desktop');

  // The validated context is re-created exactly, so persisted contexts keep identical meaning.
  const roundTrip = createSerpApiJobContext(adsPlans[1].source_context);
  assert.deepEqual(roundTrip, adsPlans[1].source_context);

  fs.writeFileSync(path.join(workRoot, 'serpapi-v2-summary.json'), JSON.stringify({
    blog_jobs: blogPlans.length, ads_jobs: adsPlans.length, ads_desktop: 12, ads_mobile: 12,
    normalized: ['ORGANIC_TOP10', 'PAA', 'RELATED_SEARCHES', 'RAW_METADATA'],
  }, null, 2));
  console.log('PASS SERPAPI-V2-CONTRACT-001: explicit desktop/mobile and location requests; legacy request unchanged; normalized organic/PAA/related searches with observed-empty and not-returned distinctions; unsupported sections refused by name; Blog 27 and Ads 24 Job plans');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
