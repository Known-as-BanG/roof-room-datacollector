import './main/app/packaged-qa-startup';
import { readAcceptedActionEvidence } from './main/app/desktop-action-conversions-review';
import { readAcceptedGscFinality } from './main/sources/google-search-console/gsc-finality-evidence';
import { executeGscDiscoveryPrerequisite } from './main/app/desktop-gsc-discovery-execution';

import { DesktopBlogWritingPackV2Controller } from './main/app/desktop-blog-writing-pack-v2-controller';
import { createDesktopBlogWritingPackV2Handler } from './main/app/desktop-blog-writing-pack-v2-ipc';


import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  shell,
} from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import started from 'electron-squirrel-startup';
import { parseKeywordListCsv } from './shared/keyword-list-csv';

import { ensureApplicationDirectories } from './main/app/application-directories';
import {
  createGoogleTrendsDesktopController,
} from './main/app/google-trends-desktop-controller-factory';
import type {
  GoogleTrendsDesktopController,
} from './main/app/google-trends-desktop-controller';
import {
  findLatestExportWorkbook,
  createBlogWritingPackV2FileActions,
  resolveBlogWritingPackDirectory,
  resolveBlogWritingPackWorkbook,
} from './main/app/application-file-access';
import {
  createAdsOptimizationPackDesktopComposition,
} from './main/app/ads-optimization-pack-desktop-composition';
import { createDesktopTaskPackageHandlers } from './main/app/desktop-task-package-ipc';
import { DesktopBlogWritingPackController } from './main/app/desktop-blog-writing-pack-controller';
import { createDesktopBlogWritingPackHandlers } from './main/app/desktop-blog-writing-pack-ipc';
import { BlogWritingPackStore } from './main/blog-writing-packs/blog-writing-pack-store';
import { publishBlogWritingPack } from './main/blog-writing-packs/blog-writing-pack-publisher';
import {
  ensureExternalQueryConfig,
  loadQueryConfig,
} from './main/config/query-config-loader';
import { SourceRegistry } from './main/core/source-registry';
import {
  createGoogleTrendsRuntime,
  type GoogleTrendsRuntime,
} from './main/sources/google-trends/google-trends-runtime';
import {
  initializeDatabase,
  MIGRATION_COMPATIBILITY_WORKSPACE_ID,
  getDatabasePath,
} from './main/storage/database';
import { StateRepository } from './main/storage/state-repository';
import { StorageManager } from './main/storage/storage-manager';
import { ProductionDataPackageLoader } from './main/export/production-data-package-loader';
import { readGrowthSearchTermsMetadata } from './main/sources/google-ads/growth-search-terms-planning';
import { readGoogleAnalytics4PropertyTimeZone } from './main/sources/google-analytics-4/google-analytics-4-timezone-evidence';
import { GoogleApiRuntimeFactory } from './main/sources/google-api/google-api-runtime';
import { ElectronSafeStorageCredentialStore } from './main/core/electron-safe-storage-credential-store';
import { ReadinessRegistry } from './main/core/readiness-registry';
import {
  FreshnessRegistry,
  resolveConfiguredIntervalPolicy,
} from './main/core/freshness-registry';
import { DesktopExecutionService } from './main/app/desktop-execution-service';
import { createProductionCollectionRuntime } from './main/app/production-collection-runtime';
import { IkasProductsSnapshotStore } from './main/sources/ikas/ikas-products-snapshot-store';
import { createDesktopIkasSnapshotHandler } from './main/app/desktop-ikas-snapshot-ipc';
import { StructuredLogger } from './main/logging/structured-logger';
import { DesktopMultiSourceController } from './main/app/desktop-multisource-controller';
import { createDesktopRunExportHandler } from './main/app/desktop-run-export-ipc';
import { createDesktopWorkspaceConnectionsHandler } from './main/app/desktop-connection-ipc';
import { createDesktopConnectionWriteHandlers } from './main/app/desktop-connection-write-ipc';
import { createGoogleProviderConfigurationHandlers } from './main/app/google-provider-configuration-ipc';
import {
  WorkspaceConnectionManagementService,
  type WorkspaceConnectionDiagnosticEvent,
} from './main/app/workspace-connection-management-service';
import {
  createElectronGoogleOAuthCredentialAcquirer,
  createElectronGoogleProviderConfigurationService,
} from './main/app/google-api-electron-composition';
import {
  evaluateGoogleAnalytics4Readiness,
} from './main/sources/google-analytics-4/google-analytics-4-readiness';
import {
  googleSearchConsoleReadiness,
  resolveGoogleApiReadinessSourceId,
} from './main/sources/google-api/google-api-readiness';
import type { GoogleProviderConfigurationService } from './main/sources/google-api/google-provider-configuration';
import {
  createElectronSerpApiCredentialAcquirer,
} from './main/app/serpapi-electron-composition';
import { SUPPORTED_DESKTOP_SOURCE_IDS } from './shared/desktop-multisource';
import {
  IPC_CHANNELS,
  type ApplicationInfo,
  type DesktopInputFileSelectionResult,
} from './shared/application-info';
import type {
  BootstrapStatus,
  QueryConfigLoadStatus,
} from './shared/bootstrap-status';
import {
  normalizeGoogleTrendsCollectionStartRequest,
} from './shared/google-trends-period';
import {
  isDesktopReviewedRunDraft,
  isDesktopRunDraft,
  type DesktopReviewedRunDraft,
  type DesktopRunDraft,
} from './shared/desktop-multisource';
import type { RunDraftOrigin } from './shared/collection-configuration';
import {
  DESKTOP_GOOGLE_CONNECTION_SOURCE_IDS,
  type DesktopGoogleConnectionSourceId,
} from './shared/workspace-connection-management';

if (started) {
  app.quit();
}

let googleTrendsRuntime:
  GoogleTrendsRuntime | null =
  null;

let googleTrendsController:
  GoogleTrendsDesktopController | null =
  null;

let googleTrendsShutdownPromise:
  Promise<void> | null =
    null;

