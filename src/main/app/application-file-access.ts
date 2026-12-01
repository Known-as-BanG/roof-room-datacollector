import { constants } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { blogV2FileReference } from '../blog-writing-packs/blog-writing-pack-v2-publication-format';
import type { DesktopBlogV2PublicationIdentity } from '../../shared/desktop-blog-writing-pack-v2';
import {
  access,
  lstat,
  readFile,
  readdir,
  realpath,
  stat,
} from 'node:fs/promises';
import path from 'node:path';
import { strFromU8, unzipSync } from 'fflate';

import type {
  ApplicationDirectories,
} from '../../shared/bootstrap-status';
import { BlogWritingPackStore } from '../blog-writing-packs/blog-writing-pack-store';
import { TaskPackageStore } from '../task-packages/task-package-store';

const WORKBOOK_PATTERN =
  /^ROOFROOM_SEARCH_DEMAND_RAW_\d{4}-\d{2}-\d{2}\.xlsx$/u;
const RUN_WORKBOOK_PATTERN =
  /^ROOFROOM_SEARCH_DEMAND_RAW_\d{4}-\d{2}-\d{2}_(rr_[a-zA-Z0-9_-]+)\.xlsx$/u;

const isInside = (
  root: string,
  candidate: string,
): boolean => {
  const relative =
    path.relative(
      root,
      candidate,
    );

  return (
    relative.length > 0 &&
    relative !== '..' &&
    !relative.startsWith(
      `..${path.sep}`,
    ) &&
    !path.isAbsolute(
      relative,
    )
  );
};

export const findLatestExportWorkbook = async (
  directories:
    ApplicationDirectories,
): Promise<string | null> => {
  const runsRoot =
    await realpath(
      directories.runs,
    );
  const runEntries =
    await readdir(
      runsRoot,
      {
        withFileTypes: true,
      },
    );

  const runNames =
    runEntries
      .filter(
        (entry) =>
          entry.isDirectory() &&
          entry.name.startsWith(
            'rr_',
          ),
      )
      .map(
        (entry) =>
          entry.name,
      )
      .sort()
      .reverse();

  for (const runName of
    runNames) {
    const exportDirectory =
      path.join(
        runsRoot,
        runName,
        'exports',
      );

    let exportEntries;

    try {
      exportEntries =
        await readdir(
          exportDirectory,
          {
            withFileTypes:
              true,
          },
        );
    } catch {
      continue;
    }

    const workbookNames =
      exportEntries
        .filter(
          (entry) =>
            entry.isFile() &&
            (WORKBOOK_PATTERN.test(entry.name)
              || RUN_WORKBOOK_PATTERN.exec(entry.name)?.[1] === runName),
        )
        .map(
          (entry) =>
            entry.name,
        )
        .sort()
        .reverse();

    for (const workbookName of
      workbookNames) {
      const workbookPath =
        await realpath(
          path.join(
            exportDirectory,
            workbookName,
          ),
        );

      if (
        !isInside(
          runsRoot,
          workbookPath,
        )
      ) {
        continue;
      }

      const workbookStat =
        await stat(
          workbookPath,
        );

      if (
        workbookStat.isFile()
      ) {
        return workbookPath;
      }
    }
  }

  return null;
};

const SAFE_PACKAGE_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/u;

const requireSafePackageId = (packageId: string, context: string): void => {
  if (!SAFE_PACKAGE_ID.test(packageId) || packageId === '.' || packageId === '..') {
    throw new Error(`${context} identity is invalid.`);
  }
};

const resolveVerifiedWorkbook = async (
  packageDirectory: string,
  workbookFilename: string,
  context: string,
): Promise<string> => {
  const candidate = path.join(packageDirectory, workbookFilename);
  const candidateStat = await lstat(candidate);
  if (!candidateStat.isFile() || candidateStat.isSymbolicLink()) {
    throw new Error(`${context} workbook is not a regular file.`);
  }
  const workbookPath = await realpath(candidate);
  if (!isInside(packageDirectory, workbookPath)) {
    throw new Error(`${context} workbook escapes its package directory.`);
  }
  const bytes = await readFile(workbookPath);
  try {
    const files = unzipSync(bytes);
    const contentTypes = files['[Content_Types].xml'];
    const workbook = files['xl/workbook.xml'];
    const worksheet = Object.entries(files).find(([filename]) => (
      /^xl\/worksheets\/sheet\d+\.xml$/u.test(filename)
    ))?.[1];
    if (
      contentTypes === undefined
      || workbook === undefined
      || worksheet === undefined
      || !strFromU8(contentTypes).includes('<Types')
      || !strFromU8(workbook).includes('<workbook')
      || !strFromU8(worksheet).includes('<worksheet')
    ) throw new Error(`${context} workbook content is invalid.`);
  } catch {
    throw new Error(`${context} workbook content is invalid.`);
  }
  return workbookPath;
};

export const resolveTaskPackageWorkbook = async (
  packages_root: string,
  package_id: string,
): Promise<string> => {
  requireSafePackageId(package_id, 'Task Package');
  const root = path.resolve(packages_root);
  const scanned = await new TaskPackageStore(root).scanManifests();
  const manifest = scanned.manifests.find((candidate) => candidate.package_id === package_id);
  if (manifest === undefined) throw new Error('Task Package is missing or invalid.');

  const canonicalRoot = await realpath(root);
  const packageDirectory = await realpath(path.join(canonicalRoot, package_id));
  if (!isInside(canonicalRoot, packageDirectory)) throw new Error('Task Package directory is invalid.');
  return resolveVerifiedWorkbook(packageDirectory, manifest.workbook_filename, 'Task Package');
};

