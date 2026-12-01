import type { JsonObject } from '../../shared/run-job';
import { GSC_FINALIZED_REPORTS_TASK, finalizedGscWindow, type GscFinalityEvidence } from '../sources/google-search-console/gsc-finality-discovery';

export const resolveFinalizedGscSources = (workspaceId: string, siteUrl: string, proofs: GscFinalityEvidence[], at: Date): JsonObject => {
  if (proofs.length === 0) throw new Error('No ACCEPTED positive GSC finality boundary exists for this property; run a separately authorized discovery first.');
  const sorted = [...proofs].sort((a, b) => b.response_received_at.localeCompare(a.response_received_at) || a.artifact_id.localeCompare(b.artifact_id));
  const proof = sorted[0];
  if (sorted.some(p => p.response_received_at === proof.response_received_at && p.first_incomplete_date !== proof.first_incomplete_date)) throw new Error('Conflicting GSC finality boundaries; discover and Review again.');
  const range = finalizedGscWindow(proof, workspaceId, siteUrl, at);
  return Object.fromEntries([
    ['google-search-console-query', 'gsc-query-current-28'],
    ['google-search-console-query-page', 'gsc-query-page-current-28-days'],
  ].map(([sourceId, jobKey]) => [sourceId, { included: true, task_id: GSC_FINALIZED_REPORTS_TASK,
    site_url: siteUrl, country_filter: 'TUR', search_type: 'web', time_zone: 'America/Los_Angeles',
    finality_evidence: structuredClone(proof), date_ranges: [{ job_key: jobKey, task_id: GSC_FINALIZED_REPORTS_TASK,
      workspace_id: workspaceId, search_type: 'web', time_zone: 'America/Los_Angeles', ...range, finality_evidence: structuredClone(proof) }] }])) as unknown as JsonObject;
};
