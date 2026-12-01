import { readFile } from 'node:fs/promises';
import type { CollectionValidator, CollectionValidationContext, CollectionValidationDecision } from '../../../shared/collection';
import { CURRENT_ORDERS_SOURCE_ID } from '../../../shared/current-orders-csv';
import { createCurrentOrdersContext } from './current-orders-csv-request';

// Validate CSV framing only; never materialize or interpret order values.
export const assertOrdersCsvShape = (bytes: Uint8Array): void => {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  // eslint-disable-next-line no-control-regex -- CSV text must not contain binary control bytes.
  if (!text.trim() || /[\x00-\x08\x0b\x0c\x0e-\x1f]/u.test(text) || /^\s*<(?:!doctype\b|html\b|\?xml\b)/iu.test(text)) {
    throw new Error('Orders input must contain CSV text.');
  }
  let hasSeparators = false;
  let validSingleColumn = false;
  for (const delimiter of [',', ';', '\t']) {
    let quoted = false;
    let afterQuote = false;
    let cellStart = true;
    let columns = 1;
    let expectedColumns = 0;
    let hasContent = false;
    let valid = true;
    const finishRow = () => {
      if (hasContent) {
        if (expectedColumns === 0) expectedColumns = columns;
        if (columns !== expectedColumns) valid = false;
      }
      columns = 1;
      hasContent = false;
      cellStart = true;
      afterQuote = false;
    };
    for (let index = 0; index < text.length && valid; index += 1) {
      const character = text[index];
      if (quoted) {
        if (character === '"') {
          if (text[index + 1] === '"') index += 1;
          else { quoted = false; afterQuote = true; }
        }
      } else if (character === delimiter) {
        hasSeparators = true;
        columns += 1; cellStart = true; afterQuote = false; hasContent = true;
      } else if (character === '\r' || character === '\n') {
        if (character === '\r' && text[index + 1] === '\n') index += 1;
        finishRow();
      } else if (character === '"' && cellStart) {
        quoted = true; cellStart = false; hasContent = true;
      } else if (character === '"' || afterQuote) {
        valid = false;
      } else {
        cellStart = false; hasContent = true;
      }
    }
    finishRow();
    if (valid && !quoted && expectedColumns > 0) {
      if (expectedColumns > 1) return;
      validSingleColumn = true;
    }
  }
  if (validSingleColumn && !hasSeparators) return;
  throw new Error('Orders input must have consistent comma, semicolon or tab CSV framing.');
};

export class CurrentOrdersCsvValidator implements CollectionValidator {
  async validate(context: CollectionValidationContext): Promise<CollectionValidationDecision> {
    try {
      if (context.job.source_id !== CURRENT_ORDERS_SOURCE_ID || context.artifact.source_id !== CURRENT_ORDERS_SOURCE_ID) throw new Error('Orders evidence identity mismatch.');
      createCurrentOrdersContext(context.source_context);
      assertOrdersCsvShape(new Uint8Array(await readFile(context.absolute_path)));
      return { validation_status: 'VALID', checks_total: 1, checks_passed: 1, checks_warning: 0, checks_failed: 0, findings: [] };
    } catch (error) {
      return { validation_status: 'INVALID_SCHEMA', checks_total: 1, checks_passed: 0, checks_warning: 0, checks_failed: 1, findings: [{ check_id: 'ORDERS_CSV_FRAMING', severity: 'ERROR', passed: false, message: (error as Error).message, expected: 'CSV framing only; already anonymized by the user', actual: 'Invalid CSV evidence' }] };
    }
  }
}
