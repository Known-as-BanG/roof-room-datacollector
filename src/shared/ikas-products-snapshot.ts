export interface IkasProductsSnapshot {
  workspace_id: string;
  source_id: 'ikas-products';
  run_id: string;
  job_id: string;
  attempt_id: string;
  artifact_id: string;
  validation_id: string;
  sha256: string;
  byte_size: number;
  filename: string;
  imported_at: string;
}

export type IkasSnapshotStatus =
  | { status: 'READY'; snapshot: IkasProductsSnapshot }
  | { status: 'NOT_ACTIVATED' | 'INVALID'; snapshot: null };

export type IkasSnapshotIntent = { workspace_id: string } & (
  | { action: 'STATUS' | 'CANDIDATES' }
  | { action: 'ACTIVATE'; run_id: string; job_id: string; artifact_id: string }
);

export interface IkasSnapshotResult {
  active: IkasSnapshotStatus;
  candidates: IkasProductsSnapshot[];
}

export const ikasImportAgeDays = (importedAt: string, now = new Date()): number => {
  const imported = new Date(importedAt);
  if (!Number.isFinite(imported.getTime()) || !Number.isFinite(now.getTime())) throw new Error('Invalid import clock.');
  const day = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  return Math.round((day(now) - day(imported)) / 86_400_000);
};

export const ikasSnapshotLabel = (snapshot: IkasProductsSnapshot, now = new Date()): string =>
  `${snapshot.filename} — READY (! ${ikasImportAgeDays(snapshot.imported_at, now)} gün önce yüklendi) · Imported: ${new Date(snapshot.imported_at).toLocaleString()}`;
