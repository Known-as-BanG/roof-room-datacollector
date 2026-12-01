import { createHash } from 'node:crypto';
import {
  readFile,
  realpath,
  stat,
} from 'node:fs/promises';
import * as path from 'node:path';

export interface FileImportEvidence {
  requested_path: string;
  resolved_path: string;
  bytes: Uint8Array;
}

export const requireAbsoluteFileImportPath = (
  value: unknown,
): string => {
  if (
    typeof value !== 'string'
    || value.length === 0
    || value !== value.trim()
    || !path.isAbsolute(value)
  ) {
    throw new Error(
      'FILE_IMPORT file_path must be a non-empty absolute path.',
    );
  }

  return value;
};

export const readFileImportEvidence = async (
  filePathInput: unknown,
): Promise<FileImportEvidence> => {
  const requestedPath =
    requireAbsoluteFileImportPath(
      filePathInput,
    );

  const resolvedPath =
    await realpath(
      requestedPath,
    );

  const fileStat =
    await stat(
      resolvedPath,
    );

  if (!fileStat.isFile()) {
    throw new Error(
      'FILE_IMPORT input must resolve to a regular file.',
    );
  }

  return {
    requested_path:
      requestedPath,
    resolved_path:
      resolvedPath,
    bytes:
      new Uint8Array(
        await readFile(
          resolvedPath,
        ),
      ),
  };
};

export interface FileImportIdentity {
  sha256: string;
  byte_size: number;
}

// Review captures this identity; Start and execution refuse bytes that no longer match it.
export const requireFileImportIdentity = (
  value: unknown,
): FileImportIdentity | undefined => {
  if (value === undefined) return undefined;
  const identity = value as Partial<FileImportIdentity> | null;
  if (
    typeof identity !== 'object'
    || identity === null
    || typeof identity.sha256 !== 'string'
    || !/^[0-9a-f]{64}$/u.test(identity.sha256)
    || !Number.isSafeInteger(identity.byte_size)
    || (identity.byte_size as number) < 0
  ) {
    throw new Error('FILE_IMPORT file evidence is invalid.');
  }
  return { sha256: identity.sha256, byte_size: identity.byte_size as number };
};

export const fileImportIdentity = (bytes: Uint8Array): FileImportIdentity => ({
  sha256: createHash('sha256').update(bytes).digest('hex'),
  byte_size: bytes.byteLength,
});

export const isUnchangedFileImport = (
  bytes: Uint8Array,
  expected: FileImportIdentity | undefined,
): boolean => {
  if (expected === undefined) return true;
  const actual = fileImportIdentity(bytes);
  return actual.sha256 === expected.sha256 && actual.byte_size === expected.byte_size;
};