let desktopMultiSourceController: DesktopMultiSourceController | null = null;
let ikasSnapshotHandler: ReturnType<typeof createDesktopIkasSnapshotHandler<IpcMainInvokeEvent>> | null = null;
let desktopRepository: StateRepository | null = null;
let desktopExecutionService: DesktopExecutionService | null = null;
let desktopTaskPackageComposition:
  ReturnType<typeof createAdsOptimizationPackDesktopComposition> | null = null;
let desktopBlogWritingPackV2Handler: ReturnType<typeof createDesktopBlogWritingPackV2Handler<IpcMainInvokeEvent>> | null = null;
let desktopBlogWritingPackHandlers:
  ReturnType<typeof createDesktopBlogWritingPackHandlers<IpcMainInvokeEvent>> | null = null;
let workspaceConnectionManagementService:
  WorkspaceConnectionManagementService | null = null;
let googleProviderConfigurationService:
  GoogleProviderConfigurationService | null = null;

const recordWorkspaceConnectionDiagnostic = (
  event: WorkspaceConnectionDiagnosticEvent,
): void => {
  console.warn('Workspace connection diagnostic.', event);
};

const isTrustedIpcSender = (event: IpcMainInvokeEvent): boolean => {
  const frame = event.senderFrame;

  if (!frame) {
    return false;
  }

  try {
    const senderUrl = new URL(frame.url);
    const mainDocumentUrl = new URL(event.sender.getURL());

    if (senderUrl.href !== mainDocumentUrl.href) {
      return false;
    }

    if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
      const developmentOrigin = new URL(
        MAIN_WINDOW_VITE_DEV_SERVER_URL,
      ).origin;

      return senderUrl.origin === developmentOrigin;
    }

    return senderUrl.protocol === 'file:';
  } catch {
    return false;
  }
};

const assertTrustedIpcSender = (
  event: IpcMainInvokeEvent,
): void => {
  if (!isTrustedIpcSender(event)) {
    throw new Error(
      'Rejected IPC request from an untrusted sender.',
    );
  }
};

