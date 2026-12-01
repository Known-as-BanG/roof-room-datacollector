import type { BlogWritingPackV2Requirements, BlogWritingPackV2ReadinessEvaluation } from './blog-writing-pack-v2-readiness';
import type { BlogWritingPackV2ResolvedEvidence, BlogWritingPackV2Selection } from './blog-writing-pack-v2-selection';

export type DesktopBlogV2Requirements = Required<Pick<BlogWritingPackV2Requirements,
  'keyword_planner_keywords' | 'serp_queries' | 'ads_requested_dates' | 'gsc_requested_dates' | 'ga4_requested_dates' | 'keyword_planner_scope'>>;

export type DesktopBlogV2Intent = { workspace_id: string } & (
  | { action: 'CATALOG' }
  | { action: 'PUBLICATIONS'; draft_id: string }
  | { action: 'OPEN_JSON'; draft_id: string; package_id: string }
  | { action: 'REVEAL_JSON'; draft_id: string; package_id: string }
  | { action: 'REVIEW'; requirements: DesktopBlogV2Requirements; selections: BlogWritingPackV2Selection[] }
  | { action: 'FREEZE'; review_id: string }
  | { action: 'LOAD'; draft_id: string }
  | { action: 'EVALUATE' | 'PUBLISH'; draft_id: string; revision: string }
);

export type DesktopBlogV2Evidence = Pick<BlogWritingPackV2ResolvedEvidence,
  'workspace_id' | 'source_id' | 'dataset_type' | 'run_id' | 'job_id' | 'attempt_id' | 'validation_id' | 'artifact_id'
  | 'artifact_sha256' | 'artifact_byte_size' | 'validation_status' | 'acquired_at'> & { requested_scope: Record<string, string> };

export interface DesktopBlogV2Candidate extends BlogWritingPackV2Selection {
  source_id: string;
  dataset_type: string;
  eligibility: 'ELIGIBLE' | 'INELIGIBLE';
  reason: 'ACCEPTED_EVIDENCE' | 'EVIDENCE_UNAVAILABLE';
  evidence: DesktopBlogV2Evidence | null;
}

export type DesktopBlogV2Readiness = Pick<BlogWritingPackV2ReadinessEvaluation,
  'coverage_status' | 'delivery_readiness' | 'coverage_scope' | 'datasets' | 'blockers'> & {
    field_checks: Array<Pick<BlogWritingPackV2ReadinessEvaluation['field_checks'][number],
      'run_id' | 'job_id' | 'artifact_id' | 'dataset_type' | 'row_count' | 'fields'>>;
  };

export interface DesktopBlogV2Snapshot {
  kind: 'REVIEW' | 'DRAFT' | 'BLOCKED' | 'PUBLISHED';
  workspace_id: string;
  draft_id: string;
  created_at: string;
  revision: string | null;
  can_publish: boolean;
  requirements: BlogWritingPackV2Requirements | null;
  evidence: DesktopBlogV2Evidence[];
  readiness: DesktopBlogV2Readiness;
  publication?: { package_id: string; publication_status: 'JSON_ONLY_PUBLISHED'; delivery_status: 'INCOMPLETE' };
}

export interface DesktopBlogV2PublicationIdentity { workspace_id: string; draft_id: string; package_id: string; }
export type DesktopBlogV2Result = DesktopBlogV2Snapshot
  | ({ kind: 'PUBLICATION_ACTION'; action: 'OPEN_JSON' | 'REVEAL_JSON' } & DesktopBlogV2PublicationIdentity)
  | { kind: 'PUBLICATIONS'; workspace_id: string; draft_id: string; publications: Array<{ package_id: string; created_at: string }> } | {
  kind: 'CATALOG'; workspace_id: string; candidates: DesktopBlogV2Candidate[];
  drafts: Array<{ draft_id: string; created_at: string; selected_count: number; requirements_frozen: boolean }>;
};

export type DesktopBlogV2ErrorCode = 'INVALID_INTENT' | 'INVALID_REQUIREMENTS' | 'WORKSPACE_UNAVAILABLE'
  | 'REVIEW_UNAVAILABLE' | 'EVIDENCE_CHANGED' | 'DRAFT_UNAVAILABLE' | 'DRAFT_CHANGED' | 'OPERATION_FAILED' | 'LOCAL_RESULT_INVALID'
  | 'PUBLICATION_UNAVAILABLE' | 'PUBLICATION_INVALID' | 'PUBLICATION_MISMATCH' | 'OPEN_FAILED' | 'REVEAL_FAILED';
export type DesktopBlogV2Response = { ok: true; result: DesktopBlogV2Result }
  | { ok: false; error: { code: DesktopBlogV2ErrorCode; retryable: false } };

const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const exact = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).length === keys.length && keys.every((key) => Object.hasOwn(v, key));
const id = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/u.test(v) && v !== '.' && v !== '..';
const terms = (v: unknown) => v === null || (Array.isArray(v) && v.length > 0 && v.every((term) => typeof term === 'string' && term.trim().length > 0) && new Set(v).size === v.length);
const dates = (v: unknown) => v === null || (record(v) && exact(v, ['start_date', 'end_date']) && typeof v.start_date === 'string' && typeof v.end_date === 'string');

export const isDesktopBlogV2Intent = (value: unknown): value is DesktopBlogV2Intent => {
  if (!record(value) || !id(value.workspace_id)) return false;
  const base = ['action', 'workspace_id'];
  switch (value.action) {
    case 'CATALOG': return exact(value, base);
    case 'PUBLICATIONS':
    case 'LOAD': return exact(value, [...base, 'draft_id']) && id(value.draft_id);
    case 'OPEN_JSON': case 'REVEAL_JSON': return exact(value, [...base, 'draft_id', 'package_id']) && id(value.draft_id) && id(value.package_id);
    case 'FREEZE': return exact(value, [...base, 'review_id']) && id(value.review_id);
    case 'EVALUATE': case 'PUBLISH': return exact(value, [...base, 'draft_id', 'revision']) && id(value.draft_id)
      && typeof value.revision === 'string' && /^[a-f0-9]{64}$/u.test(value.revision);
    case 'REVIEW': {
      const r = value.requirements;
      if (!exact(value, [...base, 'requirements', 'selections']) || !record(r)
        || !exact(r, ['keyword_planner_keywords', 'serp_queries', 'ads_requested_dates', 'gsc_requested_dates', 'ga4_requested_dates', 'keyword_planner_scope'])
        || !terms(r.keyword_planner_keywords) || !terms(r.serp_queries)
        || !dates(r.ads_requested_dates) || !dates(r.gsc_requested_dates) || !dates(r.ga4_requested_dates)) return false;
      const scope = r.keyword_planner_scope;
      if (scope !== null && (!record(scope) || !exact(scope, ['requested_date_start', 'requested_date_end', 'country_code', 'language_code', 'keyword_plan_network'])
        || !Object.values(scope).every((v) => typeof v === 'string' && v.trim().length > 0))) return false;
      return Array.isArray(value.selections) && value.selections.length > 0 && value.selections.every((item) => record(item)
        && exact(item, ['run_id', 'job_id', 'artifact_id']) && id(item.run_id) && id(item.job_id) && id(item.artifact_id));
    }
    default: return false;
  }
};
