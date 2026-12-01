import { BLOG_WRITING_PACK_V2_MANDATORY_DATASETS } from '../../shared/blog-writing-pack-v2-readiness';
import { isDesktopBlogV2Intent, type DesktopBlogV2ErrorCode, type DesktopBlogV2Readiness, type DesktopBlogV2Response, type DesktopBlogV2Result } from '../../shared/desktop-blog-writing-pack-v2';
import { blocksBlogV2Publication } from '../blog-writing-packs/blog-writing-pack-v2-publication-format';
import { snapshotBlogWritingPackV2Requirements } from '../blog-writing-packs/blog-writing-pack-v2-requirements';
import { DesktopBlogV2Error, type DesktopBlogWritingPackV2Controller } from './desktop-blog-writing-pack-v2-controller';

const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const exact = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).length === keys.length && keys.every((key) => Object.hasOwn(v, key));
const text = (v: unknown): v is string => typeof v === 'string';
const id = (v: unknown): v is string => text(v) && /^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/u.test(v) && v !== '.' && v !== '..';
const hash = (v: unknown) => text(v) && /^[a-f0-9]{64}$/u.test(v);
const count = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0;
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every(text);
const array = (v: unknown, check: (item: unknown) => boolean): boolean => Array.isArray(v) && v.every(check);
const datasets = new Set<string>([...BLOG_WRITING_PACK_V2_MANDATORY_DATASETS, 'INTEREST_OVER_TIME']);
const forbidden = (v: unknown): boolean => Array.isArray(v) ? v.some(forbidden) : record(v) && Object.entries(v).some(([key, value]) =>
  /(credential|token|secret|password|api[_-]?key|path|raw|provider[_-]?body|stack)/iu.test(key) || forbidden(value));
const evidence = (v: unknown): boolean => record(v) && exact(v, ['workspace_id', 'source_id', 'dataset_type', 'run_id', 'job_id', 'attempt_id',
  'validation_id', 'artifact_id', 'artifact_sha256', 'artifact_byte_size', 'validation_status', 'acquired_at', 'requested_scope'])
  && ['workspace_id', 'source_id', 'run_id', 'job_id', 'attempt_id', 'validation_id', 'artifact_id'].every((key) => id(v[key]))
  && text(v.dataset_type) && datasets.has(v.dataset_type) && hash(v.artifact_sha256) && count(v.artifact_byte_size)
  && ['VALID', 'LOW_DATA', 'NO_DATA'].includes(v.validation_status as string) && text(v.acquired_at)
  && record(v.requested_scope) && Object.values(v.requested_scope).every(text);
const fields = (v: unknown): boolean => record(v) && exact(v, ['field', 'status', 'observed_count', 'null_count', 'absent_count', ...(Object.hasOwn(v, 'derived_count') ? ['derived_count'] : [])])
  && text(v.field) && ['OBSERVED', 'DERIVED', 'NULL', 'ABSENT', 'UNRESOLVED', 'UNSUPPORTED'].includes(v.status as string)
  && ['observed_count', 'null_count', 'absent_count', ...(Object.hasOwn(v, 'derived_count') ? ['derived_count'] : [])].every((key) => count(v[key]));
const readiness = (v: unknown): boolean => record(v) && exact(v, ['coverage_status', 'delivery_readiness', 'coverage_scope', 'datasets', 'blockers', 'field_checks'])
  && ['NOT_READY', 'PARTIAL', 'COMPLETE'].includes(v.coverage_status as string) && v.delivery_readiness === 'NOT_EVALUATED'
  && v.coverage_scope === 'EXPLICIT_REQUIREMENTS_ONLY'
  && Array.isArray(v.datasets) && v.datasets.length === 7 && v.datasets.every((item, i) => record(item)
    && item.dataset_type === BLOG_WRITING_PACK_V2_MANDATORY_DATASETS[i]
    && exact(item, ['dataset_type', 'selected_count', 'usable_count', 'coverage_status', ...(Object.hasOwn(item, 'required_set_coverage') ? ['required_set_coverage'] : [])])
    && count(item.selected_count) && count(item.usable_count) && ['MISSING', 'BLOCKED', 'SATISFIED'].includes(item.coverage_status as string)
    && (!Object.hasOwn(item, 'required_set_coverage') || (record(item.required_set_coverage)
      && exact(item.required_set_coverage, ['status', 'required', 'observed', 'missing'])
      && ['UNRESOLVED', 'MISSING', 'SATISFIED'].includes(item.required_set_coverage.status as string)
      && (item.required_set_coverage.required === null || strings(item.required_set_coverage.required))
      && strings(item.required_set_coverage.observed) && strings(item.required_set_coverage.missing))))
  && array(v.field_checks, (item) => record(item) && exact(item, ['run_id', 'job_id', 'artifact_id', 'dataset_type', 'row_count', 'fields'])
    && id(item.run_id) && id(item.job_id) && id(item.artifact_id) && text(item.dataset_type) && datasets.has(item.dataset_type) && count(item.row_count) && array(item.fields, fields))
  && array(v.blockers, (item) => record(item) && exact(item, ['code', 'dataset_type', 'mandatory', 'selections', 'requirement_id', 'expected', 'actual', 'next_action'])
    && ['DATASET_MISSING', 'DECISION_REQUIRED', 'SOURCE_CHANGE_REQUIRED', 'WINDOW_MISMATCH', 'EVIDENCE_INVALID', 'ARTIFACT_INTEGRITY_FAILED', 'MEMBERSHIP_CHANGED', 'FIELD_ABSENT', 'FIELD_OBSERVATION_REQUIRED', 'FIELD_REPRESENTATION_INVALID'].includes(item.code as string)
    && text(item.dataset_type) && datasets.has(item.dataset_type) && typeof item.mandatory === 'boolean'
    && ['requirement_id', 'expected', 'actual', 'next_action'].every((key) => text(item[key]))
    && array(item.selections, (selection) => record(selection) && exact(selection, ['run_id', 'job_id', 'attempt_id', 'validation_id', 'artifact_id']) && Object.values(selection).every(id)));

