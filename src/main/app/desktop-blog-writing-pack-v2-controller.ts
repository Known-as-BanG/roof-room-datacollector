import { BlogV2PublicationAccessError } from './application-file-access';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { BLOG_WRITING_PACK_V2_CURRENT_REQUIREMENTS } from '../../shared/blog-writing-pack-v2-readiness';
import type { BlogWritingPackV2Draft } from '../../shared/blog-writing-pack-v2-draft';
import type { BlogWritingPackV2ResolvedEvidence } from '../../shared/blog-writing-pack-v2-selection';
import { isDesktopBlogV2Intent, type DesktopBlogV2PublicationIdentity, type DesktopBlogV2Evidence, type DesktopBlogV2ErrorCode, type DesktopBlogV2Intent, type DesktopBlogV2Readiness, type DesktopBlogV2Result, type DesktopBlogV2Snapshot } from '../../shared/desktop-blog-writing-pack-v2';
import { assembleBlogWritingPackV2Draft } from '../blog-writing-packs/blog-writing-pack-assembler';
import { evaluateBlogWritingPackV2Readiness } from '../blog-writing-packs/blog-writing-pack-v2-readiness';
import { snapshotBlogWritingPackV2Requirements } from '../blog-writing-packs/blog-writing-pack-v2-requirements';
import { DATASET_BY_SOURCE, resolveBlogWritingPackV2Selections } from '../blog-writing-packs/blog-writing-pack-v2-selection-resolver';
import { publishBlogWritingPackV2 } from '../blog-writing-packs/blog-writing-pack-v2-publisher';
import type { BlogWritingPackStore } from '../blog-writing-packs/blog-writing-pack-store';
import type { RunRecord } from '../../shared/run-job';
import { blocksBlogV2Publication } from '../blog-writing-packs/blog-writing-pack-v2-publication-format';

export class DesktopBlogV2Error extends Error {
  constructor(readonly code: DesktopBlogV2ErrorCode) { super(code); }
}

type Dependencies = Parameters<typeof evaluateBlogWritingPackV2Readiness>[1] & {
  repository: { getWorkspace(id: string): { workspace_id: string } | null; listRuns(id: string): RunRecord[] };
  store: Pick<BlogWritingPackStore, 'readDraft' | 'saveDraft' | 'listDrafts' | 'publishJsonV2' | 'listJsonV2'>;
  file_actions: { open(identity: DesktopBlogV2PublicationIdentity): Promise<void>; reveal(identity: DesktopBlogV2PublicationIdentity): Promise<void> };
  now(): Date; create_id(): string; application_version: string;
};
const revision = (draft: BlogWritingPackV2Draft): string => createHash('sha256').update(JSON.stringify(draft)).digest('hex');
const evidenceSummary = (item: BlogWritingPackV2ResolvedEvidence): DesktopBlogV2Evidence => {
  const { workspace_id, source_id, dataset_type, run_id, job_id, attempt_id, validation_id, artifact_id,
    artifact_sha256, artifact_byte_size, validation_status, acquired_at } = item;
  const context = item.requested_context as Record<string, unknown>;
  const scopeKeys = ['requested_date_start', 'requested_date_end', 'start_date', 'end_date', 'country_code', 'language_code',
    'keyword_plan_network', 'snapshot_date', 'property_id', 'site_url', 'customer_id'];
  return { workspace_id, source_id, dataset_type, run_id, job_id, attempt_id, validation_id, artifact_id,
    artifact_sha256, artifact_byte_size, validation_status, acquired_at,
    requested_scope: Object.fromEntries(scopeKeys.filter((key) => typeof context[key] === 'string').map((key) => [key, context[key] as string])) };
};
const readinessSummary = (value: Awaited<ReturnType<typeof evaluateBlogWritingPackV2Readiness>>): DesktopBlogV2Readiness => ({
  coverage_status: value.coverage_status, delivery_readiness: value.delivery_readiness, coverage_scope: value.coverage_scope,
  datasets: value.datasets, blockers: value.blockers,
  field_checks: value.field_checks.map(({ run_id, job_id, artifact_id, dataset_type, row_count, fields }) => ({ run_id, job_id, artifact_id, dataset_type, row_count, fields })),
});

export class DesktopBlogWritingPackV2Controller {
  private review: BlogWritingPackV2Draft | null = null;
  private reviewSequence = 0;
  constructor(private readonly dependencies: Dependencies) {}

