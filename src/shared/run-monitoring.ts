import type { JobRecord, ValidationStatus } from './run-job';

// Separates what a Run configured (Jobs frozen at Start), what actually executed (Attempts), what validated, and what was accepted as artifacts.
export interface RunMonitoringSummary {
  configured_jobs: number;
  executed_jobs: number;
  completed_jobs: number;
  failed_jobs: number;
  manual_action_jobs: number;
  not_executed_jobs: number;
  validation_counts: Partial<Record<ValidationStatus, number>>;
  artifact_count: number;
}

export const summarizeRunMonitoring = (jobs: readonly JobRecord[]): RunMonitoringSummary => {
  const validation_counts: Partial<Record<ValidationStatus, number>> = {};
  for (const job of jobs) {
    if (job.validation_status !== 'NOT_RUN') {
      validation_counts[job.validation_status] = (validation_counts[job.validation_status] ?? 0) + 1;
    }
  }
  const executed = jobs.filter((job) => job.attempt_count > 0);
  return {
    configured_jobs: jobs.length,
    executed_jobs: executed.length,
    completed_jobs: jobs.filter((job) => job.execution_status === 'COMPLETED').length,
    failed_jobs: jobs.filter((job) => job.execution_status === 'FAILED').length,
    manual_action_jobs: jobs.filter((job) => job.execution_status === 'MANUAL_ACTION_REQUIRED').length,
    not_executed_jobs: jobs.length - executed.length,
    validation_counts,
    artifact_count: jobs.filter((job) => job.accepted_artifact_id !== null).length,
  };
};

/** The reason a Job did not produce an accepted artifact, or null when it did or is still pending. */
export const getJobBlockerReason = (
  job: Pick<JobRecord, 'execution_status' | 'validation_status' | 'accepted_artifact_id'>,
  lastErrorCode: string | null,
): string | null => {
  if (job.accepted_artifact_id !== null) return null;
  if (job.execution_status === 'MANUAL_ACTION_REQUIRED') return `Manual action required${lastErrorCode ? `: ${lastErrorCode}` : ''}`;
  if (job.execution_status === 'FAILED') return `Failed${lastErrorCode ? `: ${lastErrorCode}` : ''}`;
  if (job.execution_status === 'CANCELLED') return 'Cancelled before acceptance';
  if (job.execution_status === 'COMPLETED' && job.validation_status !== 'VALID') return `Validation ${job.validation_status}`;
  return null;
};
