const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const build = process.argv[2];
const { initializeDatabase, getDatabasePath } = require(path.join(build, 'main/storage/database.js'));
const { StateRepository } = require(path.join(build, 'main/storage/state-repository.js'));
const { DesktopMultiSourceController } = require(path.join(build, 'main/app/desktop-multisource-controller.js'));

// Synthetic account and accepted native action identities; no provider, production evidence or credential is used.
const customer = '1357924680';
const resources = ['7700323192', '7792284185'].map(id => `customers/${customer}/conversionActions/${id}`);
const metadata = [{ customer_id: customer, time_zone: 'America/Los_Angeles', validation_status: 'VALID', artifact_id: 'meta' }];
const actionProof = {
  customer_id: customer, artifact_id: 'accepted-actions', artifact_sha256: 'a'.repeat(64),
  rows: resources.map((resource, index) => ({ conversion_action_resource_name: resource, conversion_action_id: resource.split('/').at(-1),
    conversion_action_name: index === 0 ? 'Purchase' : 'Sepete Ekleme', conversion_action_category: index === 0 ? 'PURCHASE' : 'ADD_TO_CART',
    owner_customer: `customers/${customer}` })),
};

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'explicit-period-review-'));
  const directories = { app_data_root: dir, database: path.join(dir, 'database'), runs: path.join(dir, 'runs'), data: path.join(dir, 'data'),
    config: path.join(dir, 'config'), browser_profiles: path.join(dir, 'browser-profiles') };
  Object.values(directories).forEach(directory => fs.mkdirSync(directory, { recursive: true }));
  initializeDatabase(directories);
  const state = new StateRepository(getDatabasePath(directories));
  try {
    const workspace = state.createWorkspace({ workspace_name: 'Synthetic explicit period' });
    let now = new Date('2026-11-09T04:00:00Z'); // 2026-11-08 in America/Los_Angeles: a requested end of 2026-11-09 is still incomplete.
    state.upsertSourceConnection({ workspace_id: workspace.workspace_id, source_id: 'google-ads-search-reporting', credential_ref: 'synthetic', safe_metadata: { customer_id: customer } });
    const controller = new DesktopMultiSourceController({
      repository: state, source_order: ['google-ads-search-reporting'], application_version: 'synthetic', now: () => now,
      readiness: { getReadiness: async () => ({ readiness_status: 'READY' }) },
      load_ads_customer_metadata: async (workspaceId) => metadata.map(item => ({ ...item, workspace_id: workspaceId })),
      load_ads_actions: async (workspaceId) => ({ ...structuredClone(actionProof), workspace_id: workspaceId }),
    });

    // Search Terms explicit period: exact requested dates, PENDING while the advertiser end day is incomplete, tampering and next-day Start rejected.
    const searchDraft = await controller.createDraft({ workspace_id: workspace.workspace_id, origin: { kind: 'BLANK' } });
    searchDraft.reusable_configuration = { sources: { 'google-ads-search-reporting': { included: true, task_id: 'google-ads-search-terms-period',
      requested_date_start: '2026-10-29', requested_date_end: '2026-11-09' } } };
    const searchReview = await controller.reviewDraft(searchDraft);
    assert.equal(searchReview.can_start, true, JSON.stringify(searchReview.planning_blocking_reasons ?? searchReview.blocking_sources));
    assert.equal(searchReview.job_count, 1);
    const searchFrozen = searchReview.reviewed_draft;
    assert.equal(searchFrozen.task_id, 'google-ads-search-terms-period');
    const searchResolved = searchFrozen.resolved_configuration.sources['google-ads-search-reporting'];
    assert.equal(searchResolved.reference_date, '2026-11-08');
    assert.equal(searchResolved.period_status_at_review, 'PENDING_FINAL_DAY');
    assert.equal(searchResolved.jobs[0].requested_date_end, '2026-11-09');

    const tampered = structuredClone(searchFrozen);
    tampered.resolved_configuration.sources['google-ads-search-reporting'].jobs[0].requested_date_end = '2026-11-08';
    await assert.rejects(() => controller.startDraft(tampered));
    assert.equal(state.listRuns(workspace.workspace_id).length, 0, 'tampered explicit period reserves nothing');

    now = new Date('2026-11-09T20:00:00Z'); // The advertiser day has moved on: the reviewed day must not be reused.
    await assert.rejects(() => controller.startDraft(searchFrozen), /Review again/u);
    now = new Date('2026-11-09T04:00:00Z');
    const started = await controller.startDraft(searchFrozen);
    assert.equal(started.jobs.length, 1);
    assert.equal(started.jobs[0].job_key, 'SEARCH_TERMS');
    assert.equal(state.listRuns(workspace.workspace_id).length, 1);

    // Approved 2026-11-12: the same explicit period is a persistent Saved Preset dataset. Review and Start reserve the identical single Job.
    const periodPreset = state.createSavedCollectionPreset({ workspace_id: workspace.workspace_id, preset_name: 'Explicit period preset',
      reusable_configuration: searchDraft.reusable_configuration });
    await controller.cancelRun(started.run.run_id);
    const presetPeriodReview = await controller.reviewDraft({ ...searchDraft, origin: { kind: 'SAVED_PRESET', preset_id: periodPreset.preset_id } });
    assert.equal(presetPeriodReview.can_start, true, JSON.stringify(presetPeriodReview.planning_blocking_reasons ?? presetPeriodReview.blocking_sources));
    const presetPeriodStarted = await controller.startDraft(presetPeriodReview.reviewed_draft);
    assert.equal(presetPeriodStarted.jobs.length, 1);
    assert.equal(presetPeriodStarted.jobs[0].job_key, 'SEARCH_TERMS');
    assert.equal(state.listRuns(workspace.workspace_id).length, 2);

    // Action explicit period: one native action Job per grain and date basis with the exact requested dates; no rolling window.
    // A Workspace may hold one active Run, so the action leg uses its own Workspace.
    const actionWorkspace = state.createWorkspace({ workspace_name: 'Synthetic explicit action period' });
    state.upsertSourceConnection({ workspace_id: actionWorkspace.workspace_id, source_id: 'google-ads-search-reporting', credential_ref: 'synthetic', safe_metadata: { customer_id: customer } });
    const actionDraft = await controller.createDraft({ workspace_id: actionWorkspace.workspace_id, origin: { kind: 'BLANK' } });
    actionDraft.reusable_configuration = { sources: { 'google-ads-search-reporting': { included: true, task_id: 'google-ads-action-conversions',
      customer_id: customer, action_artifact_id: 'accepted-actions', action_resources: resources, grains: ['CAMPAIGN'],
      date_bases: ['INTERACTION_DATE', 'CONVERSION_DATE'], date_mode: 'EXPLICIT', requested_date_start: '2026-08-24', requested_date_end: '2026-09-23' } } };
    now = new Date('2026-11-09T04:00:00Z');
    const actionReview = await controller.reviewDraft(actionDraft);
    assert.equal(actionReview.can_start, true, JSON.stringify(actionReview.planning_blocking_reasons ?? actionReview.blocking_sources));
    assert.equal(actionReview.job_count, 2);
    const actionResolved = actionReview.reviewed_draft.resolved_configuration.sources['google-ads-search-reporting'];
    for (const job of actionResolved.jobs) {
      assert.equal(job.window_id, 'EXPLICIT');
      assert.equal(job.requested_date_start, '2026-08-24');
      assert.equal(job.requested_date_end, '2026-09-23');
    }
    const actionStarted = await controller.startDraft(actionReview.reviewed_draft);
    assert.equal(actionStarted.jobs.length, 2);
    assert.deepEqual(actionStarted.jobs.map(job => job.job_key).sort(), ['ACTION_CONVERSIONS_CAMPAIGN__EXPLICIT__CONVERSION_DATE', 'ACTION_CONVERSIONS_CAMPAIGN__EXPLICIT__INTERACTION_DATE']);
    assert.equal(state.listRuns(actionWorkspace.workspace_id).length, 1);

    console.log('PASS controller explicit periods: Search Terms period reviewed as PENDING_FINAL_DAY in the advertiser time zone, tampered and next-day Start rejected before reservation; explicit action period reserves exact-date native Jobs');
  }
  finally {
    state.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
