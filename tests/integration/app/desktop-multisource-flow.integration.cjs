const assert = require('node:assert/strict');

const {
  DesktopMultiSourceController,
} = require(`${process.argv[2]}/main/app/desktop-multisource-controller.js`);
const { DesktopExecutionService } = require(`${process.argv[2]}/main/app/desktop-execution-service.js`);
const { CollectionOrchestrator } = require(`${process.argv[2]}/main/core/collection-orchestrator.js`);
const { RunManager } = require(`${process.argv[2]}/main/core/run-manager.js`);

const {
  isDesktopReviewedRunDraft,
} = require(
  `${process.argv[2]}/shared/desktop-multisource.js`,
);

let resolveDesktopDatePolicy =
  () => null;

let formatLocalReferenceDate =
  null;

try {
  ({
    resolveDesktopDatePolicy,
    formatLocalReferenceDate,
  } = require(
    `${process.argv[2]}/shared/desktop-run-resolution.js`,
  ));
} catch (error) {
  if (
    !error
    || error.code !== 'MODULE_NOT_FOUND'
  ) {
    throw error;
  }
}

const READY = (workspace_id, source_id) => ({ workspace_id, source_id, readiness_status: 'READY', checked_at: '2026-09-11T00:00:00.000Z', message: null });

const createFixture = (
  now = () =>
    new Date(
      '2026-09-14T09:30:00.000Z',
    ),
  sourceOrder = [
    'google-trends',
    'google-search-console-query-page',
    'serpapi',
    'ikas-products',
  ],
  connectionRecords = [],
  availableCredentialRefs = new Set(),
  useProductionPlanner = false,
) => {
  const workspaces = [
    { workspace_id: 'ws_a', workspace_name: 'A', created_at: '2026-09-11T00:00:00.000Z' },
    { workspace_id: 'ws_b', workspace_name: 'B', created_at: '2026-09-11T00:00:01.000Z' },
  ];
  const presets = new Map([
    ['ws_a', [{ preset_id: 'sp_a', workspace_id: 'ws_a', preset_name: 'Blog', reusable_configuration: { api_key: 'do-not-leak', sources: { 'google-trends': { included: true, query_groups: [{ query_group_id: 'GT-01' }] }, serpapi: { included: true, queries: [{ query: 'ficus' }] }, 'ikas-products': { included: true, file_path: '/tmp/products.xlsx' } } }, created_at: '2026-09-11T00:00:00.000Z', updated_at: '2026-09-11T00:00:00.000Z' }]],
    ['ws_b', []],
  ]);
  const reservations = [];
  const executions = [];
  const repository = {
    listWorkspaces: () => workspaces,
    getWorkspace: (workspace_id) => workspaces.find((w) => w.workspace_id === workspace_id) || null,
    listSavedCollectionPresets: (workspace_id) => presets.get(workspace_id) || [],
    getSavedCollectionPreset: (workspace_id, preset_id) => (presets.get(workspace_id) || []).find((p) => p.preset_id === preset_id) || null,
    getLastRunSettings: () => null,
    listSourceConnections: (workspace_id) =>
      connectionRecords.filter(
        (connection) =>
          connection.workspace_id === workspace_id,
      ),
    createSavedCollectionPreset: (input) => {
      const collection = presets.get(input.workspace_id) || [];
      const preset = {
        preset_id: `sp_${collection.length + 1}`,
        workspace_id: input.workspace_id,
        preset_name: input.preset_name,
        reusable_configuration: input.reusable_configuration,
        created_at: '2026-09-11T00:00:02.000Z',
        updated_at: '2026-09-11T00:00:02.000Z',
      };
      collection.push(preset);
      presets.set(input.workspace_id, collection);
      return preset;
    },
    updateSavedCollectionPreset: (input) => {
      const collection = presets.get(input.workspace_id) || [];
      const index = collection.findIndex((preset) => preset.preset_id === input.preset_id);
      if (index < 0) throw new Error(`Preset ${input.preset_id} not found`);
      const updated = {
        ...collection[index],
        preset_name: input.preset_name,
        reusable_configuration: input.reusable_configuration,
        updated_at: '2026-09-11T00:00:03.000Z',
      };
      collection[index] = updated;
      return updated;
    },
    deleteSavedCollectionPreset: (workspace_id, preset_id) => {
      const collection = presets.get(workspace_id) || [];
      const next = collection.filter((preset) => preset.preset_id !== preset_id);
      if (next.length === collection.length) {
        throw new Error(`Preset ${preset_id} not found`);
      }
      presets.set(workspace_id, next);
    },
    reserveRunFromJobPlans: (input) => {
      reservations.push(input);
      return { run: { run_id: 'rr_1', workspace_id: input.workspace_id, run_status: 'PENDING' }, jobs: input.job_plans.map((plan, i) => ({ job_id: `job_${i}`, ...plan, execution_status: 'PENDING' })) };
    },
  };
  const readiness = {
    getReadiness: async (workspace_id, source_id) => READY(workspace_id, source_id),
  };
  const controller = new DesktopMultiSourceController({
    repository,
    readiness,
    credential_availability: {
      hasCredential:
        async (credential_ref) =>
          availableCredentialRefs.has(
            credential_ref,
          ),
    },
    application_version: 'test',
    source_order: sourceOrder,
    ...(useProductionPlanner ? {} : {
      job_planner: (source_id, source_config) => [{ source_id, job_key: `${source_id}-job`, query_group_id: null, source_context: { source_config } }],
    }),
    execute_run: async (run_id) => executions.push(run_id),
    now,
  });
  return { controller, repository, reservations, executions };
};