const resolveBlogWritingPack = async (
  packagesRoot: string,
  packageId: string,
): Promise<{ directory: string; workbook_filename: string }> => {
  requireSafePackageId(packageId, 'Blog Writing Pack');
  const canonicalRoot = await realpath(path.resolve(packagesRoot));
  const candidate = path.join(canonicalRoot, packageId);
  const candidateStat = await lstat(candidate);
  if (!candidateStat.isDirectory() || candidateStat.isSymbolicLink()) {
    throw new Error('Blog Writing Pack directory is invalid.');
  }
  const directory = await realpath(candidate);
  if (!isInside(canonicalRoot, directory)) {
    throw new Error('Blog Writing Pack directory escapes its package root.');
  }
  const manifest = await new BlogWritingPackStore(canonicalRoot).readManifest(packageId);
  return { directory, workbook_filename: manifest.workbook_filename };
};

export const resolveBlogWritingPackDirectory = async (
  packages_root: string,
  package_id: string,
): Promise<string> => (
  await resolveBlogWritingPack(packages_root, package_id)
).directory;

export const resolveBlogWritingPackWorkbook = async (
  packages_root: string,
  package_id: string,
): Promise<string> => {
  const resolved = await resolveBlogWritingPack(packages_root, package_id);
  return resolveVerifiedWorkbook(
    resolved.directory,
    resolved.workbook_filename,
    'Blog Writing Pack',
  );
};


export class BlogV2PublicationAccessError extends Error {
  constructor(readonly code: 'PUBLICATION_UNAVAILABLE' | 'PUBLICATION_INVALID' | 'PUBLICATION_MISMATCH') { super(code); }
}

export const resolveBlogWritingPackV2Payload = async (
  packages_root: string,
  identity: DesktopBlogV2PublicationIdentity,
): Promise<string> => {
  try {
    requireSafePackageId(identity.package_id, 'Blog v2');
    requireSafePackageId(identity.draft_id, 'Blog v2 draft');
    const canonicalRoot = await realpath(path.resolve(packages_root));
    const candidate = path.join(canonicalRoot, identity.package_id);
    const candidateStat = await lstat(candidate);
    if (!candidateStat.isDirectory() || candidateStat.isSymbolicLink()) throw new BlogV2PublicationAccessError('PUBLICATION_INVALID');
    const directory = await realpath(candidate);
    if (!isInside(canonicalRoot, directory)) throw new BlogV2PublicationAccessError('PUBLICATION_INVALID');
    for (const filename of ['manifest.json', 'payload.json']) {
      const file = path.join(directory, filename); const fileStat = await lstat(file);
      if (!fileStat.isFile() || fileStat.isSymbolicLink()) throw new BlogV2PublicationAccessError('PUBLICATION_INVALID');
      await access(file, constants.R_OK);
    }
    const store = new BlogWritingPackStore(canonicalRoot);
    const publication = await store.readJsonV2(identity.package_id);
    const draft = await store.readDraft(identity.draft_id);
    const manifest = publication.manifest;
    if (manifest.workspace_id !== identity.workspace_id || manifest.draft_id !== identity.draft_id || draft.workspace_id !== identity.workspace_id
      || !isDeepStrictEqual(manifest.selected_evidence, draft.selected_evidence)
      || (draft.requirements !== undefined && !isDeepStrictEqual(manifest.readiness.evaluation.requirements, draft.requirements))) {
      throw new BlogV2PublicationAccessError('PUBLICATION_MISMATCH');
    }
    const output = await realpath(path.join(directory, 'payload.json'));
    if (!isInside(directory, output)) throw new BlogV2PublicationAccessError('PUBLICATION_INVALID');
    const receipt = manifest.files.find((file) => file.relative_path === 'payload.json');
    if (receipt === undefined || !isDeepStrictEqual(blogV2FileReference('payload.json', await readFile(output)), receipt)) {
      throw new BlogV2PublicationAccessError('PUBLICATION_INVALID');
    }
    return output;
  } catch (error) {
    if (error instanceof BlogV2PublicationAccessError) throw error;
    const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : null;
    throw new BlogV2PublicationAccessError(['ENOENT', 'EACCES', 'EPERM', 'ENOTDIR'].includes(code as string) ? 'PUBLICATION_UNAVAILABLE' : 'PUBLICATION_INVALID');
  }
};

export const createBlogWritingPackV2FileActions = (packages_root: string, native: {
  openPath(filename: string): Promise<string>;
  showItemInFolder(filename: string): void;
}) => ({
  open: async (identity: DesktopBlogV2PublicationIdentity): Promise<void> => {
    const output = await resolveBlogWritingPackV2Payload(packages_root, identity);
    if ((await native.openPath(output)).length > 0) throw new Error('Verified Blog v2 JSON could not be opened.');
  },
  reveal: async (identity: DesktopBlogV2PublicationIdentity): Promise<void> => {
    native.showItemInFolder(await resolveBlogWritingPackV2Payload(packages_root, identity));
  },
});
