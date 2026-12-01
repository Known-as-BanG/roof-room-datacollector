import { useEffect, useRef, useState } from 'react';
import { BLOG_WRITING_PACK_V2_MANDATORY_DATASETS, type BlogWritingPackV2Requirements } from './shared/blog-writing-pack-v2-readiness';
import type { BlogWritingPackV2Selection } from './shared/blog-writing-pack-v2-selection';
import type { DesktopBlogV2Evidence, DesktopBlogV2Intent, DesktopBlogV2Requirements, DesktopBlogV2Result, DesktopBlogV2Snapshot } from './shared/desktop-blog-writing-pack-v2';

type Catalog = Extract<DesktopBlogV2Result, { kind: 'CATALOG' }>;
const dateFields = [
  ['adsStart', 'Ads start date'], ['adsEnd', 'Ads end date'],
  ['gscStart', 'GSC start date'], ['gscEnd', 'GSC end date'],
  ['ga4Start', 'GA4 Content start date'], ['ga4End', 'GA4 Content end date'],
  ['kwpStart', 'Keyword Planner start date'], ['kwpEnd', 'Keyword Planner end date'],
] as const;
type Form = Record<(typeof dateFields)[number][0] | 'keywords' | 'queries' | 'country' | 'language' | 'network', string>;
const emptyForm = (): Form => ({ adsStart: '', adsEnd: '', gscStart: '', gscEnd: '', ga4Start: '', ga4End: '', kwpStart: '', kwpEnd: '', keywords: '', queries: '', country: '', language: '', network: '' });
const key = (item: BlogWritingPackV2Selection): string => JSON.stringify([item.run_id, item.job_id, item.artifact_id]);
const formFrom = (r: BlogWritingPackV2Requirements | null): Form => ({
  keywords: r?.keyword_planner_keywords?.join('\n') ?? '', queries: r?.serp_queries?.join('\n') ?? '',
  adsStart: r?.ads_requested_dates?.start_date ?? '', adsEnd: r?.ads_requested_dates?.end_date ?? '',
  gscStart: r?.gsc_requested_dates?.start_date ?? '', gscEnd: r?.gsc_requested_dates?.end_date ?? '',
  ga4Start: r?.ga4_requested_dates?.start_date ?? '', ga4End: r?.ga4_requested_dates?.end_date ?? '',
  kwpStart: r?.keyword_planner_scope?.requested_date_start ?? '', kwpEnd: r?.keyword_planner_scope?.requested_date_end ?? '',
  country: r?.keyword_planner_scope?.country_code ?? '', language: r?.keyword_planner_scope?.language_code ?? '', network: r?.keyword_planner_scope?.keyword_plan_network ?? '',
});
const requiredTerms = (input: string): string[] | null => {
  if (input === '') return null;
  const values = input.split(/\r?\n/u).filter((line) => line !== '');
  if (values.length === 0 || values.some((line) => line.trim().length === 0) || new Set(values).size !== values.length) throw new Error('Enter unique nonblank terms, one per line, or leave the set unresolved.');
  return values;
};
const requirementsFrom = (form: Form): DesktopBlogV2Requirements => {
  const dates = (start_date: string, end_date: string) => {
    if (start_date === '' && end_date === '') return null;
    if (start_date === '' || end_date === '') throw new Error('Supply both date endpoints or leave the window unresolved.');
    return { start_date, end_date };
  };
  const kwpValues = [form.kwpStart, form.kwpEnd, form.country, form.language, form.network];
  if (kwpValues.some(Boolean) && !kwpValues.every(Boolean)) throw new Error('Complete the Keyword Planner dates, country, language and network, or leave its scope unresolved.');
  return { keyword_planner_keywords: requiredTerms(form.keywords), serp_queries: requiredTerms(form.queries),
    ads_requested_dates: dates(form.adsStart, form.adsEnd), gsc_requested_dates: dates(form.gscStart, form.gscEnd), ga4_requested_dates: dates(form.ga4Start, form.ga4End),
    keyword_planner_scope: kwpValues.every(Boolean) ? { requested_date_start: form.kwpStart, requested_date_end: form.kwpEnd, country_code: form.country, language_code: form.language, keyword_plan_network: form.network } : null };
};
const EvidenceIdentity = ({ evidence }: { evidence: DesktopBlogV2Evidence }) => <dl className="rr-blog-evidence-identity">
  {(['run_id', 'job_id', 'attempt_id', 'artifact_id', 'validation_id', 'acquired_at', 'validation_status', 'artifact_sha256', 'artifact_byte_size'] as const).map((field) =>
    <div key={field}><dt>{field}</dt><dd>{evidence[field]}</dd></div>)}
  {Object.entries(evidence.requested_scope).map(([field, value]) => <div key={field}><dt>{field}</dt><dd>{value}</dd></div>)}
