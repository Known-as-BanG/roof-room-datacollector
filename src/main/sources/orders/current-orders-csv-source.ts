import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import * as path from 'node:path';
import type { CollectingDataSourceModule, SourceCollectionContext, SourceCollectionResult } from '../../../shared/collection';
import { CURRENT_ORDERS_DATASET_TYPE, CURRENT_ORDERS_SOURCE_ID } from '../../../shared/current-orders-csv';
import type { SourceCapabilities, SourceReadinessResult } from '../../../shared/source';
import type { StorageManager } from '../../storage/storage-manager';
import { readFileImportEvidence } from '../file-import/file-import-evidence';
import { createCurrentOrdersContext, ordersImportProvenance, requireAcceptedOrdersImport, type OrdersEvidenceRepository } from './current-orders-csv-request';

export class CurrentOrdersCsvSource implements CollectingDataSourceModule {
  readonly id = CURRENT_ORDERS_SOURCE_ID;
  readonly name = 'Güncel Siparişler CSV';
  readonly sourceMode = 'FILE_IMPORT';
  readonly datasetTypes = [CURRENT_ORDERS_DATASET_TYPE];
  constructor(
    private readonly repository: OrdersEvidenceRepository,
    private readonly storage: Pick<StorageManager, 'resolveRunRelativePath'>,
  ) {}
  getCapabilities(): SourceCapabilities {
    return { requires_browser: false, requires_oauth: false, may_require_manual_login: false, supports_custom_date_range: false, supports_direct_export: false, supports_api: false, supports_resume: true, max_concurrency: 1 };
  }
  async checkReadiness(): Promise<SourceReadinessResult> {
    return { source_id: this.id, readiness_status: 'READY' as const, checked_at: new Date().toISOString(), message: null };
  }
  async collect(context: SourceCollectionContext): Promise<SourceCollectionResult> {
    let requested;
    try {
      if (context.source_id !== this.id) throw new Error('Orders source identity mismatch.');
      requested = createCurrentOrdersContext(context.source_context);
    } catch (error) {
      return { result_type: 'FAILED', error_code: 'SOURCE_CONFIGURATION_INVALID', message: (error as Error).message };
    }
    try {
      const importedAt = new Date().toISOString();
      if (typeof requested.file_path === 'string') {
        const evidence = await readFileImportEvidence(requested.file_path);
        const filename = path.basename(evidence.requested_path);
        if (requested.file_evidence !== undefined) {
          const expected = requested.file_evidence as { sha256: string; byte_size: number };
          if (evidence.bytes.byteLength !== expected.byte_size || createHash('sha256').update(evidence.bytes).digest('hex') !== expected.sha256) {
            return { result_type: 'FAILED', error_code: 'FILE_CHANGED_AFTER_REVIEW', message: 'The orders file changed after Review; Review again before Start.' };
          }
        }
        return {
          result_type: 'ARTIFACT_PRODUCED', preferred_filename: filename, media_type: 'text/csv', bytes: evidence.bytes,
          acquisition_metadata: { acquisition_mode: 'FILE_IMPORT', original_filename: filename, imported_at: importedAt },
        };
      }
      const run = this.repository.getRun(context.run_id);
      if (!run) throw new Error('Orders Run Workspace is unavailable.');
      const artifact = requireAcceptedOrdersImport(this.repository, run.workspace_id, requested.accepted_import_artifact_id as string);
      const filename = this.storage.resolveRunRelativePath(artifact.run_id, artifact.relative_path);
      if (!(await lstat(filename)).isFile()) throw new Error('Accepted orders evidence must be a regular file.');
      const bytes = new Uint8Array(await readFile(filename));
      if (bytes.byteLength !== artifact.byte_size || createHash('sha256').update(bytes).digest('hex') !== artifact.sha256) {
        throw new Error('Accepted orders evidence failed size/checksum verification.');
      }
      return {
        result_type: 'ARTIFACT_PRODUCED', preferred_filename: artifact.filename, media_type: 'text/csv', bytes,
        acquisition_metadata: { acquisition_mode: 'FILE_IMPORT', original_filename: artifact.filename, imported_at: importedAt, original_import: ordersImportProvenance(artifact) },
      };
    } catch (error) {
      return { result_type: 'FAILED', error_code: 'FILE_READ_FAILED', message: (error as Error).message };
    }
  }
}
