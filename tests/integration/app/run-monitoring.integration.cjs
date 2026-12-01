// Deterministic checks for Run monitoring summaries (configured vs executed vs validated vs artifacts).
const assert = require('node:assert/strict');
const path = require('node:path');
const [build] = process.argv.slice(2);
const { summarizeRunMonitoring, getJobBlockerReason } = require(path.join(build, 'shared/run-monitoring.js'));
const job = (over) => ({ execution_status: 'PENDING', validation_status: 'NOT_RUN', attempt_count: 0, accepted_artifact_id: null, ...over });
const jobs = [
  job({ execution_status: 'COMPLETED', validation_status: 'VALID', attempt_count: 1, accepted_artifact_id: 'a1' }),
  job({ execution_status: 'COMPLETED', validation_status: 'NO_DATA', attempt_count: 1, accepted_artifact_id: 'a2' }),
  job({ execution_status: 'FAILED', validation_status: 'NOT_RUN', attempt_count: 2 }),
  job({ execution_status: 'MANUAL_ACTION_REQUIRED', attempt_count: 1 }),
  job({ execution_status: 'PENDING' }),
];
const s = summarizeRunMonitoring(jobs);
assert.deepEqual(s, { configured_jobs: 5, executed_jobs: 4, completed_jobs: 2, failed_jobs: 1, manual_action_jobs: 1,
  not_executed_jobs: 1, validation_counts: { VALID: 1, NO_DATA: 1 }, artifact_count: 2 });
assert.equal(getJobBlockerReason(jobs[0], null), null);
assert.equal(getJobBlockerReason(jobs[2], 'PROVIDER_ERROR'), 'Failed: PROVIDER_ERROR');
assert.equal(getJobBlockerReason(jobs[3], null), 'Manual action required');
assert.equal(getJobBlockerReason(jobs[4], null), null);
console.log('PASS Run monitoring summary separates configured, executed, validated and artifact Jobs (deterministic)');