</dl>;

const publicationError = (code: string): string => ({
  PUBLICATION_UNAVAILABLE: 'Published JSON is missing or inaccessible.',
  PUBLICATION_INVALID: 'Published JSON failed verification. It may be missing or modified; it was not replaced.',
  PUBLICATION_MISMATCH: 'This publication does not match the selected Workspace and frozen draft.',
  OPEN_FAILED: 'The verified JSON could not be opened. Check its default application or use Reveal JSON.',
  REVEAL_FAILED: 'The verified JSON could not be revealed in the file manager.',
  DRAFT_UNAVAILABLE: 'The selected frozen draft is missing or unavailable.',
}[code] ?? 'The publication could not be verified. Refresh publications and try again.');

export function BlogWritingPackV2View({ workspace_id, onDirtyChange }: { workspace_id: string; onDirtyChange(dirty: boolean): void }) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [form, setForm] = useState<Form>(emptyForm);
  const [selections, setSelections] = useState<BlogWritingPackV2Selection[]>([]);
  const [snapshot, setSnapshot] = useState<DesktopBlogV2Snapshot | null>(null);
  const [savedId, setSavedId] = useState('');
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [stale, setStale] = useState(false);
  const [message, setMessage] = useState('');
  const request = useRef(0);
  const publicationRequest = useRef(0);
  const [publications, setPublications] = useState<{ draft_id: string; items: Array<{ package_id: string; created_at: string }> } | null>(null);
  const [publicationId, setPublicationId] = useState('');
  const [publicationBusy, setPublicationBusy] = useState(false);
  const [publicationMessage, setPublicationMessage] = useState('');
  const [unavailablePublication, setUnavailablePublication] = useState<string | null>(null);
  const editing = snapshot === null;
  const frozen = snapshot !== null && snapshot.kind !== 'REVIEW';
  useEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);

  const invoke = async (intent: DesktopBlogV2Intent, success = '') => {
    const sequence = ++request.current;
    setBusy(true); setMessage('');
    try {
      const response = await window.roofroom.blogWritingPackV2(intent);
      if (request.current !== sequence) return;
      if (response.ok === false) { setMessage(response.error.code); setStale(true); return; }
      if (response.result.workspace_id !== workspace_id) { setMessage('LOCAL_RESULT_INVALID'); setStale(true); return; }
      const result = response.result;
      if (result.kind === 'CATALOG') setCatalog(result);
      else if (result.kind !== 'PUBLICATIONS' && result.kind !== 'PUBLICATION_ACTION') {
        setSnapshot(result); setStale(false);
        if (result.kind !== 'REVIEW') setDirty(false);
        if (intent.action === 'LOAD') {
          setForm(formFrom(result.requirements));
          setSelections(result.evidence.map(({ run_id, job_id, artifact_id }) => ({ run_id, job_id, artifact_id })));
        }
        if (result.kind === 'DRAFT') setSavedId(result.draft_id);
      }
      setMessage(success);
    } catch { if (request.current === sequence) { setMessage('OPERATION_FAILED'); setStale(true); } }
    finally { if (request.current === sequence) setBusy(false); }
  };
  useEffect(() => {
    void invoke({ action: 'CATALOG', workspace_id });
    return () => { request.current += 1; onDirtyChange(false); };
  }, [workspace_id]);

  const frozenDraftId = frozen ? snapshot.draft_id : null;
  const createdPublicationId = snapshot?.publication?.package_id;
  const refreshPublications = async () => {
    if (frozenDraftId === null) return;
    const sequence = ++publicationRequest.current;
    setPublicationBusy(true); setPublicationMessage('');
    try {
      const response = await window.roofroom.blogWritingPackV2({ action: 'PUBLICATIONS', workspace_id, draft_id: frozenDraftId });
      if (sequence !== publicationRequest.current) return;
      if (response.ok === false) { setPublications(null); setPublicationId(''); setPublicationMessage(publicationError(response.error.code)); return; }
      if (response.result.kind !== 'PUBLICATIONS' || response.result.workspace_id !== workspace_id || response.result.draft_id !== frozenDraftId) {
        setPublications(null); setPublicationId(''); setPublicationMessage(publicationError('PUBLICATION_INVALID')); return;
      }
      const items = response.result.publications;
      setPublications({ draft_id: frozenDraftId, items }); setUnavailablePublication(null);
      setPublicationId((current) => items.some((item) => item.package_id === (createdPublicationId ?? current)) ? (createdPublicationId ?? current) : '');
    } catch { if (sequence === publicationRequest.current) { setPublications(null); setPublicationId(''); setPublicationMessage(publicationError('PUBLICATION_UNAVAILABLE')); } }
    finally { if (sequence === publicationRequest.current) setPublicationBusy(false); }
  };
  useEffect(() => {
    setPublications(null); setPublicationId(''); setUnavailablePublication(null); setPublicationMessage('');
    if (frozenDraftId !== null) void refreshPublications();
    return () => { publicationRequest.current += 1; };
  }, [frozenDraftId, createdPublicationId, workspace_id]);
  const actOnPublication = async (action: 'OPEN_JSON' | 'REVEAL_JSON') => {
    if (frozenDraftId === null || publications?.draft_id !== frozenDraftId || !publications.items.some((item) => item.package_id === publicationId)) return;
    const sequence = ++publicationRequest.current;
    setPublicationBusy(true); setPublicationMessage('');
    try {
      const response = await window.roofroom.blogWritingPackV2({ action, workspace_id, draft_id: frozenDraftId, package_id: publicationId });
      if (sequence !== publicationRequest.current) return;
      if (response.ok === false) {
        setPublicationMessage(publicationError(response.error.code));
        if (['PUBLICATION_UNAVAILABLE', 'PUBLICATION_INVALID', 'PUBLICATION_MISMATCH', 'DRAFT_UNAVAILABLE'].includes(response.error.code)) setUnavailablePublication(publicationId);
        return;
      }
      const result = response.result;
      if (result.kind !== 'PUBLICATION_ACTION' || result.action !== action || result.workspace_id !== workspace_id || result.draft_id !== frozenDraftId || result.package_id !== publicationId) {
        setUnavailablePublication(publicationId); setPublicationMessage(publicationError('PUBLICATION_INVALID')); return;
      }
      setPublicationMessage(action === 'OPEN_JSON' ? 'JSON opened.' : 'JSON revealed in file manager.');
    } catch { if (sequence === publicationRequest.current) setPublicationMessage(publicationError(action === 'OPEN_JSON' ? 'OPEN_FAILED' : 'REVEAL_FAILED')); }
    finally { if (sequence === publicationRequest.current) setPublicationBusy(false); }
  };
  const publicationItems = publications?.draft_id === frozenDraftId ? publications.items : [];
  const canAccessPublication = !busy && !publicationBusy && unavailablePublication !== publicationId && publicationItems.some((item) => item.package_id === publicationId);

  const newDraft = () => {
    if (dirty && !window.confirm('Discard unfrozen Blog v2 edits?')) return;
    setSnapshot(null); setSelections([]); setSavedId(''); setForm(emptyForm()); setStale(false); setMessage(''); setDirty(false);
    void invoke({ action: 'CATALOG', workspace_id });
  };
  const edit = (field: keyof Form, value: string) => { setForm((current) => ({ ...current, [field]: value })); setDirty(true); setMessage(''); };
  const review = () => {
    try { void invoke({ action: 'REVIEW', workspace_id, requirements: requirementsFrom(form), selections }); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Requirements are invalid.'); }
  };
  const actOnFrozen = (action: 'EVALUATE' | 'PUBLISH') => {
    if (!snapshot?.revision) return;
    void invoke({ action, workspace_id, draft_id: snapshot.draft_id, revision: snapshot.revision }, action === 'EVALUATE' ? 'Readiness evaluated.' : '');
  };
  const canPublish = frozen && !stale && snapshot.can_publish && snapshot.kind !== 'PUBLISHED';
  const visibleEvidence = snapshot?.evidence ?? [];

  return <section className="rr-blog-v2" data-testid={snapshot === null ? 'blog-v2-editor' : frozen ? 'blog-v2-frozen' : 'blog-v2-review'}>
    <header className="rr-page-head"><div><span className="rr-kicker">LOCAL EVIDENCE PACKAGE</span><h1>Blog v2 evidence draft</h1>
      <p>Select accepted evidence explicitly. Source acceptance and Blog eligibility are separate.</p></div>
      <button type="button" className="rr-secondary-action" disabled={busy} onClick={newDraft}>New draft</button></header>
    <section className="rr-panel rr-detail-panel">
      <label>Saved Blog v2 drafts<select aria-label="Saved Blog v2 drafts" value={savedId} disabled={busy} onChange={(event) => setSavedId(event.target.value)}>
        <option value="">Choose a frozen draft</option>
        {catalog?.drafts.map((draft) => <option key={draft.draft_id} value={draft.draft_id}>{draft.draft_id} · {draft.created_at} · {draft.selected_count} selections{draft.requirements_frozen ? '' : ' · requirements unresolved'}</option>)}
        {savedId && !catalog?.drafts.some((draft) => draft.draft_id === savedId) && <option value={savedId}>{savedId}</option>}
      </select></label>
      <button type="button" className="rr-secondary-action" disabled={busy || savedId === ''} onClick={() => {
        if (dirty && !window.confirm('Discard unfrozen Blog v2 edits?')) return;
        void invoke({ action: 'LOAD', workspace_id, draft_id: savedId });
      }}>Load draft</button>
      <button type="button" className="rr-secondary-action" disabled={busy} onClick={() => void invoke({ action: 'CATALOG', workspace_id })}>Refresh evidence</button>
    </section>
    {message && <p role="status" className="rr-alert">{message}</p>}
    {busy && <p role="status">Reading local evidence…</p>}
    {stale && frozen && <p>The last displayed evaluation is no longer authoritative. Reload the draft and inspect its current evidence before publication.</p>}
    {snapshot && <section className="rr-panel rr-detail-panel"><h2>{frozen ? 'Frozen draft' : 'Selection review'}</h2>
      <p>Draft: <code>{snapshot.draft_id}</code></p><p>Workspace: <code>{snapshot.workspace_id}</code></p><p>Created: {snapshot.created_at}</p>
      {snapshot.revision && <p>Revision: <code>{snapshot.revision}</code></p>}
      <p>Coverage: <strong>{snapshot.readiness.coverage_status}</strong> · Explicit requirements only</p>
      <p>Delivery readiness: {snapshot.readiness.delivery_readiness}</p>
      {!snapshot.requirements && <p>This legacy draft has no frozen requirements. Create a new draft to select its requirements explicitly.</p>}
      {snapshot.publication && <p>JSON package: {snapshot.publication.package_id} · {snapshot.publication.publication_status} · Delivery {snapshot.publication.delivery_status}</p>}
    </section>}
    {frozen && <section className="rr-panel rr-detail-panel" data-testid="blog-v2-publications">
      <h2>Published JSON</h2>
      <p>Open or reveal an existing payload.json. Its recorded identity, bytes and evidence are verified before each action. Delivery remains INCOMPLETE.</p>
      <label>Published Blog v2 JSON<select aria-label="Published Blog v2 JSON" value={publicationId} disabled={busy || publicationBusy || publicationItems.length === 0} onChange={(event) => { setPublicationId(event.target.value); setPublicationMessage(''); }}>
        <option value="">Choose a verified publication</option>
        {publicationItems.map((item) => <option value={item.package_id} key={item.package_id}>{item.package_id} · {item.created_at}</option>)}
      </select></label>
      <button type="button" className="rr-secondary-action" disabled={!canAccessPublication} onClick={() => void actOnPublication('OPEN_JSON')}>Open JSON</button>
      <button type="button" className="rr-secondary-action" disabled={!canAccessPublication} onClick={() => void actOnPublication('REVEAL_JSON')}>Reveal JSON</button>
      <button type="button" className="rr-secondary-action" disabled={busy || publicationBusy} onClick={() => void refreshPublications()}>Refresh publications</button>
      {publicationBusy && <p role="status">Verifying published JSON…</p>}
      {!publicationBusy && publicationItems.length === 0 && <p>No verified JSON publications are available for this draft.</p>}
      {publicationMessage && <p role="status">{publicationMessage}</p>}
    </section>}
    <div className="rr-task-detail-actions rr-blog-actions">
      {editing && <button type="button" className="rr-primary-action" disabled={busy || selections.length === 0 || catalog === null} onClick={review}>Review selection</button>}
      {snapshot?.kind === 'REVIEW' && <><button type="button" className="rr-secondary-action" disabled={busy} onClick={() => { setSnapshot(null); setDirty(true); setMessage(''); }}>Edit selection</button>
        <button type="button" className="rr-primary-action" disabled={busy || stale} onClick={() => void invoke({ action: 'FREEZE', workspace_id, review_id: snapshot.draft_id })}>Freeze draft</button></>}
      {frozen && <><button type="button" className="rr-secondary-action" disabled={busy} onClick={() => actOnFrozen('EVALUATE')}>Evaluate readiness</button>
        <button type="button" className="rr-primary-action" disabled={busy || !canPublish} onClick={() => actOnFrozen('PUBLISH')}>Publish JSON package</button></>}
    </div>
    <section className="rr-panel rr-detail-panel"><h2>Package requirements</h2>
      <p>Edits stay local until you freeze the draft. Leave an unselected set or window blank to keep it unresolved. Dates are not filled from historical evidence.</p>
      <fieldset disabled={busy || !editing}>
        <div className="rr-blog-input-grid">
          <label>Required Keyword Planner keywords<textarea aria-label="Required Keyword Planner keywords" rows={4} value={form.keywords} onChange={(event) => edit('keywords', event.target.value)} /></label>
          <label>Required SERP queries<textarea aria-label="Required SERP queries" rows={4} value={form.queries} onChange={(event) => edit('queries', event.target.value)} /></label>
        </div><p>One exact term per line. No universal keyword or query list is supplied.</p>
        <div className="rr-blog-input-grid">
          {dateFields.map(([field, label]) => <label key={field}>{label}<input aria-label={label} type="date" value={form[field]} onChange={(event) => edit(field, event.target.value)} /></label>)}
          {([['country', 'Keyword Planner country', 'TR'], ['language', 'Keyword Planner language', 'tr'], ['network', 'Keyword Planner network', 'GOOGLE_SEARCH']] as const).map(([field, label, value]) =>
            <label key={field}>{label}<select aria-label={label} value={form[field]} onChange={(event) => edit(field, event.target.value)}><option value="">Unresolved</option><option value={value}>{value}</option></select></label>)}
        </div>
      </fieldset>
    </section>
    {catalog && <div data-testid="blog-v2-catalog">
      <p>Only accepted selections from completed Runs in this Workspace are eligible for selection. Every Run, Job, Attempt, Artifact and Validation stays separate. No evidence is selected automatically.</p>
      {[...BLOG_WRITING_PACK_V2_MANDATORY_DATASETS, 'INTEREST_OVER_TIME'].map((dataset_type) => {
        const assessment = snapshot?.readiness.datasets.find((item) => item.dataset_type === dataset_type);
        const coverage = assessment?.required_set_coverage;
        const candidates = catalog.candidates.filter((item) => item.dataset_type === dataset_type);
        const chosen = visibleEvidence.filter((item) => item.dataset_type === dataset_type);
        const blockers = snapshot?.readiness.blockers.filter((item) => item.dataset_type === dataset_type) ?? [];
        return <article className="rr-panel rr-detail-panel" data-testid={`blog-family-${dataset_type}`} key={dataset_type}>
          <h2>{dataset_type}</h2><p>{dataset_type === 'INTEREST_OVER_TIME' ? 'Optional' : 'Mandatory'} · {assessment?.coverage_status ?? (chosen.length > 0 ? 'Selected' : 'Not evaluated')}</p>
          {assessment && <p>Selected: {assessment.selected_count} · Accepted VALID: {assessment.usable_count}</p>}
          {coverage && <div><p>Required set coverage: {coverage.status}</p><p>Required: {coverage.required?.join(', ') ?? 'Unresolved'}</p><p>Observed: {coverage.observed.join(', ') || 'None'}</p><p>Missing: {coverage.missing.join(', ') || (coverage.status === 'UNRESOLVED' ? 'Unresolved' : 'None')}</p></div>}
          {editing ? <>
            {candidates.length === 0 && <p>No accepted evidence candidates in completed Runs.</p>}
            {candidates.map((candidate) => {
              const checked = selections.some((item) => key(item) === key(candidate));
              return <section className="rr-blog-candidate" key={key(candidate)}>
                <label><input type="checkbox" aria-label={`Select evidence ${candidate.job_id}`} checked={checked} disabled={busy || candidate.eligibility !== 'ELIGIBLE'} onChange={(event) => {
                  const selection = { run_id: candidate.run_id, job_id: candidate.job_id, artifact_id: candidate.artifact_id };
                  setSelections((current) => event.target.checked ? [...current, selection] : current.filter((item) => key(item) !== key(candidate)));
                  setDirty(true); setMessage('');
                }} />{candidate.source_id} · {candidate.eligibility === 'ELIGIBLE' ? 'Accepted for selection; Blog eligibility requires review' : 'Unavailable for selection'}</label>
                {candidate.evidence ? <details><summary>{candidate.run_id} · {candidate.job_id}</summary><EvidenceIdentity evidence={candidate.evidence} /></details>
                  : <p>{candidate.run_id} · {candidate.job_id} · {candidate.artifact_id} · {candidate.reason}</p>}
              </section>;
            })}
          </> : chosen.map((item) => <section className="rr-blog-candidate" key={key(item)}><h3>{item.source_id}</h3><EvidenceIdentity evidence={item} /></section>)}
          {snapshot?.readiness.field_checks.filter((check) => check.dataset_type === dataset_type).map((check) => <div className="rr-blog-field-table" key={check.job_id}>
            <h3>Observed fields · {check.job_id} · {check.row_count} rows</h3><table><thead><tr><th>Field</th><th>Status</th><th>Observed</th><th>Derived</th><th>Null</th><th>Absent</th></tr></thead>
              <tbody>{check.fields.map((field) => <tr key={field.field}><td>{field.field}</td><td>{field.status}</td><td>{field.observed_count}</td><td>{field.derived_count ?? '—'}</td><td>{field.null_count}</td><td>{field.absent_count}</td></tr>)}</tbody></table>
          </div>)}
          {blockers.length > 0 && <section><h3>Readiness blockers</h3><ul>{blockers.map((blocker, index) => <li key={`${blocker.requirement_id}-${index}`}><strong>{blocker.code}</strong> · <code>{blocker.requirement_id}</code>
            <p>Expected: {blocker.expected}</p><p>Actual: {blocker.actual}</p><p>{blocker.next_action}</p>
          </li>)}</ul></section>}
        </article>;
      })}
    </div>}

    <p>Freeze preserves requirements and membership even when readiness is blocked. Publication rechecks the frozen revision, evidence integrity and current backend rules. Blog v2 publication is JSON-only; workbook/export delivery is not available in this workflow.</p>
  </section>;
}