const registerIpcHandlers = (
  bootstrapStatus: BootstrapStatus,
  controller:
    GoogleTrendsDesktopController | null,
  desktopController: DesktopMultiSourceController | null = desktopMultiSourceController,
  connectionManagementService:
    WorkspaceConnectionManagementService | null = workspaceConnectionManagementService,
  providerConfigurationService:
    GoogleProviderConfigurationService | null = googleProviderConfigurationService,
  taskPackageComposition:
    ReturnType<typeof createAdsOptimizationPackDesktopComposition> | null = desktopTaskPackageComposition,
): void => {
  const requireController =
    (): GoogleTrendsDesktopController => {
      if (controller === null) {
        throw new Error(
          'Google Trends collection is unavailable because application bootstrap is not ready.',
        );
      }

      return controller;
    };

  ipcMain.handle(
    IPC_CHANNELS.GET_APPLICATION_INFO,
    (event): ApplicationInfo => {
      assertTrustedIpcSender(event);

      return {
        name: app.getName(),
        version: app.getVersion(),
        platform: process.platform,
        architecture: process.arch,
        electronVersion: process.versions.electron,
      };
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.GET_BOOTSTRAP_STATUS,
    (event): BootstrapStatus => {
      assertTrustedIpcSender(event);
      return bootstrapStatus;
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.GET_COLLECTION_STATE,
    (event) => {
      assertTrustedIpcSender(
        event,
      );

      return requireController()
        .getState();
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.START_COLLECTION,
    (
      event,
      request:
        unknown,
    ) => {
      assertTrustedIpcSender(
        event,
      );

      const normalizedRequest =
        normalizeGoogleTrendsCollectionStartRequest(
          request,
        );

      return requireController()
        .start(
          normalizedRequest
            .query_group_ids,
          normalizedRequest
            .period,
        );
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.RESUME_COLLECTION,
    (event) => {
      assertTrustedIpcSender(
        event,
      );

      return requireController()
        .resume();
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.RETRY_FAILED_COLLECTION,
    (event) => {
      assertTrustedIpcSender(
        event,
      );

      return requireController()
        .retryFailed();
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.CANCEL_COLLECTION,
    async (event) => {
      assertTrustedIpcSender(
        event,
      );

      return requireController()
        .cancel();
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.OPEN_DATA_FOLDER,
    async (event): Promise<void> => {
      assertTrustedIpcSender(
        event,
      );

      const errorMessage =
        await shell.openPath(
          bootstrapStatus
            .directories.runs,
        );

      if (errorMessage.length > 0) {
        throw new Error(
          `Teknik çalışma arşivi açılamadı: ${errorMessage}`,
        );
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.OPEN_LATEST_EXPORT,
    async (event): Promise<void> => {
      assertTrustedIpcSender(
        event,
      );

      const workbookPath =
        await findLatestExportWorkbook(
          bootstrapStatus
            .directories,
        );

      if (workbookPath === null) {
        throw new Error(
          'Henüz açılabilecek tamamlanmış bir veri paketi yok.',
        );
      }

      shell.showItemInFolder(
        workbookPath,
      );
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.OPEN_CONFIG_FOLDER,
    async (event): Promise<void> => {
      assertTrustedIpcSender(
        event,
      );

      const errorMessage =
        await shell.openPath(
          bootstrapStatus
            .query_config
            .config_path,
        );

      if (errorMessage.length > 0) {
        throw new Error(
          `Keyword yapılandırma dosyası açılamadı: ${errorMessage}`,
        );
      }
    },
  );

  const requireDesktopController = (): DesktopMultiSourceController => {
    if (desktopController === null) throw new Error('Generalized desktop collection is unavailable because application bootstrap is not ready.');
    return desktopController;
  };

  const requireConnectionManagementService =
    (): WorkspaceConnectionManagementService => {
      if (connectionManagementService === null) {
        throw new Error(
          'Workspace connection management is unavailable because application bootstrap is not ready.',
        );
      }
      return connectionManagementService;
    };

  const requireGoogleProviderConfigurationService =
    (): GoogleProviderConfigurationService => {
      if (providerConfigurationService === null) {
        throw new Error(
          'Google provider configuration is unavailable because application bootstrap is not ready.',
        );
      }
      return providerConfigurationService;
    };

  const requireTaskPackageComposition = () => {
    if (taskPackageComposition === null) {
      throw new Error(
        'Desktop Task Package workflow is unavailable because application bootstrap is not ready.',
      );
    }
    return taskPackageComposition;
  };

  ipcMain.handle(
    IPC_CHANNELS.DESKTOP_SELECT_INPUT_FILE,
    async (
      event,
      input: unknown,
    ): Promise<DesktopInputFileSelectionResult> => {
      assertTrustedIpcSender(
        event,
      );

      if (
        typeof input !== 'object'
        || input === null
        || Array.isArray(input)
      ) {
        throw new Error(
          'Desktop input-file request must be an object.',
        );
      }

      const value = input as {
        input_kind?: unknown;
      };

      if (
        value.input_kind !==
        'IKAS_PRODUCTS_XLSX'
        && value.input_kind !== 'CURRENT_ORDERS_CSV'
        && value.input_kind !==
          'KEYWORD_PLANNER_CSV'
        && value.input_kind !==
          'KEYWORD_LIST_CSV'
      ) {
        throw new Error(
          'Desktop input-file kind is unsupported.',
        );
      }

      const result =
        await dialog.showOpenDialog({
          title:
            value.input_kind
              === 'IKAS_PRODUCTS_XLSX'
              ? 'Select İkas Products XLSX'
              : value.input_kind === 'KEYWORD_LIST_CSV'
                ? 'Upload Keywords CSV'
                : value.input_kind === 'CURRENT_ORDERS_CSV' ? 'Select already-anonymized orders CSV' : 'Select Keyword Planner Keyword Stats CSV',
          properties: [
            'openFile',
          ],
          filters: [
            {
              name:
                value.input_kind
                  === 'IKAS_PRODUCTS_XLSX'
                  ? 'Excel Workbook'
                  : value.input_kind === 'KEYWORD_LIST_CSV'
                    ? 'Keyword List CSV'
                    : value.input_kind === 'CURRENT_ORDERS_CSV' ? 'Orders CSV' : 'Keyword Stats CSV',
              extensions: [
                value.input_kind
                  === 'IKAS_PRODUCTS_XLSX'
                  ? 'xlsx'
                  : 'csv',
              ],
            },
          ],
        });

      if (
        result.canceled
        || result.filePaths.length
          === 0
      ) {
        return {
          canceled:
            true,
          file_path:
            null,
          file_name:
            null,
          file_size_bytes:
            null,
          file_type:
            null,
        };
      }

      const filePath =
        result.filePaths[0];
      const fileStat =
        await lstat(filePath);

      if (!fileStat.isFile()) {
        throw new Error(
          'Selected desktop input path is not a file.',
        );
      }

      let keywords: string[] | undefined;
      if (value.input_kind === 'KEYWORD_LIST_CSV') {
        if (fileStat.size > 1_000_000) throw new Error('Keyword list CSV must be 1 MB or smaller.');
        keywords = parseKeywordListCsv(await readFile(filePath));
      }

      return {
        canceled:
          false,
        file_path:
          filePath,
        file_name:
          path.basename(
            filePath,
          ),
        file_size_bytes:
          fileStat.size,
        file_type:
          value.input_kind === 'IKAS_PRODUCTS_XLSX'
            ? 'XLSX'
            : 'CSV',
        ...(keywords === undefined ? {} : { keywords }),
      };
    },
  );

  ipcMain.handle(IPC_CHANNELS.DESKTOP_WORKSPACES, (event) => {
    assertTrustedIpcSender(event);
    return requireDesktopController().getWorkspaceView();
  });

  ipcMain.handle(
    IPC_CHANNELS.DESKTOP_CONNECTIONS,
    createDesktopWorkspaceConnectionsHandler({
      assertTrustedSender: assertTrustedIpcSender,
      getWorkspaceConnections: (workspaceId) =>
        requireDesktopController().getWorkspaceConnections(workspaceId),
    }),
  );

  const connectionWriteHandlers = createDesktopConnectionWriteHandlers({
    assertTrustedSender: assertTrustedIpcSender,
    service: {
      manage: (intent) =>
        requireConnectionManagementService().manage(intent),
      disconnect: (intent) =>
        requireConnectionManagementService().disconnect(intent),
      connectGoogle: (intent) =>
        requireConnectionManagementService().connectGoogle(intent),
      reconnectGoogle: (intent) =>
        requireConnectionManagementService().reconnectGoogle(intent),
      provisionSerpApi: (intent) =>
        requireConnectionManagementService().provisionSerpApi(intent),
    },
  });
  ipcMain.handle(
    IPC_CHANNELS.DESKTOP_CONNECTION_MANAGE,
    connectionWriteHandlers.manage,
  );
  ipcMain.handle(
    IPC_CHANNELS.DESKTOP_CONNECTION_DISCONNECT,
    connectionWriteHandlers.disconnect,
  );
  ipcMain.handle(
    IPC_CHANNELS.DESKTOP_CONNECTION_CONNECT_GOOGLE,
    connectionWriteHandlers.connectGoogle,
  );
  ipcMain.handle(
    IPC_CHANNELS.DESKTOP_CONNECTION_RECONNECT_GOOGLE,
    connectionWriteHandlers.reconnectGoogle,
  );
  ipcMain.handle(
    IPC_CHANNELS.DESKTOP_CONNECTION_PROVISION_SERPAPI,
    connectionWriteHandlers.provisionSerpApi,
  );

  const googleProviderHandlers = createGoogleProviderConfigurationHandlers({
    assertTrustedSender: assertTrustedIpcSender,
    service: {
      getStatus: () => requireGoogleProviderConfigurationService().getStatus(),
      configure: (intent) => (
        requireGoogleProviderConfigurationService().configure(intent)
      ),
    },
  });
  ipcMain.handle(
    IPC_CHANNELS.GOOGLE_PROVIDER_CONFIGURATION,
    googleProviderHandlers.getStatus,
  );
  ipcMain.handle(
    IPC_CHANNELS.GOOGLE_PROVIDER_CONFIGURE,
    googleProviderHandlers.configure,
  );

  const taskPackageHandlers = createDesktopTaskPackageHandlers({
    assertTrustedSender: assertTrustedIpcSender,
    controller: {
      review: (intent) => requireTaskPackageComposition().controller.review(intent),
      start: (intent) => requireTaskPackageComposition().controller.start(intent),
    },
    open_package: async (packageId) => {
      await requireTaskPackageComposition().open_package(packageId);
    },
  });
  ipcMain.handle(
    IPC_CHANNELS.DESKTOP_TASK_PACKAGE_REVIEW,
    taskPackageHandlers.review,
  );
  ipcMain.handle(
    IPC_CHANNELS.DESKTOP_TASK_PACKAGE_START,
    taskPackageHandlers.start,
  );
  ipcMain.handle(
    IPC_CHANNELS.DESKTOP_TASK_PACKAGE_OPEN,
    taskPackageHandlers.open,
  );

  ipcMain.handle(IPC_CHANNELS.DESKTOP_BLOG_WRITING_PACK_V2, (event, intent) => {
    assertTrustedIpcSender(event);
    if (desktopBlogWritingPackV2Handler === null) throw new Error('Blog v2 is unavailable.');
    return desktopBlogWritingPackV2Handler(event, intent);
  });

  const requireBlogWritingPackHandlers = (event: IpcMainInvokeEvent) => {
    assertTrustedIpcSender(event);
    if (desktopBlogWritingPackHandlers === null) {
      throw new Error('Blog Writing Pack is unavailable.');
    }
    return desktopBlogWritingPackHandlers;
  };
  ipcMain.handle(
    IPC_CHANNELS.DESKTOP_BLOG_WRITING_PACK_BUILD,
    (event, value) => requireBlogWritingPackHandlers(event).build(event, value),
  );
  ipcMain.handle(
    IPC_CHANNELS.DESKTOP_BLOG_WRITING_PACK_OPEN,
    (event, value) => requireBlogWritingPackHandlers(event).open(event, value),
  );
  ipcMain.handle(
    IPC_CHANNELS.DESKTOP_BLOG_WRITING_PACK_REVEAL,
    (event, value) => requireBlogWritingPackHandlers(event).reveal(event, value),
  );

  ipcMain.handle(IPC_CHANNELS.DESKTOP_PRESETS, (event, workspaceId: unknown) => {
    assertTrustedIpcSender(event);
    if (typeof workspaceId !== 'string' || workspaceId.trim().length === 0) throw new Error('workspace_id must be a non-empty string.');
    return requireDesktopController().listPresets(workspaceId);
  });
  ipcMain.handle(IPC_CHANNELS.DESKTOP_CREATE_BLOG_SIX_PLUS_ONE_PRESET, (event, workspaceId: unknown) => {
    assertTrustedIpcSender(event);
    if (typeof workspaceId !== 'string' || workspaceId.trim().length === 0) throw new Error('workspace_id must be a non-empty string.');
    return requireDesktopController().createBlogSixPlusOnePreset(workspaceId);
  });
  ipcMain.handle(
    IPC_CHANNELS.DESKTOP_CREATE_PRESET,
    (event, input: unknown) => {
      assertTrustedIpcSender(event);

      if (
        typeof input !== 'object'
        || input === null
      ) {
        throw new Error(
          'Desktop preset input must be an object.',
        );
      }

      const value = input as {
        workspace_id?: unknown;
        preset_name?: unknown;
        reusable_configuration?: unknown;
      };

      if (
        typeof value.workspace_id !== 'string'
        || typeof value.preset_name !== 'string'
        || typeof value.reusable_configuration !== 'object'
        || value.reusable_configuration === null
        || Array.isArray(value.reusable_configuration)
      ) {
        throw new Error(
          'Desktop preset input is invalid.',
        );
      }

      return requireDesktopController().createPreset({
        workspace_id: value.workspace_id,
        preset_name: value.preset_name,
        reusable_configuration:
          value.reusable_configuration as import('./shared/collection-configuration').ReusableCollectionConfiguration,
      });
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.DESKTOP_UPDATE_PRESET,
    (event, input: unknown) => {
      assertTrustedIpcSender(event);

      if (typeof input !== 'object' || input === null || Array.isArray(input)) {
        throw new Error('Desktop preset update input must be an object.');
      }

      const value = input as {
        workspace_id?: unknown;
        preset_id?: unknown;
        preset_name?: unknown;
        reusable_configuration?: unknown;
        ikas_products_file?: unknown;
      };

      if (
        typeof value.workspace_id !== 'string'
        || typeof value.preset_id !== 'string'
        || typeof value.preset_name !== 'string'
        || !value.workspace_id.trim()
        || !value.preset_id.trim()
        || !value.preset_name.trim()
        || typeof value.reusable_configuration !== 'object'
        || value.reusable_configuration === null
        || Array.isArray(value.reusable_configuration)
      ) {
        throw new Error('Desktop preset update input is invalid.');
      }
      if (value.ikas_products_file !== undefined && value.ikas_products_file !== null
        && (typeof value.ikas_products_file !== 'string' || !value.ikas_products_file.trim())) throw new Error('Invalid Products file selection.');

      return requireDesktopController().updatePreset({
        workspace_id: value.workspace_id,
        preset_id: value.preset_id,
        preset_name: value.preset_name,
        reusable_configuration:
          value.reusable_configuration as import('./shared/collection-configuration').ReusableCollectionConfiguration,
        ...(value.ikas_products_file !== undefined ? { ikas_products_file: value.ikas_products_file as string | null } : {}),
      });
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.DESKTOP_DELETE_PRESET,
    (event, input: unknown) => {
      assertTrustedIpcSender(event);

      if (typeof input !== 'object' || input === null) {
        throw new Error('Desktop preset delete input must be an object.');
      }

      const value = input as {
        workspace_id?: unknown;
        preset_id?: unknown;
      };

      if (
        typeof value.workspace_id !== 'string'
        || typeof value.preset_id !== 'string'
        || !value.workspace_id.trim()
        || !value.preset_id.trim()
      ) {
        throw new Error('Desktop preset delete input is invalid.');
      }

      requireDesktopController().deletePreset(
        value.workspace_id,
        value.preset_id,
      );
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.DESKTOP_RUNS,
    (event, workspaceId: unknown) => {
      assertTrustedIpcSender(event);

      if (
        typeof workspaceId !== 'string'
        || workspaceId.trim().length === 0
      ) {
        throw new Error(
          'workspace_id must be a non-empty string.',
        );
      }

      return requireDesktopController()
        .listRuns(
          workspaceId,
        );
    },
  );

  ipcMain.handle(IPC_CHANNELS.DESKTOP_CREATE_DRAFT, (event, input: unknown) => {
    assertTrustedIpcSender(event);
    if (typeof input !== 'object' || input === null) throw new Error('Desktop draft input must be an object.');
    const value = input as { workspace_id?: unknown; origin?: unknown };
    if (typeof value.workspace_id !== 'string' || typeof value.origin !== 'object' || value.origin === null) throw new Error('Desktop draft input is invalid.');
    return requireDesktopController().createDraft({ workspace_id: value.workspace_id, origin: value.origin as RunDraftOrigin });
  });
  ipcMain.handle(IPC_CHANNELS.DESKTOP_IKAS_SNAPSHOT, (event, input: unknown) => {
    assertTrustedIpcSender(event);
    if (!ikasSnapshotHandler) throw new Error('Products snapshots are unavailable.');
    return ikasSnapshotHandler(event, input);
  });
  ipcMain.handle(IPC_CHANNELS.DESKTOP_REVIEW_DRAFT, (event, draft: unknown) => {
    assertTrustedIpcSender(event);
    if (!isDesktopRunDraft(draft)) throw new Error('Desktop draft payload is invalid.');
    return requireDesktopController().reviewDraft(draft as DesktopRunDraft);
  });
  ipcMain.handle(IPC_CHANNELS.DESKTOP_START_DRAFT, (event, draft: unknown) => {
    assertTrustedIpcSender(event);

    if (
      !isDesktopRunDraft(draft)
      && !isDesktopReviewedRunDraft(draft)
    ) {
      throw new Error(
        'Desktop start payload is invalid.',
      );
    }

    return requireDesktopController().startDraft(
      draft as
        | DesktopRunDraft
        | DesktopReviewedRunDraft,
    );
  });
  ipcMain.handle(IPC_CHANNELS.DESKTOP_RUN_STATE, (event, runId: unknown) => {
    assertTrustedIpcSender(event);
    if (typeof runId !== 'string' || runId.trim().length === 0) throw new Error('run_id must be a non-empty string.');
    return requireDesktopController().getRunState(runId);
  });
  ipcMain.handle(IPC_CHANNELS.DESKTOP_RETRY_FAILED, (event, runId: unknown) => {
    assertTrustedIpcSender(event);
    if (typeof runId !== 'string' || runId.trim().length === 0) throw new Error('run_id must be a non-empty string.');
    return requireDesktopController().retryFailed(runId);
  });
  ipcMain.handle(
    IPC_CHANNELS.DESKTOP_RESUME_INTERRUPTED,
    (
      event,
      runId: unknown,
    ) => {
      assertTrustedIpcSender(
        event,
      );

      if (
        typeof runId !== 'string'
        || runId.trim().length === 0
      ) {
        throw new Error(
          'run_id must be a non-empty string.',
        );
      }

      return requireDesktopController()
        .resumeInterrupted(
          runId,
        );
    },
  );
  ipcMain.handle(
    IPC_CHANNELS.DESKTOP_CONTINUE_MANUAL,
    (
      event,
      runId: unknown,
    ) => {
      assertTrustedIpcSender(
        event,
      );

      if (
        typeof runId !== 'string'
        || runId.trim().length === 0
      ) {
        throw new Error(
          'run_id must be a non-empty string.',
        );
      }

      return requireDesktopController()
        .continueManual(
          runId,
        );
    },
  );
  ipcMain.handle(
    IPC_CHANNELS.DESKTOP_CANCEL_RUN,
    (
      event,
      runId: unknown,
    ) => {
      assertTrustedIpcSender(
        event,
      );

      if (
        typeof runId !== 'string'
        || runId.trim().length === 0
      ) {
        throw new Error(
          'run_id must be a non-empty string.',
        );
      }

      return requireDesktopController()
        .cancelRun(
          runId,
        );
    },
  );
  ipcMain.handle(
    IPC_CHANNELS.DESKTOP_OPEN_ACCEPTED_EVIDENCE,
    async (event, input: unknown) => {
      assertTrustedIpcSender(event);
      if (typeof input !== 'object' || input === null) {
        throw new Error('Accepted evidence input must be an object.');
      }
      const value = input as { run_id?: unknown; job_id?: unknown };
      if (
        typeof value.run_id !== 'string'
        || value.run_id.trim().length === 0
        || typeof value.job_id !== 'string'
        || value.job_id.trim().length === 0
      ) {
        throw new Error('Accepted evidence input is invalid.');
      }
      await requireDesktopController().openAcceptedArtifact(
        value.run_id,
        value.job_id,
      );
    },
  );
  ipcMain.handle(IPC_CHANNELS.DESKTOP_EXPORT, createDesktopRunExportHandler({
    assertTrustedSender: assertTrustedIpcSender,
    getController: requireDesktopController,
    windowForSender: (sender) => BrowserWindow.fromWebContents(sender),
    dialog,
  }));
};

const createWindow = (): void => {
  const mainWindow = new BrowserWindow({
    width: 1100,
    height: 900,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
    mainWindow.webContents.openDevTools();
  } else {
    mainWindow.loadFile(
      path.join(
        __dirname,
        `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`,
      ),
    );
  }
};

const loadQueryConfigStatus = async (
  configPath: string,
): Promise<QueryConfigLoadStatus> => {
  try {
    const config = await loadQueryConfig(configPath);

    return {
      status: 'READY',
      config_path: configPath,
      config,
    };
  } catch (error: unknown) {
    return {
      status: 'ERROR',
      config_path: configPath,
      error:
        error instanceof Error
          ? error.message
          : 'Unknown query configuration error.',
    };
  }
};

const initializeBootstrapStatus =
  async (): Promise<BootstrapStatus> => {
    const directories = await ensureApplicationDirectories();

    const configPath = await ensureExternalQueryConfig(
      directories,
      app.getAppPath(),
    );

    const queryConfig = await loadQueryConfigStatus(configPath);

    const googleTrendsQueryGroups =
      queryConfig.status === 'READY'
        ? queryConfig.config.groups
        : [];

    const sourceRegistry = new SourceRegistry();

    const runtime =
      createGoogleTrendsRuntime(
        directories,
      );

    googleTrendsRuntime =
      runtime;

    sourceRegistry.register(
      runtime.source,
    );

    sourceRegistry.get('google-trends');

    const sourceSummaries = await sourceRegistry.getSummaries({
      query_config_ready: queryConfig.status === 'READY',
    });

    const database = initializeDatabase(directories);

    if (database.status === 'READY') {
      const activeDesktopRepository = new StateRepository(getDatabasePath(directories));
      desktopRepository = activeDesktopRepository;
      const desktopStorage = new StorageManager(directories);
      const productionDataPackageLoader = new ProductionDataPackageLoader(
        desktopRepository,
        desktopStorage,
      );
      const credentialStore = new ElectronSafeStorageCredentialStore(
        `${directories.app_data_root}/credentials`,
      );
      const googleApiRuntime = new GoogleApiRuntimeFactory(desktopRepository, credentialStore);
      const providerConfigurationService =
        createElectronGoogleProviderConfigurationService(credentialStore);
      googleProviderConfigurationService = providerConfigurationService;

      const googleOAuthCredentialAcquirer =
        createElectronGoogleOAuthCredentialAcquirer(
          credentialStore,
        );

      const readinessRegistry = new ReadinessRegistry(desktopRepository, credentialStore);
      const freshnessRegistry = new FreshnessRegistry(desktopRepository);
      for (const sourceId of SUPPORTED_DESKTOP_SOURCE_IDS) {
        freshnessRegistry.register(
          sourceId,
          ({ source_config }) => {
            if (sourceId === 'serpapi') return { kind: 'ON_DEMAND' };
            const defaultPolicy =
              sourceId === 'ikas-products'
              || sourceId === 'current-orders-csv'
              || sourceId === 'google-keyword-planner-csv'
                ? { kind: 'MANUAL_IMPORT' as const }
                : { kind: 'UNKNOWN' as const };
            return resolveConfiguredIntervalPolicy(
              source_config,
              defaultPolicy,
            );
          },
        );
        readinessRegistry.register(
          sourceId,
          (context) => {
            if (
              sourceId === 'google-search-console-query'
              || sourceId === 'google-search-console-query-page'
            ) {
              return googleSearchConsoleReadiness(context);
            }

            const {
              connection,
              credential_available,
              source_config,
            } = context;

            if (
              sourceId === 'ikas-products'
              || sourceId === 'current-orders-csv'
              || sourceId === 'google-keyword-planner-csv'
            ) {
              const runFilePath =
                typeof source_config.file_path === 'string'
                && source_config.file_path.trim().length > 0;

              const workspaceFilePath =
                typeof connection?.safe_metadata.file_path === 'string'
                && connection.safe_metadata.file_path.trim().length > 0;

              return runFilePath || workspaceFilePath
                ? 'READY'
                : 'FILE_REQUIRED';
            }

            if (
              sourceId === 'google-trends'
            ) {
              return googleTrendsQueryGroups.length > 0
                ? 'READY'
                : 'CONFIGURATION_REQUIRED';
            }

            if (
              sourceId === 'bitkimark-sitemap'
            ) {
              return 'READY';
            }

            if (!connection) {
              return 'CONFIGURATION_REQUIRED';
            }

            if (
              connection.credential_ref
              && !credential_available
            ) {
              return 'CONNECTION_REQUIRED';
            }

            return 'READY';
          },
        );
      }
      const cancellationForDesktopRun = (
        run_id: string,
      ): {
        cancel: () => Promise<void>;
        domain: string;
      } | undefined => {
        const jobs =
          activeDesktopRepository.listJobs(
            run_id,
          );

        const googleTrendsOnly =
          jobs.length > 0
          && jobs.every(
            (job) =>
              job.source_id ===
              'google-trends',
          );

        if (!googleTrendsOnly) {
          return undefined;
        }

        return {
          cancel: () =>
            runtime.browser_manager.close(),
          domain:
            'google-trends-browser',
        };
      };

      const ikasSnapshots = new IkasProductsSnapshotStore(path.join(directories.data, 'active-imports'), desktopRepository, productionDataPackageLoader);
      ikasSnapshotHandler = createDesktopIkasSnapshotHandler({ assertTrustedSender: assertTrustedIpcSender, store: ikasSnapshots });
      desktopMultiSourceController =
        new DesktopMultiSourceController({
          ikas_snapshots: ikasSnapshots,
          google_trends_query_groups:
            googleTrendsQueryGroups,

          repository:
            desktopRepository,

          load_gsc_finality: (workspace_id, site_url) => readAcceptedGscFinality(
            { workspace_id, site_url }, { repository: desktopRepository!, loader: productionDataPackageLoader },
          ),

          authorize_gsc_discovery: async (input) => {
            const workspace = activeDesktopRepository.getWorkspace(input.workspace_id);
            if (!workspace) return false;
            const response = await dialog.showMessageBox({ type: 'question',
              title: 'GSC finality discovery', message: 'Refresh the GSC boundary for preset planning?',
              detail: `Workspace: ${workspace.workspace_name}\nProperty: ${input.site_url}\nWeb · Turkey · Pacific dates ${input.requested_date_start} → ${input.requested_date_end}\n\nAuthorize one date-only GSC discovery. Its evidence will be saved before the preset is reviewed.`,
              buttons: ['Cancel', 'Discover boundary'], defaultId: 0, cancelId: 0,
            });
            return response.response === 1;
          },
          execute_gsc_discovery: async (input) => {
            if (!desktopExecutionService) throw new Error('GSC discovery execution is unavailable.');
            return executeGscDiscoveryPrerequisite(input, { repository: activeDesktopRepository,
              application_version: app.getVersion(), execute: (run_id) => desktopExecutionService!.execute(run_id) });
          },

          load_ads_actions: (workspace_id, customer_id, artifact_id) => readAcceptedActionEvidence(
            workspace_id, customer_id, artifact_id, desktopRepository!, productionDataPackageLoader,
          ),
          load_ads_customer_metadata: (workspace_id, customer_id) => readGrowthSearchTermsMetadata(
            { workspace_id, customer_id }, { repository: desktopRepository!, loader: productionDataPackageLoader },
          ),

          load_ga4_property_timezone: (workspace_id, property_id) => readGoogleAnalytics4PropertyTimeZone(
            { workspace_id, property_id }, { repository: desktopRepository!, loader: productionDataPackageLoader },
          ),

          readiness: {
            getReadiness: async (
              workspace_id,
              source_id,
              source_config,
            ) => {
              const readinessSourceId =
                resolveGoogleApiReadinessSourceId(source_id);
              const readiness = await readinessRegistry.getReadiness(
                workspace_id,
                readinessSourceId,
                source_config,
              );
              if (
                (DESKTOP_GOOGLE_CONNECTION_SOURCE_IDS as readonly string[])
                  .includes(readinessSourceId)
                && !await providerConfigurationService.isReadyForSource(
                  readinessSourceId as DesktopGoogleConnectionSourceId,
                )
              ) {
                return {
                  ...readiness,
                  source_id,
                  readiness_status: 'CONFIGURATION_REQUIRED',
                };
              }

              if (
                source_id === 'google-analytics-4'
              ) {
                const connection =
                  activeDesktopRepository.getSourceConnection(
                    workspace_id,
                    source_id,
                  );

                return {
                  ...readiness,
                  readiness_status:
                    await evaluateGoogleAnalytics4Readiness({
                      base_status:
                        readiness.readiness_status,
                      connection,
                      is_credential_compatible:
                        (
                          credentialRef,
                          requiredScopes,
                        ) =>
                          googleOAuthCredentialAcquirer
                            .isCompatible(
                              credentialRef,
                              requiredScopes,
                            ),
                    }),
                };
              }

              return {
                ...readiness,
                source_id,
              };
            },
          },

          freshness:
            freshnessRegistry,

          credential_availability:
            credentialStore,

          application_version:
            app.getVersion(),

          is_run_active: (
            run_id,
          ) =>
            desktopExecutionService
              ?.isActive(
                run_id,
              )
            ?? false,

          can_cancel_run: (
            run_id,
          ) =>
            desktopExecutionService
              ?.canCancel(
                run_id,
              )
            ?? false,

          cancel_active_run:
            async (
              run_id,
            ) => {
              if (
                !desktopExecutionService
              ) {
                throw new Error(
                  'Core execution is unavailable.',
                );
              }

              await desktopExecutionService
                .cancelActive(
                  run_id,
                );
            },

          package_directory:
            directories.runs,

          load_export:
            (run_id) =>
              productionDataPackageLoader
                .loadRunExport(run_id),

          open_accepted_artifact:
            async (artifact) => {
              const absolutePath = desktopStorage.resolveRunRelativePath(
                artifact.run_id,
                artifact.relative_path,
              );
              const fileStat = await lstat(absolutePath);
              if (!fileStat.isFile()) {
                throw new Error('Accepted evidence is not a regular file.');
              }
              const openError = await shell.openPath(absolutePath);
              if (openError.length > 0) {
                throw new Error(`Accepted evidence could not be opened: ${openError}`);
              }
            },

          execute_run:
            async (
              run_id,
            ) => {
              if (
                !desktopExecutionService
              ) {
                throw new Error(
                  'Core execution is unavailable.',
                );
              }

              const cancellation =
                cancellationForDesktopRun(
                  run_id,
                );

              await desktopExecutionService
                .execute(
                  run_id,
                  cancellation?.cancel,
                  cancellation?.domain,
                );
            },

          execute_retry:
            async (
              run_id,
              job_id,
              attempt,
            ) => {
              if (
                !desktopExecutionService
              ) {
                throw new Error(
                  'Core execution is unavailable.',
                );
              }

              const cancellation =
                cancellationForDesktopRun(
                  run_id,
                );

              await desktopExecutionService
                .executeStartedAttemptAndContinue(
                  run_id,
                  job_id,
                  attempt,
                  cancellation?.cancel,
                  cancellation?.domain,
                );
            },

          execute_continue:
            async (
              run_id,
              job_id,
              attempt,
            ) => {
              if (
                !desktopExecutionService
              ) {
                throw new Error(
                  'Core execution is unavailable.',
                );
              }

              const cancellation =
                cancellationForDesktopRun(
                  run_id,
                );

              await desktopExecutionService
                .executeStartedAttemptAndContinue(
                  run_id,
                  job_id,
                  attempt,
                  cancellation?.cancel,
                  cancellation?.domain,
                );
            },
        });
      const connectionStateController = desktopMultiSourceController;
      workspaceConnectionManagementService =
        new WorkspaceConnectionManagementService({
          repository: desktopRepository,
          credential_store: credentialStore,
          google_credential_acquirer:
            googleOAuthCredentialAcquirer,
          serpapi_credential_acquirer:
            createElectronSerpApiCredentialAcquirer(
              credentialStore,
            ),
          refresh_safe_state: async (workspaceId) => {
            await connectionStateController.getWorkspaceConnections(
              workspaceId,
            );
          },
          record_diagnostic: (event) => {
            recordWorkspaceConnectionDiagnostic(event);
          },
        });
      const productionRuntime = createProductionCollectionRuntime({
        ikas_snapshots: ikasSnapshots,
        repository: desktopRepository,
        credentialStore,
        directories,
        googleTrendsSource: runtime.source,
        logger: new StructuredLogger(directories),
      });
      desktopExecutionService = new DesktopExecutionService(productionRuntime.orchestrator, ikasSnapshots.observeExecution);
      const executionService = desktopExecutionService;
      const taskPackageDesktopController = desktopMultiSourceController;
      desktopTaskPackageComposition = createAdsOptimizationPackDesktopComposition({
        repository: desktopRepository,
        dataset_loader: productionDataPackageLoader,
        packages_root: path.join(directories.data, 'packages'),
        get_connection_readiness: async (workspaceId, sourceId) => {
          const readiness = await readinessRegistry.getReadiness(
            workspaceId,
            sourceId,
            {},
          );
          if (
            (DESKTOP_GOOGLE_CONNECTION_SOURCE_IDS as readonly string[]).includes(sourceId)
            && !await providerConfigurationService.isReadyForSource(
              sourceId as DesktopGoogleConnectionSourceId,
            )
          ) return 'CONFIGURATION_REQUIRED';
          return readiness.readiness_status;
        },
        execution_service: executionService,
        get_run_state: (runId) => taskPackageDesktopController.getRunState(runId),
        open_workbook: async (workbookPath) => {
          const openError = await shell.openPath(workbookPath);
          if (openError.length > 0) {
            throw new Error('Task Package workbook could not be opened.');
          }
        },
        reference_date: () => {
          const current = new Date();
          const year = String(current.getFullYear()).padStart(4, '0');
          const month = String(current.getMonth() + 1).padStart(2, '0');
          const day = String(current.getDate()).padStart(2, '0');
          return `${year}-${month}-${day}`;
        },
        now: () => new Date().toISOString(),
        create_package_id: () => (
          `pkg_${new Date().toISOString().replace(/[^0-9]/gu, '')}_${randomUUID().replace(/-/gu, '')}`
        ),
        application_version: app.getVersion(),
      });
      const blogWritingPacksRoot = path.join(
        directories.data,
        'blog-writing-packs',
      );
      const blogWritingPackStore = new BlogWritingPackStore(blogWritingPacksRoot);
      desktopBlogWritingPackV2Handler = createDesktopBlogWritingPackV2Handler({
        assertTrustedSender: assertTrustedIpcSender,
        controller: new DesktopBlogWritingPackV2Controller({
          repository: desktopRepository, loader: productionDataPackageLoader, store: blogWritingPackStore,
          now: () => new Date(), application_version: app.getVersion(),
          create_id: () => `blog_v2_${randomUUID().replace(/-/gu, '')}`,
          file_actions: createBlogWritingPackV2FileActions(blogWritingPacksRoot, shell),
        }),
      });
      const blogWritingPackController = new DesktopBlogWritingPackController({
        repository: desktopRepository,
        loader: productionDataPackageLoader,
        publish: (assembly) => publishBlogWritingPack(blogWritingPackStore, assembly),
        now: () => new Date().toISOString(),
        application_version: app.getVersion(),
        create_package_id: () => `blog_${randomUUID().replace(/-/gu, '')}`,
      });
      desktopBlogWritingPackHandlers = createDesktopBlogWritingPackHandlers({
        assertTrustedSender: assertTrustedIpcSender,
        controller: blogWritingPackController,
        open_package: async (packageId) => {
          const workbook = await resolveBlogWritingPackWorkbook(
            blogWritingPacksRoot,
            packageId,
          );
          const openError = await shell.openPath(workbook);
          if (openError.length > 0) {
            throw new Error('Blog Writing Pack workbook could not be opened.');
          }
        },
        reveal_package: async (packageId) => {
          shell.showItemInFolder(await resolveBlogWritingPackDirectory(
            blogWritingPacksRoot,
            packageId,
          ));
        },
      });
    }

    if (
      queryConfig.status ===
        'READY' &&
      database.status ===
        'READY'
    ) {
      googleTrendsController =
        createGoogleTrendsDesktopController({
          directories,
          workspace_id:
            MIGRATION_COMPATIBILITY_WORKSPACE_ID,
          query_config:
            queryConfig.config,
          source:
            runtime.source,
          application_version:
            app.getVersion(),
          close_browser:
            () =>
              runtime.browser_manager
                .close(),
        });
    }

    return {
      directories,
      query_config: queryConfig,
      source_registry: {
        status: 'READY',
        sources: sourceSummaries,
      },
      database,
    };
  };

app.whenReady().then(async () => {
  const bootstrapStatus = await initializeBootstrapStatus();

  registerIpcHandlers(
    bootstrapStatus,
    googleTrendsController,
    desktopMultiSourceController,
  );
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('before-quit', (event) => {
  if (
    googleTrendsShutdownPromise !==
    null
  ) {
    event.preventDefault();
    return;
  }

  const runtime =
    googleTrendsRuntime;

  const controller =
    googleTrendsController;

  if (runtime === null) {
    return;
  }

  event.preventDefault();

  // Clear the active runtime before re-entering app.quit() after
  // asynchronous persistent-browser shutdown. The second before-quit
  // event can then continue normally.
  googleTrendsRuntime =
    null;
  googleTrendsController =
    null;

  googleTrendsShutdownPromise =
    (async (): Promise<void> => {
      if (controller !== null) {
        const state =
          controller.getState();

        if (
          state.phase ===
            'RUNNING' ||
          state.phase ===
            'CANCELLING'
        ) {
          await controller.cancel();
        }

        await controller.waitForIdle();
      }

      await runtime.browser_manager
        .close();
    })()
      .catch(
        (): void => {
          // Shutdown failure must not trap Electron in a quit loop.
          console.error(
            'Google Trends browser runtime shutdown failed.',
          );
        },
      )
      .finally((): void => {
        googleTrendsShutdownPromise =
          null;
        // Let the prevented native Quit finish before starting another Quit.
        setImmediate(() => app.quit());
      });
});

app.on('quit', () => {
  desktopRepository?.close();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