async function main() {
  // KWP account identity must use its own canonical Workspace connection.
  {
    const source = 'google-keyword-planner';
    const customer = '1234566003';
    const connection = { workspace_id: 'ws_a', source_id: source,
      credential_ref: 'kwp-fixture', safe_metadata: { customer_id: '123-456-6003' } };
    const connections = [connection, { workspace_id: 'ws_a', source_id: 'google-ads-search-terms',
      credential_ref: 'other-ads', safe_metadata: { customer_id: '9999999999' } }];
    let clock = new Date('2026-10-21T09:30:00.000Z');
    const { controller, reservations, executions } = createFixture(
      () => clock, [source], connections,
      new Set(['kwp-fixture']), true,
    );
    const draft = { workspace_id: 'ws_a', origin: { kind: 'BLANK' }, source_cards: [],
      reusable_configuration: { sources: { [source]: { included: true,
        task_id: 'keyword-planner-historical-metrics', groups: [
          { group_id: 'KWP01', group_name: 'Indoor plants', keywords: ['salon çiçeği'] },
        ] } } } };
    const original = structuredClone(draft);
    const review = await controller.reviewDraft(draft);
    assert.equal(review.can_start, true);
    assert.equal(review.job_count, 1);
    const frozen = review.reviewed_draft.resolved_configuration.sources[source];
    assert.equal(frozen.customer_id, customer, 'Review must freeze the canonical KWP customer, not another Ads account');
    assert.equal(frozen.dataset_type, 'KEYWORD_HISTORICAL_METRICS');
    assert.equal(frozen.groups[0].customer_id, customer);
    assert.equal(frozen.groups[0].requested_date_start, '2025-10-01');
    assert.equal(frozen.groups[0].requested_date_end, '2026-09-30');
    assert.deepEqual(draft, original, 'Review must preserve reusable input');
    for (const mutate of [
      (s) => { delete s.customer_id; },
      (s) => { s.customer_id = '9999999999'; },
      (s) => { delete s.groups[0].customer_id; },
      (s) => { s.groups[0].customer_id = '9999999999'; },
      (s) => { s.groups[0].keywords = ['another keyword']; },
      (s) => { s.groups[0].group_id = 'OTHER'; },
      (s) => { s.dataset_type = 'KEYWORD_IDEAS'; },
      (s) => { s.groups[0].requested_date_start = '2024-10-01'; },
      (s) => { s.groups[0].keyword_plan_network = 'GOOGLE_SEARCH_AND_PARTNERS'; },
    ]) {
      const tampered = structuredClone(review.reviewed_draft);
      mutate(tampered.resolved_configuration.sources[source]);
      await assert.rejects(() => controller.startDraft(tampered), /Keyword Planner.*(account|scope|invalid|changed)/i);
      assert.equal(reservations.length, 0, 'Tampering must fail before reservation');
      assert.equal(executions.length, 0, 'Tampering must fail before execution');
    }
    for (const bad of [undefined, '', 'not-an-id', '9999999999']) {
      connection.safe_metadata.customer_id = bad;
      await assert.rejects(() => controller.startDraft(review.reviewed_draft), /Keyword Planner.*(account|scope|invalid|changed)/i);
      assert.equal(reservations.length, 0, 'Account drift/removal must fail before reservation');
    }
    connection.safe_metadata.customer_id = '123-456-6003';
    connection.credential_ref = null;
    await assert.rejects(() => controller.startDraft(review.reviewed_draft), /Keyword Planner.*(account|scope|invalid|changed)/i);
    connection.credential_ref = 'kwp-fixture';
    for (const mutate of [
      (d) => { d.reusable_configuration.sources[source].customer_id = '9999999999'; },
      (d) => { d.reusable_configuration.sources[source].groups[0].customer_id = '9999999999'; },
    ]) {
      const bad = structuredClone(draft); mutate(bad);
      const blocked = await controller.reviewDraft(bad);
      assert.equal(blocked.can_start, false, 'Conflicting caller customer must block Review');
      await assert.rejects(() => controller.startDraft(bad));
      assert.equal(reservations.length, 0);
    }
    for (const records of [[], [connections[1]], [{ ...connection, workspace_id: 'ws_b' }],
      [{ ...connection, safe_metadata: {} }], [{ ...connection, credential_ref: null }]]) {
      const missing = createFixture(undefined, [source], records, new Set(['kwp-fixture']), true);
      assert.equal((await missing.controller.reviewDraft(draft)).can_start, false,
        'Missing/foreign canonical KWP identity must not fall back to another source');
      await assert.rejects(() => missing.controller.startDraft(draft));
      assert.equal(missing.reservations.length, 0);
    }
    controller.setReadinessEvaluator(async (workspace_id, source_id) => {
      connection.safe_metadata.customer_id = '9999999999';
      return READY(workspace_id, source_id);
    });
    await assert.rejects(() => controller.startDraft(review.reviewed_draft), /Keyword Planner.*(account|scope|changed)/i);
    assert.equal(reservations.length, 0, 'Account changes during asynchronous readiness must fail before reservation');
    assert.equal(executions.length, 0);
    connection.safe_metadata.customer_id = '123-456-6003';
    controller.setReadinessEvaluator(async (workspace_id, source_id) => READY(workspace_id, source_id));
    clock = new Date('2026-11-01T09:30:00.000Z');
    await controller.startDraft(review.reviewed_draft);
    assert.equal(reservations.length, 1);
    assert.equal(reservations[0].job_plans[0].source_context.customer_id, customer);
    assert.deepEqual(reservations[0].job_plans[0].source_context, frozen.groups[0]);
    console.log('PASS KWP-CUSTOMER-BINDING: canonical account, frozen Jobs, drift and tamper rejection before reservation');
  }
  // P2-02: a separate task freezes three v3 Jobs from the Workspace Ads account.
  {
    const adsConnections = [{ workspace_id: 'ws_a', source_id: 'google-ads-search-reporting',
      credential_ref: 'ads-fixture', safe_metadata: { customer_id: '123-456-7890' } }];
    const { controller, reservations } = createFixture(
      undefined,
      ['google-ads-search-reporting'],
      adsConnections,
      new Set(['ads-fixture']),
      true,
    );
    const config = { included: true, task_id: 'google-ads-conversion-date-performance',
      requested_date_start: '2026-09-01', requested_date_end: '2026-09-07' };
    const draft = { workspace_id: 'ws_a', origin: { kind: 'BLANK' },
      reusable_configuration: { sources: { 'google-ads-search-reporting': config } }, source_cards: [] };
    assert.equal((await controller.getWorkspaceConnections('ws_a'))
      .find((connection) => connection.source_id === 'google-ads-search-reporting').customer_id,
    '1234567890');
    const review = await controller.reviewDraft(draft);
    assert.equal(review.can_start, true);
    assert.equal(review.job_count, 3);
    assert.equal(review.reviewed_draft.task_id, 'google-ads-conversion-date-performance');
    assert.equal(review.reviewed_draft.resolved_configuration.sources['google-ads-search-reporting'].customer_id, '1234567890');
    assert.equal(config.customer_id, undefined, 'Review must not rewrite reusable configuration');
    await controller.startDraft(review.reviewed_draft);
    assert.equal(reservations.length, 1);
    assert.deepEqual(reservations[0].job_plans.map((plan) => plan.job_key),
      ['CAMPAIGN_PERFORMANCE', 'AD_GROUP_PERFORMANCE', 'KEYWORD_PERFORMANCE']);
    assert.ok(reservations[0].job_plans.every((plan) => plan.source_context.dataset_schema_version === 3));
    adsConnections[0].safe_metadata.customer_id = '999-999-9999';
    await assert.rejects(() => controller.startDraft(review.reviewed_draft), /account changed/u);
    assert.equal(reservations.length, 1, 'A changed account must not reserve another Run');
    const mixed = await controller.reviewDraft({ ...draft, reusable_configuration: { sources: {
      'google-ads-search-reporting': { ...config, tasks: ['google-ads-search-reporting', 'google-ads-conversion-date-performance'] },
    } } });
    assert.equal(mixed.can_start, false);
    assert.deepEqual(mixed.planning_blocking_sources, ['google-ads-search-reporting']);
    assert.match(mixed.planning_blocking_reasons.join(' '), /standard and conversion-date.*same Run/u);
    const reverseMixed = await controller.reviewDraft({ ...draft, reusable_configuration: { sources: {
      'google-ads-search-reporting': { included: true, task_id: 'google-ads-search-reporting',
        customer_id: '9999999999', requested_date_start: '2026-09-01', requested_date_end: '2026-09-07',
        datasets: ['CAMPAIGN_PERFORMANCE'],
        tasks: ['google-ads-search-reporting', 'google-ads-conversion-date-performance'] },
    } } });
    assert.equal(reverseMixed.can_start, false);
    assert.match(reverseMixed.planning_blocking_reasons.join(' '), /standard and conversion-date.*same Run/u);
    const multiFixture = createFixture(undefined,
      ['google-ads-search-reporting', 'serpapi'], adsConnections, new Set(['ads-fixture']), true);
    const multiReview = await multiFixture.controller.reviewDraft({ ...draft, reusable_configuration: {
      sources: { 'google-ads-search-reporting': { ...config, customer_id: '9999999999',
        datasets: ['CAMPAIGN_PERFORMANCE', 'AD_GROUP_PERFORMANCE', 'KEYWORD_PERFORMANCE'],
        dataset_schema_version: 3 }, serpapi: { included: true, queries: [] } },
    } });
    assert.equal(multiReview.can_start, false);
    assert.match(multiReview.planning_blocking_reasons.join(' '), /separate task.*multi-source/u);
  }

  // P2-01: Real planner preserves GSC country scope in a multi-source Run.
  {
    const gscConnection = [{
      workspace_id: 'ws_a',
      source_id: 'google-search-console-query-page',
      credential_ref: 'gsc-fixture',
      safe_metadata: { site_url: 'sc-domain:bitkimark.com' },
    }];

    const {
      controller: gscController,
      reservations: gscReservations,
    } = createFixture(
      undefined,
      ['google-search-console-query', 'google-search-console-query-page'],
      gscConnection,
      new Set(['gsc-fixture']),
      true,
    );

    const draft = {
      workspace_id: 'ws_a',
      origin: { kind: 'SAVED_PRESET', preset_id: 'sp_a' },
      reusable_configuration: {
        sources: {
          'google-search-console-query': {
            included: true,
            task_id: 'gsc-query-current-previous-28-days',
          },
          'google-search-console-query-page': {
            included: true,
            site_url: 'sc-domain:bitkimark.com',
            tasks: [
              {
                task_id: 'gsc-query-page-current-28-days',
                date_policy: 'TODAY_MINUS_28_TO_YESTERDAY',
              },
              {
                task_id: 'gsc-current-90-days',
                date_policy: 'TODAY_MINUS_90_TO_YESTERDAY',
              },
            ],
          },
        },
      },
      source_cards: [],
    };

    const review = await gscController.reviewDraft(draft);

    assert.equal(review.can_start, true);
    assert.equal(review.job_count, 4);
    assert.deepEqual(review.planning_blocking_sources, []);
    assert.ok(review.reviewed_draft);

    const sources = review.reviewed_draft
      .resolved_configuration.sources;

    for (const sourceId of [
      'google-search-console-query',
      'google-search-console-query-page',
    ]) {
      assert.equal(
        sources[sourceId].country_filter,
        'TUR',
        'Both resolved GSC sources must freeze country=TUR.',
      );
    }

    assert.equal(
      sources['google-search-console-query-page'].date_ranges.length,
      2,
      'Query Page multi-task Review must retain two date ranges.',
    );
    assert.equal(
      sources['google-search-console-query-page'].site_url,
      'sc-domain:bitkimark.com',
      'Query Page Review must freeze the explicitly selected Domain property.',
    );

    await gscController.startDraft(review.reviewed_draft);

    assert.equal(gscReservations.length, 1);
    const plans = gscReservations[0].job_plans;
    assert.equal(plans.length, 4);

    assert.equal(
      plans.filter((plan) =>
        plan.source_id === 'google-search-console-query').length,
      2,
    );
    assert.equal(
      plans.filter((plan) =>
        plan.source_id === 'google-search-console-query-page').length,
      2,
    );

    for (const plan of plans) {
      assert.equal(
        plan.source_context.country_filter,
        'TUR',
        'Every reserved GSC Job must preserve its reviewed country scope.',
      );
      assert.equal(
        plan.source_context.site_url,
        'sc-domain:bitkimark.com',
        'Every reserved GSC Job must retain the reviewed site.',
      );
    }

    console.log(
      'PASS P2-01-GSC-MULTISOURCE: four provider-native Jobs preserve reviewed country scope',
    );
  }

  // P1-08: Real production planner rejects empty provider inputs.
  {
    const {
      controller: productionPlannerController,
      reservations: productionReservations,
    } = createFixture(
      undefined,
      ['google-keyword-planner', 'bitkimark-sitemap', 'serpapi'],
      [],
      new Set(),
      true,
    );

    const emptyProviderDraft = {
      workspace_id: 'ws_a',
      origin: { kind: 'SAVED_PRESET', preset_id: 'sp_a' },
      reusable_configuration: {
        sources: {
          'google-keyword-planner': {
            included: true,
            task_id: 'keyword-planner-historical-metrics',
            groups: [],
          },
          'bitkimark-sitemap': {
            included: true,
            task_id: 'bitkimark-sitemap',
            sitemaps: [],
          },
          serpapi: {
            included: true,
            task_id: 'serpapi-serp-snapshot',
            queries: [],
          },
        },
      },
      source_cards: [],
    };

    const emptyProviderReview =
      await productionPlannerController.reviewDraft(emptyProviderDraft);

    assert.equal(
      emptyProviderReview.job_count,
      0,
      'Empty provider requests must produce zero production JobPlans.',
    );

    assert.deepEqual(
      emptyProviderReview.planning_blocking_sources,
      ['google-keyword-planner', 'bitkimark-sitemap', 'serpapi'],
      'Each included source without planned Jobs must be identified.',
    );

    assert.equal(
      emptyProviderReview.can_start,
      false,
      'Empty provider requests must block Start.',
    );

    await assert.rejects(
      () => productionPlannerController.startDraft(emptyProviderDraft),
      /not ready/i,
      'An unplanned provider draft must not reserve or start a Run.',
    );

    assert.equal(
      productionReservations.length,
      0,
      'Blocked planning must not reserve any Jobs.',
    );

    console.log(
      'PASS P1-08-PLANNER-EMPTY: production planner blocks empty provider requests',
    );
  }

  // P1-08: Real planner receives the actual Saved Preset input shapes.
  {
    const { BITKIMARK_VERIFIED_SITEMAP_URLS } = require(
      `${process.argv[2]}/shared/bitkimark-sitemap.js`,
    );

    assert.ok(
      BITKIMARK_VERIFIED_SITEMAP_URLS.length >= 2,
      'The verified sitemap contract must provide a root and child.',
    );

    const [rootUrl, childUrl] = BITKIMARK_VERIFIED_SITEMAP_URLS;

    const {
      controller: validPlannerController,
      reservations: validReservations,
    } = createFixture(
      undefined,
      ['google-keyword-planner', 'bitkimark-sitemap', 'serpapi'],
      [{ workspace_id: 'ws_a', source_id: 'google-keyword-planner', credential_ref: 'kwp-fixture',
        safe_metadata: { customer_id: '123-456-6003' } },
      { workspace_id: 'ws_a', source_id: 'google-ads-search-terms', credential_ref: 'other-ads',
        safe_metadata: { customer_id: '9999999999' } }],
      new Set(['kwp-fixture']),
      true,
    );

    // Match the exact reusable input shapes saved by the Preset UI.
    const validProviderDraft = {
      workspace_id: 'ws_a',
      origin: { kind: 'SAVED_PRESET', preset_id: 'sp_a' },
      reusable_configuration: {
        sources: {
          'google-keyword-planner': {
            included: true,
            task_id: 'keyword-planner-historical-metrics',
            groups: [{
              group_id: 'garden-basics',
              group_name: 'Garden Basics',
              keywords: ['seed packets'],
            }],
          },
          'bitkimark-sitemap': {
            included: true,
            task_id: 'bitkimark-sitemap',
            sitemaps: [
              {
                requested_url: rootUrl,
                expected_host: 'bitkimark.com',
                parent_sitemap_url: null,
              },
              {
                requested_url: childUrl,
                expected_host: 'bitkimark.com',
                parent_sitemap_url: rootUrl,
              },
            ],
          },
          serpapi: {
            included: true,
            task_id: 'serpapi-serp-snapshot',
            queries: [
              { job_key: 'serp-query-one', query: 'first explicit search' },
              { job_key: 'serp-query-two', query: 'second explicit search' },
            ],
          },
        },
      },
      source_cards: [],
    };

    const review = await validPlannerController.reviewDraft(
      validProviderDraft,
    );

    console.log(
      'P1-08 VALID REVIEW:',
      JSON.stringify({
        job_count: review.job_count,
        can_start: review.can_start,
        blocking_sources: review.blocking_sources,
        planning_blocking_sources: review.planning_blocking_sources,
        reviewed_artifact_present: review.reviewed_draft !== null,
      }),
    );

    assert.equal(
      review.job_count,
      5,
      'One KWP group, two sitemaps, and two SERP queries must plan five Jobs.',
    );

    assert.deepEqual(
      review.planning_blocking_sources,
      [],
      'Every included provider must produce its requested Jobs.',
    );

    assert.equal(
      review.can_start,
      true,
      'Complete and ready source requests must permit Start.',
    );

    assert.ok(
      review.reviewed_draft,
      'Review must produce an accepted execution artifact.',
    );

    assert.deepEqual(
      review.reviewed_draft.reusable_configuration.sources,
      validProviderDraft.reusable_configuration.sources,
      'Reviewed artifact must preserve the exact reusable source requests.',
    );

    await validPlannerController.startDraft(
      review.reviewed_draft,
    );

    assert.equal(
      validReservations.length,
      1,
      'Starting the reviewed artifact must create exactly one Run reservation.',
    );

    const plans = validReservations[0].job_plans;

    assert.equal(
      plans.length,
      5,
      'Run reservation must retain all five provider Jobs.',
    );

    const kwpPlans = plans.filter(
      (plan) => plan.source_id === 'google-keyword-planner',
    );

    assert.equal(kwpPlans.length, 1);
    assert.equal(kwpPlans[0].source_context.customer_id, '1234566003', 'Multi-source planning must preserve the canonical KWP account');
    assert.equal(kwpPlans[0].job_key, 'garden-basics');
    assert.equal(kwpPlans[0].source_context.group_id, 'garden-basics');
    assert.deepEqual(
      kwpPlans[0].source_context.keywords,
      ['seed packets'],
    );

    const sitemapPlans = plans.filter(
      (plan) => plan.source_id === 'bitkimark-sitemap',
    );

    assert.deepEqual(
      sitemapPlans.map((plan) => plan.source_context.requested_url),
      [rootUrl, childUrl],
      'Reserved sitemap Jobs must preserve requested URL order.',
    );

    assert.deepEqual(
      sitemapPlans.map((plan) => plan.source_context.parent_sitemap_url),
      [null, rootUrl],
      'Reserved sitemap Jobs must preserve parent provenance.',
    );

    const serpPlans = plans.filter(
      (plan) => plan.source_id === 'serpapi',
    );

    assert.deepEqual(
      serpPlans.map((plan) => ({
        job_key: plan.job_key,
        query: plan.source_context.query,
      })),
      [
        { job_key: 'serp-query-one', query: 'first explicit search' },
        { job_key: 'serp-query-two', query: 'second explicit search' },
      ],
      'Reserved SERP Jobs must preserve explicit IDs and queries.',
    );

    console.log(
      'PASS P1-08-PLANNER-VALID: reviewed source requests reserve provider-native Jobs',
    );
  }

  const multiSourceReviewedArtifact = {
    workspace_id:
      'ws_reviewed_contract',
    task_id:
      null,
    source_id:
      null,
    included_sources: [
      'google-trends',
      'serpapi',
    ],
    reference_date:
      '2026-10-05',
    resolved_at:
      '2026-10-05T09:00:00.000Z',
    reusable_configuration: {
      sources: {
        'google-trends': {
          included: true,
        },
        serpapi: {
          included: true,
        },
      },
    },
    resolved_configuration: {
      sources: {
        'google-trends': {
          included: true,
        },
        serpapi: {
          included: true,
        },
      },
    },
  };

  assert.equal(
    isDesktopReviewedRunDraft(
      multiSourceReviewedArtifact,
    ),
    true,
    'Reviewed artifact contract must accept nullable root task/source identity for a real multi-source Run.',
  );

  assert.equal(
    isDesktopReviewedRunDraft({
      ...multiSourceReviewedArtifact,
      task_id:
        'google-trends-quick-run',
      source_id:
        'google-trends',
      included_sources: [
        'google-trends',
      ],
    }),
    true,
    'Reviewed artifact contract must remain compatible with real single-source task/source identity.',
  );

  const withoutIncludedSources = {
    ...multiSourceReviewedArtifact,
    task_id:
      'google-trends-quick-run',
    source_id:
      'google-trends',
  };
  delete withoutIncludedSources.included_sources;

  assert.equal(
    isDesktopReviewedRunDraft(
      withoutIncludedSources,
    ),
    false,
    'Reviewed artifact contract must reject a missing included_sources collection.',
  );

  assert.equal(
    isDesktopReviewedRunDraft({
      ...multiSourceReviewedArtifact,
      task_id:
        'google-trends-quick-run',
      source_id:
        'google-trends',
      included_sources: [],
    }),
    false,
    'Reviewed artifact contract must reject an empty included_sources collection.',
  );

  assert.equal(
    isDesktopReviewedRunDraft({
      ...multiSourceReviewedArtifact,
      task_id:
        'google-trends-quick-run',
      source_id:
        'google-trends',
      included_sources:
        'google-trends',
    }),
    false,
    'Reviewed artifact contract must reject non-array included_sources.',
  );

  const defaultWorkspaceController =
    new DesktopMultiSourceController({
      repository: {
        listWorkspaces: () => [
          {
            workspace_id:
              'ws_development_migration',
            workspace_name:
              'Development migration workspace',
            created_at:
              '1970-01-01T00:00:00.000Z',
          },
          {
            workspace_id:
              'ws_production',
            workspace_name:
              'Bitkimark Production',
            created_at:
              '2026-09-11T15:55:31.153Z',
          },
        ],
        listSourceConnections:
          () => [],
      },
      readiness: {
        getReadiness:
          async (
            workspace_id,
            source_id,
          ) =>
            READY(
              workspace_id,
              source_id,
            ),
      },
      application_version:
        'test',
    });

  assert.equal(
    defaultWorkspaceController
      .getWorkspaceView()
      .selected_workspace_id,
    'ws_production',
    'Default desktop Workspace must prefer a real Workspace over the migration-compatibility Workspace.',
  );


  const {
    controller:
      initialReadinessController,
  } = createFixture();

  const initialReadinessDraft =
    await initialReadinessController
      .createDraft({
        workspace_id:
          'ws_a',
        origin: {
          kind:
            'BLANK',
        },
      });

  assert.equal(
    initialReadinessDraft
      .source_cards
      .find(
        (card) =>
          card.source_id ===
          'google-trends',
      )
      ?.readiness_status,
    'READY',
    'Blank draft source cards must use current source readiness instead of placeholder CONFIGURATION_REQUIRED.',
  );

  const planningCoverageWorkspace = {
    workspace_id:
      'ws_planning_coverage',
    workspace_name:
      'Planning Coverage',
    created_at:
      '2026-10-04T00:00:00.000Z',
  };

  const planningCoverageController =
    new DesktopMultiSourceController({
      repository: {
        getWorkspace:
          (workspaceId) =>
            workspaceId
              === planningCoverageWorkspace.workspace_id
              ? planningCoverageWorkspace
              : null,
        listWorkspaces:
          () => [planningCoverageWorkspace],
        listSourceConnections:
          () => [],
      },
      readiness: {
        getReadiness:
          async (
            workspaceId,
            sourceId,
          ) =>
            READY(
              workspaceId,
              sourceId,
            ),
      },
      application_version:
        'test',
      source_order: [
        'google-trends',
        'serpapi',
      ],
      job_planner:
        (
          sourceId,
          sourceConfig,
        ) =>
          sourceId === 'google-trends'
            ? [{
                source_id:
                  sourceId,
                job_key:
                  'google-trends-job',
                query_group_id:
                  null,
                source_context:
                  structuredClone(
                    sourceConfig,
                  ),
              }]
            : [],
    });

  const planningCoverageReview =
    await planningCoverageController
      .reviewDraft({
        workspace_id:
          planningCoverageWorkspace
            .workspace_id,
        origin: {
          kind:
            'SAVED_PRESET',
          preset_id:
            'sp_planning_coverage',
        },
        reusable_configuration: {
          sources: {
            'google-trends': {
              included: true,
            },
            serpapi: {
              included: true,
            },
          },
        },
        source_cards: [],
      });

  assert.equal(
    planningCoverageReview.job_count,
    1,
    'Fixture must prove that one included source planned work while the other silently produced zero Jobs.',
  );

  assert.equal(
    planningCoverageReview.can_start,
    false,
    'Preset Review must fail closed when any included source produces zero Jobs.',
  );

  assert.deepEqual(
    planningCoverageReview
      .planning_blocking_sources,
    ['serpapi'],
    'Review must identify the included source that produced zero Jobs without misclassifying it as a readiness blocker.',
  );


  // Cancellation must respect the persisted Job transition contract.
  {
    const run = {
      run_id: 'rr_cancel_contract',
      workspace_id: 'ws_a',
      run_status: 'PENDING',
    };

    const job = {
      job_id: 'job_cancel_contract',
      execution_status: 'PENDING',
    };

    const repository = {
      getRun: () => run,
      listJobs: () => [job],
      transitionJobExecution: (jobId, nextStatus, options = {}) => {
        assert.equal(jobId, job.job_id);
        assert.equal(nextStatus, 'CANCELLED');
        assert.equal(
          options.error_code,
          undefined,
          'CANCELLED must not receive FAILED-only error_code.',
        );
        job.execution_status = nextStatus;
        return job;
      },
      transitionRunStatus: (runId, nextStatus) => {
        assert.equal(runId, run.run_id);
        run.run_status = nextStatus;
        return run;
      },
    };

    const controller = new DesktopMultiSourceController({
      repository,
      readiness: {
        getReadiness: async (workspaceId, sourceId) =>
          READY(workspaceId, sourceId),
      },
      application_version: 'test',
      source_order: ['google-trends'],
    });

    controller.getRunState = () => ({
      run,
      jobs: [job],
      job_attempts: [],
      completed_jobs: 0,
      failed_jobs: 0,
      can_resume: false,
      can_retry: false,
      can_cancel: false,
    });

    await controller.cancelRun(run.run_id);

    assert.equal(run.run_status, 'CANCELLED');
    assert.equal(job.execution_status, 'CANCELLED');

    console.log(
      'PASS DESKTOP-CONTROLLER-CANCEL-CONTRACT-001: cancellation respects persisted transition options',
    );
  }


  // A rejected physical cancellation must not fabricate cancellation.
  {
    const run = {
      run_id: 'rr_cancel_failure',
      workspace_id: 'ws_a',
      run_status: 'RUNNING',
    };

    const job = {
      job_id: 'job_cancel_failure',
      execution_status: 'RUNNING',
    };

    let physicalCancelCalls = 0;

    const repository = {
      getRun: (runId) => runId === run.run_id ? run : null,
      listJobs: (runId) => runId === run.run_id ? [job] : [],
      transitionJobExecution: (jobId, nextStatus) => {
        assert.equal(jobId, job.job_id);
        job.execution_status = nextStatus;
        return job;
      },
      transitionRunStatus: (runId, nextStatus) => {
        assert.equal(runId, run.run_id);
        run.run_status = nextStatus;
        return run;
      },
    };

    const controller = new DesktopMultiSourceController({
      repository,
      readiness: {
        getReadiness: async (workspaceId, sourceId) =>
          READY(workspaceId, sourceId),
      },
      application_version: 'test',
      source_order: ['google-trends'],
      is_run_active: (runId) => runId === run.run_id,
      can_cancel_run: (runId) => runId === run.run_id,
      cancel_active_run: async () => {
        physicalCancelCalls += 1;
        throw new Error('SIMULATED_PHYSICAL_CANCEL_REFUSAL');
      },
    });

    await assert.rejects(
      () => controller.cancelRun(run.run_id),
      /SIMULATED_PHYSICAL_CANCEL_REFUSAL/u,
    );

    assert.equal(
      physicalCancelCalls,
      1,
      'Physical cancellation must have been attempted.',
    );

    assert.equal(
      run.run_status,
      'RUNNING',
      'Rejected physical cancellation must not mark Run CANCELLED.',
    );

    assert.equal(
      job.execution_status,
      'RUNNING',
      'Rejected physical cancellation must not mark Job CANCELLED.',
    );

    console.log(
      'PASS DESKTOP-CONTROLLER-CANCEL-FAILURE-001: failed physical cancellation does not fabricate persisted cancellation',
    );
  }

  // Active Runs persist cancellation only after physical cancellation succeeds.
  {
    const run = {
      run_id: 'rr_cancel_active_success',
      workspace_id: 'ws_a',
      run_status: 'RUNNING',
    };

    const job = {
      job_id: 'job_cancel_active_success',
      execution_status: 'RUNNING',
    };

    const events = [];
    let physicalCancellationFinished = false;
    let postCancellationRunReads = 0;
    let postCancellationJobReads = 0;

    const repository = {
      getRun: (runId) => {
        assert.equal(runId, run.run_id);
        if (physicalCancellationFinished) {
          postCancellationRunReads += 1;
        }
        events.push('read-run');
        return run;
      },
      listJobs: (runId) => {
        assert.equal(runId, run.run_id);
        if (physicalCancellationFinished) {
          postCancellationJobReads += 1;
        }
        events.push('read-jobs');
        return [job];
      },
      transitionJobExecution: (jobId, nextStatus) => {
        assert.equal(jobId, job.job_id);
        events.push('cancel-job');
        job.execution_status = nextStatus;
        return job;
      },
      transitionRunStatus: (runId, nextStatus) => {
        assert.equal(runId, run.run_id);
        events.push('cancel-run');
        run.run_status = nextStatus;
        return run;
      },
    };

    const controller = new DesktopMultiSourceController({
      repository,
      readiness: {
        getReadiness: async (workspaceId, sourceId) =>
          READY(workspaceId, sourceId),
      },
      application_version: 'test',
      source_order: ['google-trends'],
      is_run_active: (runId) => runId === run.run_id,
      can_cancel_run: (runId) => runId === run.run_id,
      cancel_active_run: async () => {
        events.push('physical-cancel');
        physicalCancellationFinished = true;
      },
    });

    controller.getRunState = () => ({
      run,
      jobs: [job],
      job_attempts: [],
      completed_jobs: 0,
      failed_jobs: 0,
      can_resume: false,
      can_retry: false,
      can_cancel: false,
    });

    await controller.cancelRun(run.run_id);

    assert.ok(
      events.indexOf('physical-cancel')
        < events.indexOf('cancel-job'),
      'Physical cancellation must succeed before Job cancellation is persisted.',
    );
    assert.ok(postCancellationRunReads >= 1);
    assert.ok(postCancellationJobReads >= 1);
    assert.equal(run.run_status, 'CANCELLED');
    assert.equal(job.execution_status, 'CANCELLED');

    console.log(
      'PASS DESKTOP-CONTROLLER-CANCEL-ACTIVE-001: successful physical cancellation precedes persisted cancellation',
    );
  }

  // A naturally terminal Run during physical cancellation keeps its outcome.
  {
    const run = {
      run_id: 'rr_cancel_natural_completion',
      workspace_id: 'ws_a',
      run_status: 'RUNNING',
    };

    const job = {
      job_id: 'job_cancel_natural_completion',
      execution_status: 'RUNNING',
    };

    let physicalCancellationFinished = false;
    let postCancellationRunReads = 0;
    let postCancellationJobReads = 0;
    let persistedTransitions = 0;

    const repository = {
      getRun: (runId) => {
        assert.equal(runId, run.run_id);
        if (physicalCancellationFinished) {
          postCancellationRunReads += 1;
        }
        return run;
      },
      listJobs: (runId) => {
        assert.equal(runId, run.run_id);
        if (physicalCancellationFinished) {
          postCancellationJobReads += 1;
        }
        return [job];
      },
      transitionJobExecution: () => {
        persistedTransitions += 1;
        throw new Error('Terminal Run Jobs must not be overwritten.');
      },
      transitionRunStatus: () => {
        persistedTransitions += 1;
        throw new Error('Terminal Run status must not be overwritten.');
      },
    };

    const controller = new DesktopMultiSourceController({
      repository,
      readiness: {
        getReadiness: async (workspaceId, sourceId) =>
          READY(workspaceId, sourceId),
      },
      application_version: 'test',
      source_order: ['google-trends'],
      is_run_active: (runId) => runId === run.run_id,
      can_cancel_run: (runId) => runId === run.run_id,
      cancel_active_run: async () => {
        job.execution_status = 'COMPLETED';
        run.run_status = 'COMPLETED';
        physicalCancellationFinished = true;
      },
    });

    controller.getRunState = () => ({
      run,
      jobs: [job],
      job_attempts: [],
      completed_jobs: 1,
      failed_jobs: 0,
      can_resume: false,
      can_retry: false,
      can_cancel: false,
    });

    await controller.cancelRun(run.run_id);

    assert.equal(postCancellationRunReads, 1);
    assert.equal(postCancellationJobReads, 1);
    assert.equal(persistedTransitions, 0);
    assert.equal(run.run_status, 'COMPLETED');
    assert.equal(job.execution_status, 'COMPLETED');

    console.log(
      'PASS DESKTOP-CONTROLLER-CANCEL-TERMINAL-001: natural terminal completion is preserved during cancellation',
    );
  }

  // A failed in-flight result during cancellation must not schedule later Jobs.
  {
    const run = {
      run_id: 'rr_cancel_scheduling_race',
      workspace_id: 'ws_a',
      run_status: 'RUNNING',
      requested_configuration: {},
    };

    const jobs = [
      {
        job_id: 'job_cancel_race_accepted',
        run_id: run.run_id,
        source_id: 'cancel-race-source',
        job_key: 'ACCEPTED',
        execution_status: 'COMPLETED',
        attempt_count: 1,
        accepted_artifact_id: 'artifact_preserved',
      },
      {
        job_id: 'job_cancel_race_active',
        run_id: run.run_id,
        source_id: 'cancel-race-source',
        job_key: 'ACTIVE',
        execution_status: 'PENDING',
        attempt_count: 0,
        accepted_artifact_id: null,
      },
      {
        job_id: 'job_cancel_race_later',
        run_id: run.run_id,
        source_id: 'cancel-race-source',
        job_key: 'LATER',
        execution_status: 'PENDING',
        attempt_count: 0,
        accepted_artifact_id: null,
      },
    ];

    const attempts = [
      {
        attempt_id: 'attempt_preserved',
        job_id: jobs[0].job_id,
        attempt_number: 1,
        execution_status: 'COMPLETED',
      },
    ];
    const acceptedAttemptBeforeCancellation = {
      ...attempts[0],
    };
    const acceptedArtifactBeforeCancellation =
      jobs[0].accepted_artifact_id;
    const laterJobStarts = [];
    const events = [];
    let physicalCancelCalls = 0;
    let resolveActiveCollection;
    let notifyActiveCollectionStarted;

    const activeCollectionStarted = new Promise((resolve) => {
      notifyActiveCollectionStarted = resolve;
    });

    const repository = {
      getRun: (runId) =>
        runId === run.run_id ? run : null,
      getJob: (jobId) =>
        jobs.find((job) => job.job_id === jobId) ?? null,
      listJobs: (runId) =>
        runId === run.run_id ? jobs : [],
      startAttempt: (jobId) => {
        const job = jobs.find((candidate) => candidate.job_id === jobId);
        assert.ok(job);
        assert.equal(job.execution_status, 'PENDING');
        job.execution_status = 'RUNNING';
        job.attempt_count += 1;
        const attempt = {
          attempt_id: `attempt_${job.job_key.toLowerCase()}`,
          job_id: jobId,
          attempt_number: job.attempt_count,
          execution_status: 'RUNNING',
        };
        attempts.push(attempt);
        events.push(`attempt-start:${job.job_key}`);
        return attempt;
      },
      transitionJobExecution: (jobId, nextStatus) => {
        const job = jobs.find((candidate) => candidate.job_id === jobId);
        assert.ok(job);
        job.execution_status = nextStatus;
        if (nextStatus === 'FAILED' || nextStatus === 'CANCELLED') {
          const attempt = [...attempts].reverse().find(
            (candidate) => candidate.job_id === jobId
              && candidate.execution_status === 'RUNNING',
          );
          if (attempt) {
            attempt.execution_status = nextStatus;
          }
        }
        return job;
      },
      transitionRunStatus: (runId, nextStatus) => {
        assert.equal(runId, run.run_id);
        run.run_status = nextStatus;
        return run;
      },
    };

    const source = {
      id: 'cancel-race-source',
      name: 'Cancellation Race Test Source',
      sourceMode: 'TEST',
      datasetTypes: [],
      getCapabilities: () => ({
        requires_browser: false,
        requires_oauth: false,
        may_require_manual_login: false,
        supports_custom_date_range: false,
        supports_direct_export: false,
        supports_api: false,
        supports_resume: false,
        max_concurrency: 1,
      }),
      checkReadiness: async () => ({
        source_id: 'cancel-race-source',
        readiness_status: 'READY',
        checked_at: '2026-10-09T00:00:00.000Z',
        message: null,
      }),
      collect: async (context) => {
        if (context.job_key === 'ACTIVE') {
          events.push('collect-start:ACTIVE');
          notifyActiveCollectionStarted();
          const result = await new Promise((resolve) => {
            resolveActiveCollection = resolve;
          });
          events.push('collect-result:ACTIVE-FAILED');
          return result;
        }

        if (context.job_key === 'LATER') {
          events.push('collect-start:LATER');
          laterJobStarts.push(context.job_key);
        }

        return {
          result_type: 'FAILED',
          error_code: 'CONTROLLED_COLLECTION_FAILURE',
          message: 'Controlled failed result during cancellation.',
        };
      },
    };

    const orchestrator = new CollectionOrchestrator(
      repository,
      {},
      { get: (sourceId) => sourceId === source.id ? source : null },
      { get: () => { throw new Error('Validator must not run for failed collection.'); } },
      new RunManager(repository),
    );

    const executionService = new DesktopExecutionService(orchestrator);
    const controller = new DesktopMultiSourceController({
      repository,
      readiness: {
        getReadiness: async (workspaceId, sourceId) =>
          READY(workspaceId, sourceId),
      },
      application_version: 'test',
      source_order: ['cancel-race-source'],
      is_run_active: (runId) =>
        executionService.isActive(runId),
      can_cancel_run: (runId) =>
        executionService.canCancel(runId),
      cancel_active_run: (runId) =>
        executionService.cancelActive(runId),
    });

    controller.getRunState = () => ({
      run,
      jobs,
      job_attempts: attempts,
      completed_jobs: jobs.filter(
        (job) => job.execution_status === 'COMPLETED',
      ).length,
      failed_jobs: jobs.filter(
        (job) => job.execution_status === 'FAILED',
      ).length,
      can_resume: false,
      can_retry: false,
      can_cancel: false,
    });

    const executionPromise = executionService.execute(
      run.run_id,
      async () => {
        physicalCancelCalls += 1;
        events.push('physical-cancel');
        resolveActiveCollection({
          result_type: 'FAILED',
          error_code: 'CANCELLED_IN_FLIGHT_OPERATION',
          message: 'Provider operation settled as failed during cancellation.',
        });
      },
    );

    await activeCollectionStarted;
    const cancellationState = await controller.cancelRun(run.run_id);
    await executionPromise;

    assert.equal(physicalCancelCalls, 1);
    assert.ok(
      events.indexOf('physical-cancel')
        < events.indexOf('collect-result:ACTIVE-FAILED'),
      'The controlled provider failure must settle after cancellation is requested.',
    );
    assert.deepEqual(
      laterJobStarts,
      [],
      'No later pending Job may begin after cancellation takes effect.',
    );
    assert.equal(
      attempts.some((attempt) => attempt.job_id === jobs[2].job_id),
      false,
      'Cancellation must not create an Attempt for later pending work.',
    );
    assert.equal(jobs[1].execution_status, 'FAILED');
    assert.equal(
      attempts.find((attempt) => attempt.job_id === jobs[1].job_id)
        .execution_status,
      'FAILED',
      'The in-flight provider failure must remain in immutable Attempt history.',
    );
    assert.equal(jobs[0].execution_status, 'COMPLETED');
    assert.equal(jobs[0].accepted_artifact_id, acceptedArtifactBeforeCancellation);
    assert.deepEqual(attempts[0], acceptedAttemptBeforeCancellation);
    assert.equal(run.run_status, 'CANCELLED');
    assert.equal(cancellationState.run.run_status, 'CANCELLED');

    console.log(
      'PASS DESKTOP-CONTROLLER-CANCEL-SCHEDULING-001: failed in-flight result does not start later pending work after cancellation',
    );
  }

  // Rejection before continuation starts must release the Run cancellation signal.
  {
    const run = {
      run_id: 'rr_cancel_started_attempt_rejection',
      workspace_id: 'ws_a',
      run_status: 'RUNNING',
      requested_configuration: {},
    };

    const jobs = [
      {
        job_id: 'job_cancel_started_attempt',
        run_id: run.run_id,
        source_id: 'cancel-started-attempt-source',
        job_key: 'STARTED',
        execution_status: 'RUNNING',
        attempt_count: 1,
        accepted_artifact_id: null,
      },
      {
        job_id: 'job_cancel_started_attempt_later',
        run_id: run.run_id,
        source_id: 'cancel-started-attempt-source',
        job_key: 'LATER',
        execution_status: 'PENDING',
        attempt_count: 0,
        accepted_artifact_id: null,
      },
    ];
    const attempts = [
      {
        attempt_id: 'attempt_started_rejects',
        job_id: jobs[0].job_id,
        attempt_number: 1,
        execution_status: 'RUNNING',
      },
    ];
    let rejectStartedAttempt;
    let notifyStartedAttempt;
    let startedAttemptCalls = 0;
    let laterCollectionCalls = 0;

    const startedAttempt = new Promise((resolve) => {
      notifyStartedAttempt = resolve;
    });

    const repository = {
      getRun: (runId) =>
        runId === run.run_id ? run : null,
      getJob: (jobId) =>
        jobs.find((job) => job.job_id === jobId) ?? null,
      listJobs: (runId) =>
        runId === run.run_id ? jobs : [],
      startAttempt: (jobId) => {
        const job = jobs.find((candidate) => candidate.job_id === jobId);
        assert.ok(job);
        job.execution_status = 'RUNNING';
        job.attempt_count += 1;
        const attempt = {
          attempt_id: `attempt_later_${job.attempt_count}`,
          job_id: jobId,
          attempt_number: job.attempt_count,
          execution_status: 'RUNNING',
        };
        attempts.push(attempt);
        return attempt;
      },
      transitionJobExecution: (jobId, nextStatus) => {
        const job = jobs.find((candidate) => candidate.job_id === jobId);
        assert.ok(job);
        job.execution_status = nextStatus;
        const activeAttempt = [...attempts].reverse().find(
          (attempt) =>
            attempt.job_id === jobId
            && attempt.execution_status === 'RUNNING',
        );
        if (activeAttempt && nextStatus === 'FAILED') {
          activeAttempt.execution_status = 'FAILED';
        }
        return job;
      },
      transitionRunStatus: (runId, nextStatus) => {
        assert.equal(runId, run.run_id);
        run.run_status = nextStatus;
        return run;
      },
    };

    const source = {
      id: 'cancel-started-attempt-source',
      name: 'Cancellation Started Attempt Test Source',
      sourceMode: 'TEST',
      datasetTypes: [],
      getCapabilities: () => ({
        requires_browser: false,
        requires_oauth: false,
        may_require_manual_login: false,
        supports_custom_date_range: false,
        supports_direct_export: false,
        supports_api: false,
        supports_resume: false,
        max_concurrency: 1,
      }),
      checkReadiness: async () => ({
        source_id: 'cancel-started-attempt-source',
        readiness_status: 'READY',
        checked_at: '2026-10-09T00:00:00.000Z',
        message: null,
      }),
      collect: async (context) => {
        if (context.job_key === 'LATER') {
          laterCollectionCalls += 1;
        }
        return {
          result_type: 'FAILED',
          error_code: 'CONTROLLED_LATER_FAILURE',
          message: 'Controlled later Job result.',
        };
      },
    };

    const orchestrator = new CollectionOrchestrator(
      repository,
      {},
      {
        get: (sourceId) =>
          sourceId === source.id ? source : null,
      },
      {
        get: () => {
          throw new Error('Validator must not run for a failed collection.');
        },
      },
      new RunManager(repository),
    );

    const executeStartedAttempt =
      orchestrator.executeStartedAttempt.bind(orchestrator);
    orchestrator.executeStartedAttempt = async (...args) => {
      startedAttemptCalls += 1;
      if (startedAttemptCalls === 1) {
        notifyStartedAttempt();
        return new Promise((_resolve, reject) => {
          rejectStartedAttempt = reject;
        });
      }
      return executeStartedAttempt(...args);
    };

    const executionService = new DesktopExecutionService(orchestrator);
    const initialExecution = executionService.executeStartedAttemptAndContinue(
      run.run_id,
      jobs[0].job_id,
      attempts[0],
      async () => {
        jobs[0].execution_status = 'FAILED';
        attempts[0].execution_status = 'FAILED';
        rejectStartedAttempt(new Error('SIMULATED_STARTED_ATTEMPT_REJECTION'));
      },
    );

    await startedAttempt;
    const cancellation = executionService.cancelActive(run.run_id);

    await assert.rejects(
      initialExecution,
      /SIMULATED_STARTED_ATTEMPT_REJECTION/u,
    );
    await cancellation;

    assert.equal(executionService.isActive(run.run_id), false);
    assert.equal(jobs[0].execution_status, 'FAILED');
    assert.equal(attempts[0].execution_status, 'FAILED');

    const laterExecution = await executionService.execute(run.run_id);

    assert.equal(
      laterCollectionCalls,
      1,
      'A later permitted execution must not inherit the previous cancellation request.',
    );
    assert.equal(
      attempts.some(
        (attempt) => attempt.job_id === jobs[1].job_id,
      ),
      true,
      'The later permitted execution must begin its own Attempt.',
    );
    assert.equal(laterExecution.stopped_because, 'RETRY_REQUIRED');

    console.log(
      'PASS DESKTOP-CONTROLLER-CANCEL-STARTED-REJECTION-001: rejected started Attempt does not leave a stale cancellation request',
    );
  }

  let releaseCancellationExecution;
  let physicalCancelCalls = 0;
  let cancelFinished = false;

  const cancellableExecutionService =
    new DesktopExecutionService({
      runUntilBlocked:
        async (runId) => {
          assert.equal(
            runId,
            'rr_execution_cancel',
          );

          await new Promise(
            (resolve) => {
              releaseCancellationExecution =
                resolve;
            },
          );

          return {
            steps: [],
            stopped_because:
              'RUN_COMPLETED',
          };
        },

      executeStartedAttempt:
        async () => {
          throw new Error(
            'unused',
          );
        },
    });

  const ownedExecution =
    cancellableExecutionService
      .execute(
        'rr_execution_cancel',
        async () => {
          physicalCancelCalls += 1;
        },
      );

  assert.equal(
    cancellableExecutionService
      .isActive(
        'rr_execution_cancel',
      ),
    true,
    'ExecutionService must own the active Run.',
  );

  assert.equal(
    cancellableExecutionService
      .canCancel(
        'rr_execution_cancel',
      ),
    true,
    'ExecutionService must expose cancellation only when an active handle exists.',
  );

  const cancellationPromise =
    cancellableExecutionService
      .cancelActive(
        'rr_execution_cancel',
      )
      .then(() => {
        cancelFinished = true;
      });

  await new Promise(
    (resolve) =>
      setTimeout(
        resolve,
        0,
      ),
  );

  assert.equal(
    physicalCancelCalls,
    1,
    'Physical cancellation handle must run exactly once.',
  );

  assert.equal(
    cancelFinished,
    false,
    'cancelActive must not resolve while the owned execution is still active.',
  );

  releaseCancellationExecution();

  await Promise.all([
    ownedExecution,
    cancellationPromise,
  ]);

  assert.equal(
    cancellableExecutionService
      .isActive(
        'rr_execution_cancel',
      ),
    false,
    'Execution ownership must be released before cancellation completes.',
  );

  assert.equal(
    cancellableExecutionService
      .canCancel(
        'rr_execution_cancel',
      ),
    false,
    'Released execution must no longer advertise cancellation.',
  );

  console.log(
    'PASS DESKTOP-EXECUTION-CANCEL-001: cancellation invokes the physical handle and waits for execution ownership release',
  );


  let releaseCancellationDomainOwner;

  const domainExecutionService =
    new DesktopExecutionService({
      runUntilBlocked:
        async (runId) => {
          if (
            runId ===
              'rr_domain_owner'
          ) {
            await new Promise(
              (resolve) => {
                releaseCancellationDomainOwner =
                  resolve;
              },
            );
          }

          return {
            steps: [],
            stopped_because:
              'RUN_COMPLETED',
          };
        },

      executeStartedAttempt:
        async () => {
          throw new Error(
            'unused',
          );
        },
    });

  const domainOwnerExecution =
    domainExecutionService
      .execute(
        'rr_domain_owner',
        async () => {},
        'google-trends-browser',
      );

  assert.throws(
    () =>
      domainExecutionService
        .execute(
          'rr_domain_other',
          async () => {},
          'google-trends-browser',
        ),
    /cancellation domain|already owned|google-trends-browser/i,
    'Two Runs must not share one physical cancellation domain at the same time.',
  );

  releaseCancellationDomainOwner();

  await domainOwnerExecution;

  const reusedDomainExecution =
    domainExecutionService
      .execute(
        'rr_domain_other',
        async () => {},
        'google-trends-browser',
      );

  await reusedDomainExecution;

  console.log(
    'PASS DESKTOP-EXECUTION-DOMAIN-001: one physical cancellation domain has one active Run owner and releases ownership after completion',
  );

  const resolvedGscCurrent =
    resolveDesktopDatePolicy(
      'TODAY_MINUS_90_TO_YESTERDAY',
      '2026-09-14',
    );

  assert.deepEqual(
    resolvedGscCurrent,
    {
      reference_date:
        '2026-09-14',
      date_policy:
        'TODAY_MINUS_90_TO_YESTERDAY',
      requested_date_start:
        '2026-06-16',
      requested_date_end:
        '2026-09-13',
    },
    'TODAY_MINUS_90_TO_YESTERDAY must resolve the exact GSC Current calendar range.',
  );

  const resolvedGscLong =
    resolveDesktopDatePolicy(
      'TODAY_MINUS_16_CALENDAR_MONTHS_TO_YESTERDAY',
      '2026-09-14',
    );

  assert.deepEqual(
    resolvedGscLong,
    {
      reference_date:
        '2026-09-14',
      date_policy:
        'TODAY_MINUS_16_CALENDAR_MONTHS_TO_YESTERDAY',
      requested_date_start:
        '2025-05-14',
      requested_date_end:
        '2026-09-13',
    },
    'GSC Long must resolve the exact 16-calendar-month range.',
  );

  assert.deepEqual(
    resolveDesktopDatePolicy(
      'TODAY_MINUS_16_CALENDAR_MONTHS_TO_YESTERDAY',
      '2026-10-31',
    ),
    {
      reference_date:
        '2026-10-31',
      date_policy:
        'TODAY_MINUS_16_CALENDAR_MONTHS_TO_YESTERDAY',
      requested_date_start:
        '2025-06-30',
      requested_date_end:
        '2026-10-30',
    },
    'GSC Long calendar-month policy must clamp month-end dates.',
  );

  const resolvedGoogleTrends =
    resolveDesktopDatePolicy(
      'TODAY_MINUS_24_CALENDAR_MONTHS_TO_YESTERDAY',
      '2026-09-14',
    );

  assert.deepEqual(
    resolvedGoogleTrends,
    {
      reference_date:
        '2026-09-14',
      date_policy:
        'TODAY_MINUS_24_CALENDAR_MONTHS_TO_YESTERDAY',
      requested_date_start:
        '2024-09-14',
      requested_date_end:
        '2026-09-13',
    },
    'Google Trends must resolve local today minus 24 calendar months through yesterday.',
  );

  assert.deepEqual(
    resolveDesktopDatePolicy(
      'TODAY_MINUS_24_CALENDAR_MONTHS_TO_YESTERDAY',
      '2024-02-29',
    ),
    {
      reference_date:
        '2024-02-29',
      date_policy:
        'TODAY_MINUS_24_CALENDAR_MONTHS_TO_YESTERDAY',
      requested_date_start:
        '2022-02-28',
      requested_date_end:
        '2024-02-28',
    },
    'Google Trends 24-calendar-month policy must clamp leap-day month arithmetic.',
  );

  assert.equal(
    typeof formatLocalReferenceDate,
    'function',
    'Local reference-date formatter must be exported.',
  );

  const previousTimezone =
    process.env.TZ;

  process.env.TZ =
    'Europe/Istanbul';

  try {
    assert.equal(
      formatLocalReferenceDate(
        new Date(
          '2026-09-13T22:30:00.000Z',
        ),
      ),
      '2026-09-14',
      'Local reference date must use local calendar fields instead of UTC date truncation.',
    );
  } finally {
    if (previousTimezone === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ =
        previousTimezone;
    }
  }

  const gscControllerConnection = [{
    workspace_id: 'ws_a',
    source_id: 'google-search-console-query-page',
    credential_ref: 'gsc-fixture',
    safe_metadata: { site_url: 'sc-domain:bitkimark.com' },
  }];
  const gscReviewController =
    createFixture(undefined, undefined, gscControllerConnection).controller;

  const gscCurrentDraft =
    await gscReviewController.createDraft({
      workspace_id:
        'ws_a',
      origin: {
        kind:
          'BLANK',
      },
    });

  gscCurrentDraft
    .reusable_configuration
    .sources = {
      'google-search-console-query-page': {
        included:
          true,
        site_url:
          'sc-domain:bitkimark.com',
        task_id:
          'gsc-current-90-days',
        date_policy:
          'TODAY_MINUS_90_TO_YESTERDAY',
      },
    };

  const gscCurrentReview =
    await gscReviewController
      .reviewDraft(
        gscCurrentDraft,
      );

  assert.deepEqual(
    gscCurrentReview.reviewed_draft,
    {
      workspace_id:
        'ws_a',
      task_id:
        'gsc-current-90-days',
      source_id:
        'google-search-console-query-page',
      included_sources: [
        'google-search-console-query-page',
      ],
      reference_date:
        '2026-09-14',
      resolved_at:
        '2026-09-14T09:30:00.000Z',
      reusable_configuration: {
        sources: {
          'google-search-console-query-page': {
            included:
              true,
            site_url:
              'sc-domain:bitkimark.com',
            task_id:
              'gsc-current-90-days',
            date_policy:
              'TODAY_MINUS_90_TO_YESTERDAY',
          },
        },
      },
      resolved_configuration: {
        sources: {
          'google-search-console-query-page': {
            included:
              true,
            site_url:
              'sc-domain:bitkimark.com',
            task_id:
              'gsc-current-90-days',
            date_policy:
              'TODAY_MINUS_90_TO_YESTERDAY',
            country_filter:
              'TUR',
            date_ranges: [
              {
                job_key:
                  'gsc-current-90-days',
                task_id:
                  'gsc-current-90-days',
                requested_date_start:
                  '2026-06-16',
                requested_date_end:
                  '2026-09-13',
              },
            ],
          },
        },
      },
    },
    'GSC Current Review must produce an exact reviewed artifact.',
  );

  let driftClock =
    new Date(
      '2026-09-14T09:30:00.000Z',
    );

  const driftFixture =
    createFixture(
      () => driftClock,
      undefined,
      gscControllerConnection,
    );

  const driftDraft =
    await driftFixture.controller.createDraft({
      workspace_id:
        'ws_a',
      origin: {
        kind:
          'BLANK',
      },
    });

  driftDraft
    .reusable_configuration
    .sources = {
      'google-search-console-query-page': {
        included:
          true,
        site_url:
          'sc-domain:bitkimark.com',
        task_id:
          'gsc-current-90-days',
        date_policy:
          'TODAY_MINUS_90_TO_YESTERDAY',
      },
    };

  const driftReview =
    await driftFixture.controller
      .reviewDraft(
        driftDraft,
      );

  assert.ok(
    driftReview.reviewed_draft,
    'GSC Current Review must return a reviewed artifact before Start.',
  );

  assert.equal(
    typeof isDesktopReviewedRunDraft,
    'function',
    'Reviewed desktop Run payload guard must be exported.',
  );

  assert.equal(
    isDesktopReviewedRunDraft(
      driftReview.reviewed_draft,
    ),
    true,
    'Reviewed desktop Run payload guard must accept the Review artifact.',
  );

  driftClock =
    new Date(
      '2026-09-15T09:30:00.000Z',
    );

  await driftFixture.controller
    .startDraft(
      driftReview.reviewed_draft,
    );

  assert.equal(
    driftFixture.reservations.length,
    1,
    'Starting a reviewed artifact must reserve exactly one Run.',
  );

  assert.equal(
    driftFixture
      .reservations[0]
      .configuration_snapshot
      .reference_date,
    '2026-09-14',
    'Start must preserve the exact reviewed GSC Current dates.',
  );

  assert.deepEqual(
    driftFixture
      .reservations[0]
      .job_plans[0]
      .source_context
      .source_config
      .date_ranges,
    [
      {
        job_key:
          'gsc-current-90-days',
        task_id:
          'gsc-current-90-days',
        requested_date_start:
          '2026-06-16',
        requested_date_end:
          '2026-09-13',
      },
    ],
    'Start must build Jobs from the reviewed resolved configuration.',
  );

  let longClock =
    new Date(
      '2026-09-14T09:30:00.000Z',
    );

  const longFixture =
    createFixture(
      () => longClock,
      undefined,
      gscControllerConnection,
    );

  const gscLongDraft =
    await longFixture.controller
      .createDraft({
        workspace_id:
          'ws_a',
        origin: {
          kind:
            'BLANK',
        },
      });

  gscLongDraft
    .reusable_configuration
    .sources = {
      'google-search-console-query-page': {
        included:
          true,
        site_url:
          'sc-domain:bitkimark.com',
        task_id:
          'gsc-long-16-months',
        date_policy:
          'TODAY_MINUS_16_CALENDAR_MONTHS_TO_YESTERDAY',
      },
    };

  const gscLongReview =
    await longFixture.controller
      .reviewDraft(
        gscLongDraft,
      );

  assert.ok(
    gscLongReview.reviewed_draft,
    'GSC Long Review must return a reviewed artifact.',
  );

  assert.equal(
    gscLongReview
      .reviewed_draft
      .task_id,
    'gsc-long-16-months',
    'GSC Long reviewed artifact must preserve task identity.',
  );

  assert.equal(
    gscLongReview
      .reviewed_draft
      .reference_date,
    '2026-09-14',
    'GSC Long Review must capture the local reference date once.',
  );

  assert.deepEqual(
    gscLongReview
      .reviewed_draft
      .resolved_configuration
      .sources[
        'google-search-console-query-page'
      ]
      .date_ranges,
    [
      {
        job_key:
          'gsc-long-16-months',
        task_id:
          'gsc-long-16-months',
        requested_date_start:
          '2025-05-14',
        requested_date_end:
          '2026-09-13',
      },
    ],
    'GSC Long Review must resolve the exact absolute date range.',
  );

  longClock =
    new Date(
      '2026-09-15T09:30:00.000Z',
    );

  await longFixture.controller
    .startDraft(
      gscLongReview.reviewed_draft,
    );

  assert.equal(
    longFixture
      .reservations[0]
      .configuration_snapshot
      .reference_date,
    '2026-09-14',
    'GSC Long Start must not re-resolve dates after midnight.',
  );

  assert.deepEqual(
    longFixture
      .reservations[0]
      .job_plans[0]
      .source_context
      .source_config
      .date_ranges,
    [
      {
        job_key:
          'gsc-long-16-months',
        task_id:
          'gsc-long-16-months',
        requested_date_start:
          '2025-05-14',
        requested_date_end:
          '2026-09-13',
      },
    ],
    'GSC Long Start must build Jobs from the exact reviewed configuration.',
  );

  let googleTrendsClock =
    new Date(
      '2026-09-14T09:30:00.000Z',
    );

  const googleTrendsBase =
    createFixture(
      () => googleTrendsClock,
    );

  const googleTrendsController =
    new DesktopMultiSourceController({
      repository:
        googleTrendsBase.repository,
      readiness: {
        getReadiness:
          async (
            workspace_id,
            source_id,
          ) =>
            READY(
              workspace_id,
              source_id,
            ),
      },
      application_version:
        'test',
      source_order: [
        'google-trends',
      ],
      google_trends_query_groups: [
        {
          query_group_id:
            'GT01',
          query_group_name:
            'indoor_plants',
          queries: [
            'ficus',
            'monstera',
          ],
        },
        {
          query_group_id:
            'GT02',
          query_group_name:
            'plant_types',
          queries: [
            'ficus',
            'sukulent',
          ],
        },
      ],
      execute_run:
        async (run_id) =>
          googleTrendsBase
            .executions
            .push(run_id),
      now:
        () => googleTrendsClock,
    });

  const googleTrendsDraft =
    await googleTrendsController
      .createDraft({
        workspace_id:
          'ws_a',
        origin: {
          kind:
            'BLANK',
        },
      });

  googleTrendsDraft
    .reusable_configuration
    .sources = {
      'google-trends': {
        included:
          true,
        task_id:
          'google-trends-interest-over-time',
        date_policy:
          'TODAY_MINUS_24_CALENDAR_MONTHS_TO_YESTERDAY',
      },
    };

  const googleTrendsReview =
    await googleTrendsController
      .reviewDraft(
        googleTrendsDraft,
      );

  assert.ok(
    googleTrendsReview.reviewed_draft,
    'Google Trends Review must produce an exact reviewed artifact.',
  );

  assert.equal(
    googleTrendsReview
      .reviewed_draft
      .task_id,
    'google-trends-interest-over-time',
  );

  assert.equal(
    googleTrendsReview
      .reviewed_draft
      .source_id,
    'google-trends',
  );

  assert.equal(
    googleTrendsReview
      .reviewed_draft
      .reference_date,
    '2026-09-14',
  );

  const googleTrendsResolved =
    googleTrendsReview
      .reviewed_draft
      .resolved_configuration;

  assert.equal(
    googleTrendsResolved
      .source_mode,
    'GOOGLE_TRENDS_UI',
    'Reviewed configuration must retain Google Trends UI source mode.',
  );

  assert.equal(
    googleTrendsResolved
      .country_code,
    'TR',
  );

  assert.equal(
    googleTrendsResolved
      .category_name,
    'All Categories',
  );

  assert.equal(
    googleTrendsResolved
      .search_type,
    'WEB_SEARCH',
  );

  assert.equal(
    googleTrendsResolved
      .selection_type,
    'SEARCH_TERM',
  );

  assert.equal(
    googleTrendsResolved
      .dataset_type,
    'INTEREST_OVER_TIME',
  );

  assert.equal(
    googleTrendsResolved
      .requested_date_start,
    '2024-09-14',
  );

  assert.equal(
    googleTrendsResolved
      .requested_date_end,
    '2026-09-13',
  );

  assert.deepEqual(
    googleTrendsResolved
      .selected_query_groups,
    [
      {
        query_group_id:
          'GT01',
        query_group_name:
          'indoor_plants',
        queries: [
          'ficus',
          'monstera',
        ],
      },
      {
        query_group_id:
          'GT02',
        query_group_name:
          'plant_types',
        queries: [
          'ficus',
          'sukulent',
        ],
      },
    ],
    'Google Trends Review must materialize every configured comparison group.',
  );

  const resolvedGoogleTrendsSource =
    googleTrendsResolved
      .sources['google-trends'];

  assert.equal(
    resolvedGoogleTrendsSource
      .requested_date_start,
    '2024-09-14',
  );

  assert.equal(
    resolvedGoogleTrendsSource
      .requested_date_end,
    '2026-09-13',
  );

  assert.deepEqual(
    resolvedGoogleTrendsSource
      .query_groups
      .map(
        (group) => ({
          query_group_id:
            group.query_group_id,
          queries:
            group.queries,
        }),
      ),
    [
      {
        query_group_id:
          'GT01',
        queries: [
          'ficus',
          'monstera',
        ],
      },
      {
        query_group_id:
          'GT02',
        queries: [
          'ficus',
          'sukulent',
        ],
      },
    ],
    'Duplicate query text across comparison groups must remain in separate group contexts.',
  );

  assert.equal(
    googleTrendsReview.job_count,
    2,
    'Google Trends Review must plan one independent Job per comparison group.',
  );

  assert.equal(
    googleTrendsReview.can_start,
    true,
  );

  googleTrendsClock =
    new Date(
      '2026-09-15T09:30:00.000Z',
    );

  await googleTrendsController
    .startDraft(
      googleTrendsReview
        .reviewed_draft,
    );

  assert.equal(
    googleTrendsBase
      .reservations.length,
    1,
  );

  const googleTrendsReservation =
    googleTrendsBase
      .reservations[0];

  assert.equal(
    googleTrendsReservation
      .configuration_snapshot
      .reference_date,
    '2026-09-14',
    'Google Trends Start must preserve the reviewed reference date after clock drift.',
  );

  assert.equal(
    googleTrendsReservation
      .configuration_snapshot
      .requested_date_start,
    '2024-09-14',
  );

  assert.equal(
    googleTrendsReservation
      .configuration_snapshot
      .requested_date_end,
    '2026-09-13',
  );

  assert.deepEqual(
    googleTrendsReservation
      .job_plans
      .map(
        (plan) =>
          plan.query_group_id,
      ),
    [
      'GT01',
      'GT02',
    ],
    'Google Trends Start must persist one Job per configured comparison group.',
  );

  assert.deepEqual(
    googleTrendsReservation
      .job_plans
      .map(
        (plan) =>
          plan.source_context
            .query_group
            .queries,
      ),
    [
      [
        'ficus',
        'monstera',
      ],
      [
        'ficus',
        'sukulent',
      ],
    ],
    'Google Trends Job context must preserve comparison-group query membership.',
  );

  const explicitTrendsDraft = JSON.parse(JSON.stringify(googleTrendsDraft));
  explicitTrendsDraft.reusable_configuration.sources['google-trends'] = {
    included: true, task_id: 'google-trends-interest-over-time', query_group_ids: ['GT01'],
    date_mode: 'EXPLICIT', requested_date_start: '2024-08-20', requested_date_end: '2026-08-19',
  };
  const explicitTrendsReview = await googleTrendsController.reviewDraft(explicitTrendsDraft);
  assert.equal(explicitTrendsReview.can_start, true);
  assert.equal(explicitTrendsReview.job_count, 1, 'An explicitly selected GT01 must not expand to all configured groups.');
  const explicitTrendsResolved = explicitTrendsReview.reviewed_draft.resolved_configuration;
  assert.equal(explicitTrendsResolved.requested_date_start, '2024-08-20');
  assert.equal(explicitTrendsResolved.requested_date_end, '2026-08-19');
  assert.deepEqual(explicitTrendsResolved.selected_query_groups, [{ query_group_id: 'GT01', query_group_name: 'indoor_plants', queries: ['ficus', 'monstera'] }]);
  googleTrendsClock = new Date('2026-10-20T10:00:00.000Z');
  await googleTrendsController.startDraft(explicitTrendsReview.reviewed_draft);
  const exactReservation = googleTrendsBase.reservations.at(-1);
  assert.equal(exactReservation.job_plans.length, 1);
  assert.equal(exactReservation.job_plans[0].query_group_id, 'GT01');
  assert.deepEqual(exactReservation.job_plans[0].source_context.query_group.queries, ['ficus', 'monstera']);
  assert.equal(exactReservation.configuration_snapshot.requested_date_start, '2024-08-20');
  assert.equal(exactReservation.configuration_snapshot.requested_date_end, '2026-08-19');
  console.log('PASS GT-SCOPE-001: exact selected trusted group and explicit dates survive Review and Start despite clock drift');

  const rollingSelection = JSON.parse(JSON.stringify(googleTrendsDraft));
  rollingSelection.reusable_configuration.sources['google-trends'].query_group_ids = ['GT02'];
  const rollingSelectionReview = await googleTrendsController.reviewDraft(rollingSelection);
  assert.equal(rollingSelectionReview.can_start, true);
  assert.equal(rollingSelectionReview.job_count, 1);
  assert.equal(rollingSelectionReview.reviewed_draft.resolved_configuration.requested_date_start, '2024-10-20');
  assert.equal(rollingSelectionReview.reviewed_draft.resolved_configuration.requested_date_end, '2026-10-19');
  assert.deepEqual(rollingSelectionReview.reviewed_draft.resolved_configuration.selected_query_groups.map((g) => g.query_group_id), ['GT02']);
  console.log('PASS GT-SCOPE-002: selected groups retain ordinary rolling24M behavior');

  for (const invalid of [
    { query_group_ids: [] }, { query_group_ids: ['UNKNOWN'] }, { query_group_ids: ['GT01', 'GT01'] },
    { query_group_ids: 'GT01' }, { query_group_ids: null }, { date_mode: null }, { requested_date_start: '2024-02-30' }, { requested_date_end: '2026-13-01' },
    { requested_date_start: '2026-08-20' }, { requested_date_start: '' }, { date_mode: 'UNKNOWN' },
    { date_policy: 'TODAY_MINUS_24_CALENDAR_MONTHS_TO_YESTERDAY' },
  ]) {
    const bad = JSON.parse(JSON.stringify(explicitTrendsDraft));
    Object.assign(bad.reusable_configuration.sources['google-trends'], invalid);
    const count = googleTrendsBase.reservations.length;
    const rejected = await googleTrendsController.reviewDraft(bad);
    assert.equal(rejected.can_start, false, JSON.stringify(invalid));
    await assert.rejects(() => googleTrendsController.startDraft(bad));
    assert.equal(googleTrendsBase.reservations.length, count);
  }
  const forged = JSON.parse(JSON.stringify(explicitTrendsReview.reviewed_draft));
  forged.resolved_configuration.sources['google-trends'].query_groups[0].queries = ['forged provider query'];
  const countBeforeForgery = googleTrendsBase.reservations.length;
  await assert.rejects(() => googleTrendsController.startDraft(forged));
  assert.equal(googleTrendsBase.reservations.length, countBeforeForgery);
  const disguisedForgery = JSON.parse(JSON.stringify(forged));
  disguisedForgery.task_id = null;
  await assert.rejects(() => googleTrendsController.startDraft(disguisedForgery));
  assert.equal(googleTrendsBase.reservations.length, countBeforeForgery);
  const clearedSourceTaskIds = JSON.parse(JSON.stringify(forged));
  delete clearedSourceTaskIds.reusable_configuration.sources['google-trends'].task_id;
  delete clearedSourceTaskIds.resolved_configuration.sources['google-trends'].task_id;
  assert.equal(clearedSourceTaskIds.task_id, 'google-trends-interest-over-time');
  await assert.rejects(() => googleTrendsController.startDraft(clearedSourceTaskIds));
  assert.equal(googleTrendsBase.reservations.length, countBeforeForgery,
    'Clearing source task IDs must not bypass the root reviewed task scope.');
  const badWithRawGroups = JSON.parse(JSON.stringify(explicitTrendsDraft));
  badWithRawGroups.reusable_configuration.sources['google-trends'].query_group_ids = ['UNKNOWN'];
  badWithRawGroups.reusable_configuration.sources['google-trends'].query_groups = [{query_group_id: 'UNKNOWN', queries: ['forged']}];
  assert.equal((await googleTrendsController.reviewDraft(badWithRawGroups)).can_start, false);
  console.log('PASS GT-SCOPE-003: invalid selections/dates/modes and forged reviewed queries fail before Run reservation');

  const { controller, reservations, executions } = createFixture();
  const createdPreset = controller.createPreset({
    workspace_id: 'ws_b',
    preset_name: 'Blog-Agentic-Beklentisi',
    reusable_configuration: {
      sources: {},
    },
  });
  assert.equal(createdPreset.workspace_id, 'ws_b');
  assert.equal(createdPreset.preset_name, 'Blog-Agentic-Beklentisi');
  assert.equal(controller.listPresets('ws_b').length, 1);

  const updatedPreset = controller.updatePreset({
    workspace_id: 'ws_b',
    preset_id: createdPreset.preset_id,
    preset_name: 'Renamed preset',
    reusable_configuration: {
      sources: {
        'google-trends': { included: true },
      },
    },
  });
  assert.equal(updatedPreset.preset_name, 'Renamed preset');
  assert.deepEqual(updatedPreset.reusable_configuration, {
    sources: {
      'google-trends': { included: true },
    },
  });

  controller.deletePreset('ws_b', createdPreset.preset_id);
  assert.equal(controller.listPresets('ws_b').length, 0);

  const draft = await controller.createDraft({ workspace_id: 'ws_a', origin: { kind: 'SAVED_PRESET', preset_id: 'sp_a' } });
  assert.equal(draft.workspace_id, 'ws_a');
  draft.reusable_configuration.sources.serpapi = { included: false };
  const review = await controller.reviewDraft(draft);
  assert.deepEqual(review.included_sources, ['google-trends', 'ikas-products']);
  assert.equal(review.can_start, true);
  const started = await controller.startDraft(draft);
  assert.equal(started.run.workspace_id, 'ws_a');
  assert.equal(JSON.stringify(draft).includes('do-not-leak'), false);
  assert.equal(reservations.length, 1);
  assert.deepEqual(executions, ['rr_1']);
  assert.deepEqual(reservations[0].job_plans.map((p) => p.source_id), ['google-trends', 'ikas-products']);

  await assert.rejects(
    () => controller.createDraft({
      workspace_id: 'ws_a',
      origin: { kind: 'LAST_RUN_SETTINGS' },
    }),
    /Last Run Settings.*not available/i,
  );

  const connectionFixture = createFixture(
    undefined,
    [
      'google-trends',
      'google-search-console-query-page',
      'google-ads-search-terms',
      'google-keyword-planner',
      'google-keyword-planner-csv',
      'ikas-products',
      'bitkimark-sitemap',
      'serpapi',
    ],
    [
      {
        workspace_id: 'ws_a',
        source_id:
          'google-search-console-query-page',
        credential_ref: 'cred:google',
      },
      {
        workspace_id: 'ws_a',
        source_id:
          'google-ads-search-terms',
        credential_ref: 'cred:missing',
      },
      {
        workspace_id: 'ws_a',
        source_id: 'serpapi',
        credential_ref: 'cred:serpapi',
      },
    ],
    new Set([
      'cred:google',
      'cred:serpapi',
    ]),
  );

  connectionFixture.controller
    .setReadinessEvaluator(
      async (
        _workspace_id,
        source_id,
      ) => {
        const statuses = {
          'google-search-console-query-page':
            'MANUAL_ACTION_REQUIRED',
          'google-ads-search-terms':
            'CONNECTION_REQUIRED',
          'google-keyword-planner':
            'CONFIGURATION_REQUIRED',
          'google-analytics-4':
            'CONFIGURATION_REQUIRED',
          serpapi: 'READY',
        };

        return {
          ...READY(
            'ws_a',
            source_id,
          ),
          readiness_status:
            statuses[source_id]
            ?? 'READY',
        };
      },
    );

  const safeConnections =
    typeof connectionFixture
      .controller
      .getWorkspaceConnections
      === 'function'
      ? await connectionFixture
        .controller
        .getWorkspaceConnections(
          'ws_a',
        )
      : null;

  assert.deepEqual(
    safeConnections,
    [
      {
        source_id:
          'google-search-console-query-page',
        site_url: null,
        credential_status: 'AVAILABLE',
        readiness_status:
          'MANUAL_ACTION_REQUIRED',
      },
      {
        source_id:
          'google-ads-search-terms',
        credential_status: 'MISSING',
        readiness_status:
          'CONNECTION_REQUIRED',
        customer_id: null,
      },
      {
        source_id:
          'google-keyword-planner',
        credential_status:
          'NOT_CONFIGURED',
        readiness_status:
          'CONFIGURATION_REQUIRED',
      },
      {
        source_id:
          'google-ads-search-reporting',
        credential_status:
          'NOT_CONFIGURED',
        readiness_status:
          'READY',
        customer_id: null,
      },
      {
        source_id:
          'google-ads-change-history',
        credential_status:
          'NOT_CONFIGURED',
        readiness_status:
          'READY',
      },
      {
        source_id:
          'google-ads-configuration',
        credential_status:
          'NOT_CONFIGURED',
        readiness_status:
          'READY',
        customer_id: null,
      },
      {
        source_id:
          'google-analytics-4',
        credential_status:
          'NOT_CONFIGURED',
        readiness_status:
          'CONFIGURATION_REQUIRED',
      },
      {
        source_id: 'serpapi',
        credential_status: 'AVAILABLE',
        readiness_status: 'READY',
      },
    ],
    'Desktop connection read model must separate credential availability from readiness and include only credential-managed sources.',
  );

  const serializedConnections =
    JSON.stringify(
      safeConnections,
    );

  assert.equal(
    serializedConnections.includes(
      'credential_ref',
    ),
    false,
    'Desktop connection read model must not expose credential_ref.',
  );

  assert.equal(
    serializedConnections.includes(
      'cred:',
    ),
    false,
    'Desktop connection read model must not expose credential references.',
  );

  assert.equal(
    serializedConnections.includes(
      'do-not-leak',
    ),
    false,
    'Desktop connection read model must not expose secret-like configuration values.',
  );

  const blockedController = createFixture(
    undefined,
    [
      'google-trends',
      'google-search-console-query-page',
      'serpapi',
      'ikas-products',
      'google-keyword-planner-csv',
    ],
  ).controller;
  blockedController.setReadinessEvaluator(
    async (_workspace_id, source_id) => {
      if (source_id === 'ikas-products') {
        return {
          ...READY('ws_a', source_id),
          readiness_status: 'FILE_REQUIRED',
        };
      }

      if (source_id === 'google-keyword-planner-csv') {
        return {
          ...READY('ws_a', source_id),
          readiness_status: 'FILE_REQUIRED',
        };
      }

      if (source_id === 'serpapi') {
        return {
          ...READY('ws_a', source_id),
          readiness_status: 'CONNECTION_REQUIRED',
        };
      }

      if (source_id === 'google-trends') {
        return {
          ...READY('ws_a', source_id),
          readiness_status: 'CONFIGURATION_REQUIRED',
        };
      }

      if (source_id === 'google-search-console-query-page') {
        return {
          ...READY('ws_a', source_id),
          readiness_status: 'MANUAL_ACTION_REQUIRED',
        };
      }

      return READY('ws_a', source_id);
    },
  );
  const blockedDraft = await blockedController.createDraft({ workspace_id: 'ws_a', origin: { kind: 'SAVED_PRESET', preset_id: 'sp_a' } });
  blockedDraft.reusable_configuration.sources['google-search-console-query-page'] = { included: true };
  blockedDraft.reusable_configuration.sources['google-keyword-planner-csv'] = { included: true };
  const blockedReview = await blockedController.reviewDraft(blockedDraft);
  assert.equal(blockedReview.can_start, false);
  const blockedIkasCard =
    blockedReview.source_cards.find(
      (card) => card.source_id === 'ikas-products',
    );

  assert.ok(blockedIkasCard);

  assert.equal(
    blockedIkasCard.readiness_status,
    'FILE_REQUIRED',
  );

  assert.equal(
    blockedIkasCard.readiness_reason,
    'A Products XLSX file is required before this task can be reviewed.',
  );

  assert.deepEqual(
    blockedIkasCard.readiness_remediation,
    {
      kind: 'SELECT_FILE',
      label: 'Select Products XLSX',
    },
  );

  assert.equal(
    blockedIkasCard.freshness_status,
    'IMPORT_NEEDED',
    'Readiness remediation must not replace or alter freshness.',
  );

  const blockedKeywordPlannerCsvCard =
    blockedReview.source_cards.find(
      (card) => card.source_id === 'google-keyword-planner-csv',
    );

  assert.ok(blockedKeywordPlannerCsvCard);
  assert.equal(
    blockedKeywordPlannerCsvCard.readiness_status,
    'FILE_REQUIRED',
  );
  assert.equal(
    blockedKeywordPlannerCsvCard.readiness_reason,
    'A Keyword Stats CSV file is required before this task can be reviewed.',
  );
  assert.deepEqual(
    blockedKeywordPlannerCsvCard.readiness_remediation,
    {
      kind: 'SELECT_FILE',
      label: 'Select Keyword Stats CSV',
    },
  );
  assert.equal(
    blockedKeywordPlannerCsvCard.freshness_status,
    'IMPORT_NEEDED',
    'File readiness remediation must remain independent from import freshness.',
  );

  const blockedSerpApiCard =
    blockedReview.source_cards.find(
      (card) => card.source_id === 'serpapi',
    );

  assert.ok(blockedSerpApiCard);

  assert.equal(
    blockedSerpApiCard.readiness_status,
    'CONNECTION_REQUIRED',
  );

  assert.equal(
    blockedSerpApiCard.readiness_reason,
    'A Workspace connection is required before this task can be reviewed.',
  );

  assert.deepEqual(
    blockedSerpApiCard.readiness_remediation,
    {
      kind: 'CONNECT_SOURCE',
      label: 'Manage Connection',
    },
  );

  assert.equal(
    blockedSerpApiCard.freshness_status,
    'ON_DEMAND',
    'Connection readiness must remain independent from on-demand freshness.',
  );

  const blockedGoogleTrendsCard =
    blockedReview.source_cards.find(
      (card) => card.source_id === 'google-trends',
    );

  assert.ok(blockedGoogleTrendsCard);

  assert.equal(
    blockedGoogleTrendsCard.readiness_status,
    'CONFIGURATION_REQUIRED',
  );

  assert.equal(
    blockedGoogleTrendsCard.readiness_reason,
    'Source configuration is required before this task can be reviewed.',
  );

  assert.deepEqual(
    blockedGoogleTrendsCard.readiness_remediation,
    {
      kind: 'CONFIGURE_SOURCE',
      label: 'Configure Source',
    },
  );

  assert.equal(
    blockedGoogleTrendsCard.freshness_status,
    'UNKNOWN',
    'Configuration readiness must remain independent from freshness.',
  );

  const blockedGscCard =
    blockedReview.source_cards.find(
      (card) => card.source_id === 'google-search-console-query-page',
    );

  assert.ok(blockedGscCard);

  assert.equal(
    blockedGscCard.readiness_status,
    'MANUAL_ACTION_REQUIRED',
  );

  assert.equal(
    blockedGscCard.readiness_reason,
    'Manual action is required before this task can be reviewed.',
  );

  assert.deepEqual(
    blockedGscCard.readiness_remediation,
    {
      kind: 'MANUAL_ACTION',
      label: 'Review Required Action',
    },
  );

  assert.equal(
    blockedGscCard.freshness_status,
    'UNKNOWN',
    'Manual-action readiness must remain independent from freshness.',
  );
  await assert.rejects(() => blockedController.startDraft(blockedDraft), /not ready/i);

  const runInputFixture =
    createFixture();

  const runInputController =
    runInputFixture.controller;

  runInputController.setReadinessEvaluator(
    async (
      workspace_id,
      source_id,
      source_config,
    ) => {
      if (source_id !== 'ikas-products') {
        return READY(
          workspace_id,
          source_id,
        );
      }

      return {
        ...READY(
          workspace_id,
          source_id,
        ),
        readiness_status:
          source_config
          && typeof source_config.file_path === 'string'
          && source_config.file_path.length > 0
            ? 'READY'
            : 'FILE_REQUIRED',
      };
    },
  );

  const runInputPreset =
    runInputFixture.repository
      .createSavedCollectionPreset({
        workspace_id:
          'ws_a',
        preset_name:
          'Ikas without persisted file',
        reusable_configuration: {
          sources: {
            'ikas-products': {
              included:
                true,
            },
          },
        },
      });

  const runInputDraft =
    await runInputController.createDraft({
      workspace_id:
        'ws_a',
      origin: {
        kind:
          'SAVED_PRESET',
        preset_id:
          runInputPreset.preset_id,
      },
    });

  runInputDraft.run_scoped_inputs = {
    sources: {
      'ikas-products': {
        file_path:
          '/tmp/current-products.xlsx',
      },
    },
  };

  const runInputReview =
    await runInputController.reviewDraft(
      runInputDraft,
    );

  assert.deepEqual(
    runInputReview.included_sources,
    [
      'ikas-products',
    ],
  );

  assert.equal(
    runInputReview.can_start,
    true,
    'Run-scoped İkas file_path must participate in Preset Review readiness without becoming reusable configuration.',
  );

  assert.ok(
    runInputReview.reviewed_draft,
    'Run-scoped İkas input must produce an exact reviewed artifact.',
  );

  assert.equal(
    runInputReview.reviewed_draft
      .reusable_configuration
      .sources['ikas-products']
      .file_path,
    undefined,
    'Saved Preset reusable configuration must not persist the selected run-scoped file.',
  );

  assert.equal(
    runInputReview.reviewed_draft
      .resolved_configuration
      .sources['ikas-products']
      .file_path,
    '/tmp/current-products.xlsx',
    'Reviewed resolved configuration must bind the exact selected İkas file path.',
  );

  await runInputController.startDraft(
    runInputReview.reviewed_draft,
  );

  assert.equal(
    runInputFixture.reservations.at(-1)
      .job_plans[0]
      .source_context
      .source_config
      .file_path,
    '/tmp/current-products.xlsx',
    'Reviewed Start must plan the exact frozen İkas file path.',
  );

  assert.equal(
    runInputPreset
      .reusable_configuration
      .sources['ikas-products']
      .file_path,
    undefined,
    'Starting the reviewed Run must not mutate the Saved Preset with run-scoped evidence.',
  );

  console.log('PASS DESKTOP-MULTISOURCE-001: Workspace-scoped draft/review/start plans heterogeneous sources and blocks non-ready included sources');
  let dispatched = null;
  let dispatchCount = 0;
  const executionService = new DesktopExecutionService({ runUntilBlocked: async (run_id) => { dispatchCount += 1; dispatched = run_id; await new Promise((resolve) => setTimeout(resolve, 5)); return { steps: [], stopped_because: 'RUN_COMPLETED' }; } });
  await Promise.all([executionService.execute('rr_dispatch'), executionService.execute('rr_dispatch')]);
  assert.equal(dispatched, 'rr_dispatch');
  assert.equal(dispatchCount, 1);
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
