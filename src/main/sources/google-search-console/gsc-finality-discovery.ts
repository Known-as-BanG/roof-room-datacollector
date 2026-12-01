import type { JsonObject } from '../../../shared/run-job';
import { inspectGscDateCoverage, parseGscDateResponse, pacificDate, requireGscPropertySelection } from './gsc-date-coverage';
import { requireApiObject } from '../google-api/api-helpers';
import { GSC_FINALITY_DISCOVERY_TASK } from '../../../shared/google-api';
export { GSC_FINALITY_DISCOVERY_TASK, GSC_FINALIZED_REPORTS_TASK } from '../../../shared/google-api';
export const gscDateOffset = (date: string, days: number): string => new Date(Date.parse(`${date}T00:00:00.000Z`) + days * 86400000).toISOString().slice(0, 10);

export const discoveryConfiguration = (siteUrl: string, at: Date): JsonObject => {
  requireGscPropertySelection(siteUrl);
  const end = pacificDate(at);
  return { included: true, task_id: GSC_FINALITY_DISCOVERY_TASK, site_url: siteUrl, country_filter: 'TUR', search_type: 'web', time_zone: 'America/Los_Angeles',
    date_ranges: [{ job_key: GSC_FINALITY_DISCOVERY_TASK, task_id: GSC_FINALITY_DISCOVERY_TASK, dataset_type: 'FINALITY_DISCOVERY',
      search_type: 'web', time_zone: 'America/Los_Angeles', requested_date_start: gscDateOffset(end, -55), requested_date_end: end }] };
};

export const parseGscDiscovery = (value: unknown, context: Record<string, unknown>) => {
  const envelope = requireApiObject(value, 'GSC discovery evidence');
  if (envelope.schema_version !== 1 || context.task_id !== GSC_FINALITY_DISCOVERY_TASK) throw new Error('Invalid GSC discovery version or task.');
  const parsed = parseGscDateResponse(envelope, 'all');
  requireGscPropertySelection(context.site_url);
  if (parsed.request.site_url !== context.site_url || parsed.request.search_type !== 'web' || parsed.request.country_filter !== 'TUR'
    || context.country_filter !== 'TUR' || parsed.request.start_date !== context.requested_date_start
    || parsed.request.end_date !== context.requested_date_end
    || parsed.request.end_date !== pacificDate(new Date(parsed.response_received_at))) throw new Error('GSC discovery request/receipt scope differs.');
  return parsed;
};

export interface GscFinalityEvidence {
  evidence_version: 1; workspace_id: string; site_url: string; search_type: 'web'; country_filter: 'TUR';
  run_id: string; job_id: string; artifact_id: string; attempt_id: string; validation_id: string;
  artifact_sha256: string; artifact_byte_size: number; validation_status: 'VALID';
  request_start_date: string; request_end_date: string; first_incomplete_date: string; response_received_at: string;
}

export const finalizedGscWindow = (evidence: GscFinalityEvidence, workspaceId: string, siteUrl: string, at: Date) => {
  const cutoff = evidence.first_incomplete_date;
  if (evidence.evidence_version !== 1 || evidence.workspace_id !== workspaceId || evidence.site_url !== siteUrl || evidence.search_type !== 'web'
    || evidence.country_filter !== 'TUR' || evidence.validation_status !== 'VALID' || !/^[a-f0-9]{64}$/u.test(evidence.artifact_sha256)
    || !Number.isInteger(evidence.artifact_byte_size) || evidence.artifact_byte_size <= 0
    || !['run_id', 'job_id', 'artifact_id', 'attempt_id', 'validation_id'].every(key => typeof evidence[key as keyof GscFinalityEvidence] === 'string' && evidence[key as keyof GscFinalityEvidence])
    || !/^\d{4}-\d{2}-\d{2}$/u.test(cutoff) || !Number.isFinite(Date.parse(`${cutoff}T00:00:00.000Z`)) || gscDateOffset(cutoff, 0) !== cutoff
    || !Number.isFinite(Date.parse(evidence.response_received_at)) || Date.parse(evidence.response_received_at) > at.getTime()
    || pacificDate(new Date(evidence.response_received_at)) !== pacificDate(at)
    || evidence.request_end_date !== pacificDate(at) || cutoff > evidence.request_end_date
    || gscDateOffset(cutoff, -28) < evidence.request_start_date) throw new Error('Accepted GSC finality boundary is missing, invalid, expired or differs from the selected scope; discover and Review again.');
  return { requested_date_start: gscDateOffset(cutoff, -28), requested_date_end: gscDateOffset(cutoff, -1) };
};

export const requireFrozenGscScope = (context: Record<string, unknown>, at: Date) => {
  const evidence = requireApiObject(context.finality_evidence, 'Frozen GSC finality evidence') as unknown as GscFinalityEvidence;
  const range = finalizedGscWindow(evidence, String(context.workspace_id), String(context.site_url), at);
  if (context.requested_date_start !== range.requested_date_start || context.requested_date_end !== range.requested_date_end
    || context.country_filter !== 'TUR' || context.search_type !== 'web') throw new Error('Frozen GSC request differs from its finality evidence.');
  return { evidence, range };
};

export const requireScopedGscFinality = (coverage: unknown, context: Record<string, unknown>, at: Date) => {
  const { evidence, range } = requireFrozenGscScope(context, at);
  if (inspectGscDateCoverage(coverage, context, at.toISOString()).finality.status !== 'SUPPORTED') throw new Error('Same-Attempt GSC finality is not established; Review again.');
  const envelope = requireApiObject(coverage, 'GSC same-Attempt finality');
  const probe = parseGscDateResponse(envelope.finality_probe, 'all');
  if (envelope.schema_version !== 2 || probe.request.site_url !== context.site_url || probe.request.search_type !== 'web'
    || probe.request.country_filter !== 'TUR' || probe.request.start_date !== range.requested_date_start
    || probe.first_incomplete_date !== evidence.first_incomplete_date || Date.parse(probe.response_received_at) > at.getTime()) {
    throw new Error('GSC latest boundary changed or is unavailable; preserve the reviewed dates and Review again.');
  }
};
