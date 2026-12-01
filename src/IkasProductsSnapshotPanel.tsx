import { useEffect, useState } from 'react';
import { ikasSnapshotLabel, type IkasSnapshotResult, type IkasSnapshotStatus } from './shared/ikas-products-snapshot';

export function IkasProductsSnapshotPanel({ workspaceId, refreshKey, onChange }: {
  workspaceId: string; refreshKey?: string; onChange: (status: IkasSnapshotStatus) => void;
}) {
  const [result, setResult] = useState<IkasSnapshotResult | null>(null);
  const [selection, setSelection] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    let current = true;
    void window.roofroom.ikasProductsSnapshot({ action: 'STATUS', workspace_id: workspaceId })
      .then(next => { if (current) { setResult(next); onChange(next.active); } })
      .catch(() => { if (current) setError('Active Products import could not be verified.'); });
    const timer = setInterval(() => setClock(new Date()), 60000);
    return () => { current = false; clearInterval(timer); };
  }, [workspaceId, refreshKey]);

  const loadCandidates = async () => {
    setBusy(true); setError('');
    try {
      const next = await window.roofroom.ikasProductsSnapshot({ action: 'CANDIDATES', workspace_id: workspaceId });
      setResult(next); setSelection(''); onChange(next.active);
    } catch { setError('Accepted Products imports could not be verified.'); }
    finally { setBusy(false); }
  };
  const activate = async () => {
    const candidate = result?.candidates.find(item => item.artifact_id === selection);
    if (!candidate) return;
    setBusy(true); setError('');
    try {
      const next = await window.roofroom.ikasProductsSnapshot({ action: 'ACTIVATE', workspace_id: workspaceId,
        run_id: candidate.run_id, job_id: candidate.job_id, artifact_id: candidate.artifact_id });
      setResult(next); setSelection(''); onChange(next.active);
    } catch { setError('Products import was not activated. The previous selection is preserved.'); }
    finally { setBusy(false); }
  };
  return <section className="rr-structured-editor" aria-label="Active Products import">
    <h3>Active İkas Products import</h3>
    {result?.active.status === 'READY' ? <>
      <p data-testid="ikas-active-import">{ikasSnapshotLabel(result.active.snapshot, clock)}</p>
      <p>Original Run: <code>{result.active.snapshot.run_id}</code></p>
      <p>Later collections reuse this accepted snapshot. Its age does not expire it.</p>
    </> : <p>{result?.active.status === 'INVALID'
      ? 'Active import evidence is unavailable or invalid. Reuse is blocked.'
      : 'No active accepted import. Import a Products XLSX or explicitly activate accepted evidence.'}</p>}
    <button type="button" className="rr-secondary-action" disabled={busy} onClick={() => void loadCandidates()}>
      Choose accepted import
    </button>
    {!!result?.candidates.length && <>
      <label className="rr-field"><span>Accepted Products import</span>
        <select aria-label="Accepted Products import" value={selection} onChange={event => setSelection(event.target.value)} disabled={busy}>
          <option value="">Select an import explicitly</option>
          {result.candidates.map(candidate => <option key={candidate.artifact_id} value={candidate.artifact_id}>
            {candidate.filename} · {new Date(candidate.imported_at).toLocaleString()} · {candidate.run_id}
          </option>)}
        </select>
      </label>
      <button type="button" disabled={busy || !selection} onClick={() => void activate()}>Activate selected accepted import</button>
    </>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
