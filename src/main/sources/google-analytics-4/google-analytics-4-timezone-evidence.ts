import type { StateRepository } from '../../storage/state-repository';
import type { ProductionDataPackageLoader } from '../../export/production-data-package-loader';
import { GOOGLE_ANALYTICS_4_SOURCE_ID } from '../../../shared/google-analytics-4';
import { requireJobContext, requireRawBundle } from './google-analytics-4-validator';

const ACCEPTED_VALIDATION = new Set(['VALID', 'LOW_DATA', 'NO_DATA']);

// The property is bound by the accepted raw bundle's request, because Jobs may not carry property_id in their context.
export const readGoogleAnalytics4PropertyTimeZone = async (
  selection: { workspace_id: string; property_id: string },
  dependencies: {
    repository: Pick<StateRepository, 'listRuns' | 'listJobs'>;
    loader: Pick<ProductionDataPackageLoader, 'readAcceptedJobArtifact'>;
  },
): Promise<string> => {
  const references = dependencies.repository.listRuns(selection.workspace_id)
    .flatMap(run => dependencies.repository.listJobs(run.run_id))
    .filter(job => job.source_id === GOOGLE_ANALYTICS_4_SOURCE_ID
      && job.execution_status === 'COMPLETED' && ACCEPTED_VALIDATION.has(job.validation_status)
      && job.accepted_artifact_id !== null
      && (job.source_context?.property_id === undefined || job.source_context?.property_id === selection.property_id))
    .map(job => ({ run_id: job.run_id, job_id: job.job_id, source_context: job.source_context }));

  const timeZones = new Set<string>();
  for (const reference of references) {
    const context = requireJobContext(reference.source_context);
    const loaded = await dependencies.loader.readAcceptedJobArtifact(reference.run_id, reference.job_id);
    const body: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(loaded.bytes));
    const { bundle } = requireRawBundle(body, context);
    if (bundle.request.property_id !== selection.property_id) continue;
    const observed = bundle.pages.map(page => (JSON.parse(page.raw_body_text) as { metadata?: { timeZone?: unknown } }).metadata?.timeZone);
    if (observed.some(value => typeof value !== 'string' || value.trim().length === 0)) {
      throw new Error('GA4 accepted evidence does not establish the property timezone.');
    }
    for (const value of observed as string[]) {
      timeZones.add(new Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions().timeZone);
    }
  }

  if (timeZones.size === 0) {
    throw new Error('No ACCEPTED GA4 evidence exists for the selected property; timezone evidence is unavailable.');
  }
  if (timeZones.size !== 1) {
    throw new Error('GA4 accepted evidence has missing or conflicting property timezones; Review is blocked.');
  }
  return [...timeZones][0];
};
