import { writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import writeXlsxFile from 'write-excel-file/node';
import type { DataPackage, DataPackageDataset } from '../../shared/data-package';
import { serializeCsv, toSheetData } from './keyword-planner-user-export';

type Cell = string | number | boolean | null;
type Row = Record<string, Cell>;

const REPORTING_SOURCE_ID = 'google-ads-search-reporting';
const CONFIGURATION_SOURCE_ID = 'google-ads-configuration';

const asRecord = (value: unknown): Record<string, unknown> => (
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}
);

// Missing provider values stay null; nested provider values are kept as JSON text, never coerced.
const cell = (value: unknown): Cell => {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  return JSON.stringify(value);
};

const rowCells = (row: Record<string, unknown>): Row => Object.fromEntries(
  Object.entries(row).map(([key, value]) => [key, cell(value)]),
);

// Advertiser calendar day when the rows were acquired; the day in progress at that moment is incomplete.
const advertiserDayAt = (acquiredAt: string, timeZone: string): string => {
  const at = new Date(acquiredAt);
  if (!Number.isFinite(at.getTime())) throw new Error('Google Ads export requires a valid acquisition time.');
  const parts = new Intl.DateTimeFormat('en', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', calendar: 'iso8601', numberingSystem: 'latn',
  }).formatToParts(at);
  const value = (type: string): string => parts.find(part => part.type === type)!.value;
  return `${value('year')}-${value('month')}-${value('day')}`;
};

const periodTimeZone = (requested: Record<string, unknown>): string => {
  const zone = requested.period_time_zone ?? requested.time_zone;
  if (typeof zone !== 'string' || !zone.trim()) throw new Error('Google Ads export requires the advertiser time zone of the period.');
  return zone;
};

const acquiredAtOf = (dataset: DataPackageDataset): string => {
  const acquiredAt = asRecord(dataset.provenance).acquired_at;
  if (typeof acquiredAt !== 'string') throw new Error('Google Ads export requires the acquisition time of each dataset.');
  return acquiredAt;
};

const periodRows = (runId: string, dataset: DataPackageDataset): Row[] => {
  const requested = asRecord(asRecord(dataset.provenance).requested_context);
  const timeZone = periodTimeZone(requested);
  const acquiredAt = acquiredAtOf(dataset);
  const acquisitionDay = advertiserDayAt(acquiredAt, timeZone);
  const requestedEnd = String(requested.requested_date_end);
  const periodStatus = requestedEnd >= acquisitionDay ? 'PENDING_INCOMPLETE_DAY' : 'COMPLETE_AT_ACQUISITION';
  const meta: Row = {
    run_id: runId, job_id: dataset.job_id, job_key: dataset.job_key, customer_id: cell(requested.customer_id),
    requested_start: cell(requested.requested_date_start), requested_end: requestedEnd, time_zone: timeZone,
    window_id: cell(requested.window_id), date_basis: cell(requested.date_basis),
    acquired_at: acquiredAt, period_status_at_acquisition: periodStatus,
    acquisition_timestamp_origin: cell(asRecord(dataset.provenance).acquisition_timestamp_origin),
    artifact_created_at: cell(asRecord(dataset.provenance).artifact_created_at),
  };
  return dataset.rows.map(row => ({
    ...meta,
    ...rowCells(row),
    day_status_at_acquisition: String(row.performance_date) < acquisitionDay ? 'COMPLETE_AT_ACQUISITION' : 'INCOMPLETE_AT_ACQUISITION',
  }));
};

const configurationRows = (runId: string, dataset: DataPackageDataset): Row[] => {
  const requested = asRecord(asRecord(dataset.provenance).requested_context);
  const acquiredAt = acquiredAtOf(dataset);
  const meta: Row = {
    run_id: runId, job_id: dataset.job_id, job_key: dataset.job_key, customer_id: cell(requested.customer_id),
    snapshot_kind: 'CURRENT_CONFIGURATION_SNAPSHOT', snapshot_acquired_at: acquiredAt,
    acquisition_timestamp_origin: cell(asRecord(dataset.provenance).acquisition_timestamp_origin),
    artifact_created_at: cell(asRecord(dataset.provenance).artifact_created_at),
  };
  return dataset.rows.map(row => ({ ...meta, ...rowCells(row) }));
};

export const buildGoogleAdsEvidenceTables = (dataPackage: DataPackage): {
  search_terms_period: Row[]; action_performance: Row[]; conversion_actions: Row[];
} => {
  const runId = dataPackage.manifest.run_id;
  const tables = { search_terms_period: [] as Row[], action_performance: [] as Row[], conversion_actions: [] as Row[] };
  for (const dataset of dataPackage.datasets) {
    const requested = asRecord(asRecord(dataset.provenance).requested_context);
    if (dataset.source_id === REPORTING_SOURCE_ID && dataset.dataset_type === 'SEARCH_TERMS'
      && typeof requested.period_time_zone === 'string') {
      tables.search_terms_period.push(...periodRows(runId, dataset));
    } else if (dataset.source_id === REPORTING_SOURCE_ID && dataset.dataset_type.startsWith('ACTION_CONVERSIONS_')) {
      tables.action_performance.push(...periodRows(runId, dataset));
    } else if (dataset.source_id === CONFIGURATION_SOURCE_ID && dataset.dataset_type === 'CONVERSION_ACTIONS') {
      tables.conversion_actions.push(...configurationRows(runId, dataset));
    }
  }
  return tables;
};

// Every row of a table carries the same columns, so a value absent for one row stays blank rather than shifting columns.
const alignColumns = (rows: Row[]): Row[] => {
  const columns = [...new Set(rows.flatMap(row => Object.keys(row)))];
  return rows.map(row => Object.fromEntries(columns.map(column => [column, row[column] ?? null])));
};

export const writeGoogleAdsEvidenceExport = async (directory: string, dataPackage: DataPackage): Promise<void> => {
  const tables = buildGoogleAdsEvidenceTables(dataPackage);
  const definitions = [
    { sheet: 'SEARCH_TERMS_PERIOD', filename: 'google-ads-search-terms-period.csv', rows: tables.search_terms_period },
    { sheet: 'ACTION_PERFORMANCE', filename: 'google-ads-action-performance.csv', rows: tables.action_performance },
    { sheet: 'CONVERSION_ACTIONS', filename: 'google-ads-conversion-actions.csv', rows: tables.conversion_actions },
  ].filter(definition => definition.rows.length > 0).map(definition => ({ ...definition, rows: alignColumns(definition.rows) }));
  if (definitions.length === 0) return;

  for (const definition of definitions) {
    await writeFile(path.join(directory, definition.filename), serializeCsv(definition.rows), 'utf8');
  }
  await writeXlsxFile(definitions.map(definition => ({
    data: toSheetData(definition.rows),
    sheet: definition.sheet,
  }))).toFile(path.join(directory, `google-ads-evidence_${dataPackage.manifest.run_id}.xlsx`));
};