  private async assess(draft: BlogWritingPackV2Draft, publication = false) {
    return evaluateBlogWritingPackV2Readiness({ package_id: draft.package_id, workspace_id: draft.workspace_id,
      requirements: draft.requirements ?? BLOG_WRITING_PACK_V2_CURRENT_REQUIREMENTS, evaluated_at: this.dependencies.now().toISOString(),
      ...(publication ? { evaluation_phase: 'PUBLICATION' as const } : {}),
    }, { ...this.dependencies, store: { readDraft: async () => structuredClone(draft) } });
  }

  private snapshot(draft: BlogWritingPackV2Draft, kind: DesktopBlogV2Snapshot['kind'], readiness: Awaited<ReturnType<typeof this.assess>>): DesktopBlogV2Snapshot {
    return { kind, workspace_id: draft.workspace_id, draft_id: draft.package_id, created_at: draft.created_at,
      revision: kind === 'REVIEW' ? null : revision(draft), requirements: draft.requirements ?? null,
      can_publish: draft.requirements !== undefined && readiness.coverage_status === 'COMPLETE' && !readiness.blockers.some(blocksBlogV2Publication),
      evidence: draft.selected_evidence.map(evidenceSummary), readiness: readinessSummary(readiness) };
  }

  async execute(intent: DesktopBlogV2Intent): Promise<DesktopBlogV2Result> {
    if (!isDesktopBlogV2Intent(intent)) throw new DesktopBlogV2Error('INVALID_INTENT');
    const request = structuredClone(intent);
    if (this.dependencies.repository.getWorkspace(request.workspace_id) === null) throw new DesktopBlogV2Error('WORKSPACE_UNAVAILABLE');
    if (request.action === 'OPEN_JSON' || request.action === 'REVEAL_JSON') {
      const identity = { workspace_id: request.workspace_id, draft_id: request.draft_id, package_id: request.package_id };
      try {
        await (request.action === 'OPEN_JSON' ? this.dependencies.file_actions.open(identity) : this.dependencies.file_actions.reveal(identity));
      } catch (error) {
        throw new DesktopBlogV2Error(error instanceof BlogV2PublicationAccessError ? error.code : request.action === 'OPEN_JSON' ? 'OPEN_FAILED' : 'REVEAL_FAILED');
      }
      return { kind: 'PUBLICATION_ACTION', action: request.action, ...identity };
    }
    if (request.action === 'PUBLICATIONS') {
      let draft;
      try {
        draft = await this.dependencies.store.readDraft(request.draft_id);
        if (draft.workspace_id !== request.workspace_id) throw new Error('Workspace');
      } catch { throw new DesktopBlogV2Error('DRAFT_UNAVAILABLE'); }
      const publications = (await this.dependencies.store.listJsonV2(request.workspace_id, request.draft_id))
        .filter(({ manifest }) => isDeepStrictEqual(manifest.selected_evidence, draft.selected_evidence)
          && (draft.requirements === undefined || isDeepStrictEqual(manifest.readiness.evaluation.requirements, draft.requirements)))
        .map(({ manifest }) => ({ package_id: manifest.package_id, created_at: manifest.created_at }));
      return { kind: 'PUBLICATIONS', workspace_id: request.workspace_id, draft_id: request.draft_id, publications };
    }
    if (request.action === 'CATALOG') {
      const candidates = [];
      for (const run of this.dependencies.repository.listRuns(request.workspace_id)) {
        if (run.workspace_id !== request.workspace_id || !['COMPLETED', 'COMPLETED_WITH_WARNINGS'].includes(run.run_status)) continue;
        for (const job of this.dependencies.repository.listJobs(run.run_id)) {
          const dataset_type = DATASET_BY_SOURCE[job.source_id];
          if (dataset_type === undefined || job.accepted_artifact_id === null) continue;
          const selection = { run_id: run.run_id, job_id: job.job_id, artifact_id: job.accepted_artifact_id };
          let evidence: DesktopBlogV2Evidence | null = null;
          try {
            const [resolved] = await resolveBlogWritingPackV2Selections({ recipe_version: 2, workspace_id: request.workspace_id, selections: [selection] }, this.dependencies);
            evidence = evidenceSummary(resolved);
          } catch { /* Unavailable evidence stays visible and cannot be selected. */ }
          candidates.push({ ...selection, source_id: job.source_id, dataset_type,
            eligibility: evidence === null ? 'INELIGIBLE' as const : 'ELIGIBLE' as const,
            reason: evidence === null ? 'EVIDENCE_UNAVAILABLE' as const : 'ACCEPTED_EVIDENCE' as const, evidence });
        }
      }
      const drafts = (await this.dependencies.store.listDrafts(request.workspace_id)).map((draft) => ({
        draft_id: draft.package_id, created_at: draft.created_at, selected_count: draft.selected_evidence.length, requirements_frozen: draft.requirements !== undefined,
      }));
      return { kind: 'CATALOG', workspace_id: request.workspace_id, candidates, drafts };
    }
    if (request.action === 'REVIEW') {
      const sequence = ++this.reviewSequence;
      let requirements;
      try { requirements = snapshotBlogWritingPackV2Requirements({ ...BLOG_WRITING_PACK_V2_CURRENT_REQUIREMENTS, ...request.requirements }); }
      catch { throw new DesktopBlogV2Error('INVALID_REQUIREMENTS'); }
      this.review = null;
      let draft;
      try {
        draft = await assembleBlogWritingPackV2Draft({ package_id: this.dependencies.create_id(), created_at: this.dependencies.now().toISOString(),
          application_version: this.dependencies.application_version, requirements,
          selection: { recipe_version: 2, workspace_id: request.workspace_id, selections: request.selections },
        }, this.dependencies);
      } catch { throw new DesktopBlogV2Error('EVIDENCE_CHANGED'); }
      const readiness = await this.assess(draft);
      if (sequence !== this.reviewSequence) throw new DesktopBlogV2Error('REVIEW_UNAVAILABLE');
      this.review = structuredClone(draft);
      return this.snapshot(draft, 'REVIEW', readiness);
    }
    if (request.action === 'FREEZE') {
      const reviewed = this.review;
      if (reviewed === null || reviewed.package_id !== request.review_id || reviewed.workspace_id !== request.workspace_id) throw new DesktopBlogV2Error('REVIEW_UNAVAILABLE');
      this.review = null;
      try {
        const current = await assembleBlogWritingPackV2Draft({ package_id: reviewed.package_id, created_at: reviewed.created_at,
          application_version: reviewed.application_version, requirements: reviewed.requirements,
          selection: { recipe_version: 2, workspace_id: reviewed.workspace_id, selections: reviewed.selected_evidence.map(({ run_id, job_id, artifact_id }) => ({ run_id, job_id, artifact_id })) },
        }, this.dependencies);
        if (!isDeepStrictEqual(current, reviewed)) throw new Error('Changed evidence');
      } catch { throw new DesktopBlogV2Error('EVIDENCE_CHANGED'); }
      const readiness = await this.assess(reviewed);
      if (readiness.blockers.some((item) => ['artifact_integrity', 'frozen_provenance', 'accepted_evidence_identity'].includes(item.requirement_id))) {
        throw new DesktopBlogV2Error('EVIDENCE_CHANGED');
      }
      await this.dependencies.store.saveDraft(reviewed);
      return this.snapshot(reviewed, 'DRAFT', readiness);
    }
    let draft;
    try {
      draft = await this.dependencies.store.readDraft(request.draft_id);
      if (draft.workspace_id !== request.workspace_id) throw new Error('Workspace');
    } catch { throw new DesktopBlogV2Error('DRAFT_UNAVAILABLE'); }
    if (request.action !== 'LOAD' && revision(draft) !== request.revision) throw new DesktopBlogV2Error('DRAFT_CHANGED');
    const readiness = await this.assess(draft, request.action === 'PUBLISH');
    if (request.action !== 'PUBLISH') return this.snapshot(draft, 'DRAFT', readiness);
    if (draft.requirements === undefined || readiness.coverage_status !== 'COMPLETE' || readiness.blockers.some(blocksBlogV2Publication)) {
      return this.snapshot(draft, 'BLOCKED', readiness);
    }
    const result = await publishBlogWritingPackV2({ package_id: this.dependencies.create_id(), draft_id: draft.package_id,
      workspace_id: draft.workspace_id, requirements: draft.requirements, application_version: this.dependencies.application_version,
    }, { ...this.dependencies, now: this.dependencies.now, store: {
      readDraft: async (id) => {
        const current = await this.dependencies.store.readDraft(id);
        if (revision(current) !== request.revision || current.workspace_id !== request.workspace_id) throw new DesktopBlogV2Error('DRAFT_CHANGED');
        return current;
      },
      publishJsonV2: (...args) => this.dependencies.store.publishJsonV2(...args),
    } });
    if (result.status === 'BLOCKED') return this.snapshot(draft, 'BLOCKED', result.readiness);
    return { ...this.snapshot(draft, 'PUBLISHED', result.publication.manifest.readiness.evaluation), publication: {
      package_id: result.publication.manifest.package_id, publication_status: 'JSON_ONLY_PUBLISHED', delivery_status: 'INCOMPLETE',
    } };
  }
}