const requireSafeResult = (value: unknown, workspace_id: string): DesktopBlogV2Result => {
  if (!record(value) || value.workspace_id !== workspace_id || forbidden(value)) throw new Error('Unsafe result');
  if (value.kind === 'PUBLICATION_ACTION') {
    if (!exact(value, ['kind', 'action', 'workspace_id', 'draft_id', 'package_id']) || !['OPEN_JSON', 'REVEAL_JSON'].includes(value.action as string)
      || !id(value.draft_id) || !id(value.package_id)) throw new Error('Unsafe publication action');
  } else if (value.kind === 'PUBLICATIONS') {
    if (!exact(value, ['kind', 'workspace_id', 'draft_id', 'publications']) || !id(value.draft_id)
      || !array(value.publications, (item) => record(item) && exact(item, ['package_id', 'created_at']) && id(item.package_id) && text(item.created_at))) throw new Error('Unsafe publication list');
  } else if (value.kind === 'CATALOG') {
    if (!exact(value, ['kind', 'workspace_id', 'candidates', 'drafts'])
      || !array(value.candidates, (item) => record(item) && exact(item, ['run_id', 'job_id', 'artifact_id', 'source_id', 'dataset_type', 'eligibility', 'reason', 'evidence'])
        && ['run_id', 'job_id', 'artifact_id', 'source_id'].every((key) => id(item[key])) && text(item.dataset_type) && datasets.has(item.dataset_type)
        && (item.eligibility === 'ELIGIBLE' ? item.reason === 'ACCEPTED_EVIDENCE' && evidence(item.evidence) && record(item.evidence) && item.evidence.workspace_id === workspace_id
          : item.eligibility === 'INELIGIBLE' && item.reason === 'EVIDENCE_UNAVAILABLE' && item.evidence === null))
      || !array(value.drafts, (item) => record(item) && exact(item, ['draft_id', 'created_at', 'selected_count', 'requirements_frozen'])
        && id(item.draft_id) && text(item.created_at) && count(item.selected_count) && typeof item.requirements_frozen === 'boolean')) throw new Error('Unsafe catalog');
  } else {
    if (!['REVIEW', 'DRAFT', 'BLOCKED', 'PUBLISHED'].includes(value.kind as string)
      || !exact(value, ['kind', 'workspace_id', 'draft_id', 'created_at', 'revision', 'can_publish', 'requirements', 'evidence', 'readiness', ...(value.kind === 'PUBLISHED' ? ['publication'] : [])])
      || typeof value.can_publish !== 'boolean'
      || !id(value.draft_id) || !text(value.created_at) || (value.kind === 'REVIEW' ? value.revision !== null : !hash(value.revision))
      || !array(value.evidence, (item) => evidence(item) && record(item) && item.workspace_id === workspace_id) || !readiness(value.readiness)) throw new Error('Unsafe snapshot');
    if (value.requirements !== null) snapshotBlogWritingPackV2Requirements(value.requirements);
    const assessment = value.readiness as DesktopBlogV2Readiness;
    if (value.can_publish !== (value.requirements !== null && assessment.coverage_status === 'COMPLETE'
      && !assessment.blockers.some(blocksBlogV2Publication))) throw new Error('Inconsistent publication readiness');
    if (value.kind === 'PUBLISHED' && (!record(value.publication) || !exact(value.publication, ['package_id', 'publication_status', 'delivery_status'])
      || !id(value.publication.package_id) || value.publication.publication_status !== 'JSON_ONLY_PUBLISHED' || value.publication.delivery_status !== 'INCOMPLETE')) throw new Error('Unsafe publication');
  }
  return structuredClone(value) as unknown as DesktopBlogV2Result;
};
const failure = (code: DesktopBlogV2ErrorCode): DesktopBlogV2Response => ({ ok: false, error: { code, retryable: false } });
export const createDesktopBlogWritingPackV2Handler = <Event>(dependencies: {
  assertTrustedSender(event: Event): void; controller: Pick<DesktopBlogWritingPackV2Controller, 'execute'>;
}) => async (event: Event, intent: unknown): Promise<DesktopBlogV2Response> => {
  dependencies.assertTrustedSender(event);
  if (!isDesktopBlogV2Intent(intent)) return failure('INVALID_INTENT');
  let result;
  try { result = await dependencies.controller.execute(intent); }
  catch (error) { return failure(error instanceof DesktopBlogV2Error ? error.code : 'OPERATION_FAILED'); }
  try { return { ok: true, result: requireSafeResult(result, intent.workspace_id) }; }
  catch { return failure('LOCAL_RESULT_INVALID'); }
};
