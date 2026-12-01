import type { AttemptRecord } from './attempt';
import type { ArtifactRecord } from './artifact';
import type {
  DataSourceModule,
} from './source';
import type {
  JsonObject,
  JobRecord,
  RequestedCollectionConfiguration,
  RunConfigurationSnapshot,
  RunRecord,
  ValidationStatus,
} from './run-job';
import type {
  ValidationFinding,
} from './validation-detail';

export interface SourceCollectionContext {
  run_id: string;
  job_id: string;
  attempt_id: string;
  attempt_number: number;
  source_id: string;
  job_key: string;
  query_group_id: string | null;
  requested_configuration:
    RequestedCollectionConfiguration | null;
  configuration_snapshot?: RunConfigurationSnapshot;
  source_context: JsonObject;
}

export type SourceCollectionResult =
  | {
      result_type: 'ARTIFACT_PRODUCED';
      preferred_filename: string;
      media_type: string;
      bytes: Uint8Array;
      acquisition_metadata?: JsonObject;
    }
  | {
      result_type: 'FAILED';
      error_code: string;
      message: string | null;
    }
  | {
      result_type: 'NO_ARTIFACT';
      error_code: string;
      message: string | null;
    }
  | {
      result_type: 'MANUAL_ACTION_REQUIRED';
      message: string | null;
    };

export interface CollectingDataSourceModule
  extends DataSourceModule {
  collect(
    context: SourceCollectionContext,
  ): Promise<SourceCollectionResult>;
}

export const isCollectingDataSourceModule = (
  source: DataSourceModule,
): source is CollectingDataSourceModule =>
  typeof (
    source as DataSourceModule & {
      collect?: unknown;
    }
  ).collect === 'function';

export interface CollectionValidationContext {
  run: RunRecord;
  job: JobRecord;
  attempt: AttemptRecord;
  artifact: ArtifactRecord;
  source_context: JsonObject;
  acquisition_metadata?: JsonObject;
  absolute_path: string;
}

export interface ValidatedDatasetMetadata {
  actual_date_start:
    string | null;
  actual_date_end:
    string | null;
  country_name:
    string | null;
}

export interface CollectionValidationDecision {
  validation_status: Exclude<
    ValidationStatus,
    'NOT_RUN'
  >;
  checks_total: number;
  checks_passed: number;
  checks_warning: number;
  checks_failed: number;
  findings: ValidationFinding[];
  validated_metadata?:
    ValidatedDatasetMetadata;
}

export interface CollectionValidator {
  validate(
    context: CollectionValidationContext,
  ): Promise<CollectionValidationDecision>;
}
