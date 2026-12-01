import type { JsonObject, JobPlan } from '../../shared/run-job';
import type { StateRepository } from '../storage/state-repository';
import { GSC_FINALITY_DISCOVERY_TASK } from '../sources/google-search-console/gsc-finality-discovery';

export interface GscDiscoveryExecutionInput {
  workspace_id: string;
  source_configuration: JsonObject;
  job_plans: JobPlan[];
}

export const executeGscDiscoveryPrerequisite = async (input: GscDiscoveryExecutionInput, dependencies: {
  repository: Pick<StateRepository, 'createRunFromJobPlans' | 'listJobs' | 'listAttempts'>;
  application_version: string;
  execute: (run_id: string) => Promise<unknown>;
}): Promise<string> => {
  if (input.job_plans.length !== 1 || input.job_plans[0].source_id !== 'google-search-console-query-page'
    || input.job_plans[0].job_key !== GSC_FINALITY_DISCOVERY_TASK
    || input.job_plans[0].source_context.task_id !== GSC_FINALITY_DISCOVERY_TASK) {
    throw new Error('GSC prerequisite requires exactly one discovery Job.');
  }
  const reserved = dependencies.repository.createRunFromJobPlans({ workspace_id: input.workspace_id,
    application_version: dependencies.application_version,
    configuration_snapshot: { purpose: 'GSC_FINALITY_PREREQUISITE', sources: {
      'google-search-console-query-page': input.source_configuration,
    } }, job_plans: input.job_plans });
  try { await dependencies.execute(reserved.run.run_id); }
  catch { throw new Error(`GSC discovery ${reserved.run.run_id} execution failed; inspect its preserved Attempt evidence.`); }
  const job = dependencies.repository.listJobs(reserved.run.run_id)[0];
  if (!job || job.execution_status !== 'COMPLETED' || job.validation_status !== 'VALID' || !job.accepted_artifact_id) {
    const attempt = job && dependencies.repository.listAttempts(job.job_id).at(-1);
    throw new Error(`GSC discovery ${reserved.run.run_id} did not produce accepted positive proof (${attempt?.error_code ?? job?.validation_status ?? 'MISSING_JOB'}); preset planning remains blocked.`);
  }
  return reserved.run.run_id;
};
