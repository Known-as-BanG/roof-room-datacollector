import type { IkasSnapshotIntent, IkasSnapshotResult } from '../../shared/ikas-products-snapshot';
import type { IkasProductsSnapshotStore } from '../sources/ikas/ikas-products-snapshot-store';

export const createDesktopIkasSnapshotHandler = <Event>(dependencies: {
  assertTrustedSender(event: Event): void;
  store: IkasProductsSnapshotStore;
}) => async (event: Event, input: unknown): Promise<IkasSnapshotResult> => {
  dependencies.assertTrustedSender(event);
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new Error('Invalid Products snapshot request.');
  const value = input as Record<string, unknown>;
  const keys = value.action === 'ACTIVATE' ? ['action', 'workspace_id', 'run_id', 'job_id', 'artifact_id'] : ['action', 'workspace_id'];
  if (!['STATUS', 'CANDIDATES', 'ACTIVATE'].includes(String(value.action)) || Object.keys(value).length !== keys.length
    || !keys.every(key => key === 'action' || typeof value[key] === 'string' && /^[a-zA-Z0-9_-]{1,240}$/u.test(value[key] as string))) {
    throw new Error('Invalid Products snapshot request.');
  }
  const intent = input as IkasSnapshotIntent;
  try {
    if (intent.action === 'ACTIVATE') await dependencies.store.activate(intent.workspace_id,
      { run_id: intent.run_id, job_id: intent.job_id, artifact_id: intent.artifact_id });
    return { active: await dependencies.store.status(intent.workspace_id),
      candidates: intent.action === 'CANDIDATES' ? await dependencies.store.candidates(intent.workspace_id) : [] };
  } catch { throw new Error('Products snapshot unavailable; verify accepted evidence and try again.'); }
};
