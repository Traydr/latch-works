import {
  GATHER_QUEUE_STATE_KEY,
  OPTIONS_PAGE_PATH,
  PANE_VIEW_KEY,
  PROFILES_KEY,
  SETTINGS_KEY,
} from "../shared/constants";
import {
  clearDirectoryHandle,
  ensureDirectoryPermission,
  loadDirectoryHandle,
  saveDirectoryHandle,
} from "../shared/directory-store";
import { isAllowedDownloadUrl } from "../shared/download-policy";
import { isAbortError, toError } from "../shared/errors";
import {
  EMPTY_GATHER_QUEUE,
  type GatherQueueState,
  GatherQueueStateSchema,
  getGatherQueueBatch,
  getGatherQueueDisplayRun,
  getGatherQueueHandBackItems,
  getGatherQueuePageStatus,
  getLatestGatherQueueResult,
  getRetryableGatherQueueResult,
  type HandBackItem,
  loadGatherQueue,
} from "../shared/gather-queue";
import {
  folderScope,
  type GatherRunPhase,
  type GatherRunState,
  isTerminalGatherRunPhase,
} from "../shared/gather-run";
import {
  ARCHIVED_LOG_MESSAGE,
  loadPaneViewConnection,
  type PaneViewConnection,
  sendLink,
} from "../shared/pane-view";
import {
  DEFAULT_PROFILES,
  type GatherProfilesState,
  getDistinguishingProfileName,
  loadProfiles,
  setActiveProfile,
  updateProfiles,
} from "../shared/profiles";
import {
  CANCEL_GATHER_RUN_REQUEST,
  HAND_BACK_GATHER_FILE_REQUEST,
  RETRY_GATHER_RUN_REQUEST,
  START_GATHER_RUN_REQUEST,
  sendPanelRequest,
} from "../shared/protocol/panel";
import { DEFAULT_SETTINGS, type GatherBoxSettings, loadSettings } from "../shared/settings";
import { installShortcutKeyListener } from "../shared/shortcut-keys";
import {
  getGatherSource,
  LISTED_GATHER_SOURCES,
  matchGatherSource,
  type SiteKey,
} from "../shared/source-catalog";
import { describeSaveBehavior } from "../shared/source-policies";
import { getExtension, saveHandedBackFile } from "./hand-back";
import {
  type ArchiveStatus,
  addLog,
  flashDownloadComplete,
  getPanelElements,
  type HandBackAction,
  type LogTone,
  type PanelElements,
  type PanelStatus,
  renderArchive,
  renderBatch,
  renderFolder,
  renderHandBack,
  renderProfiles,
  setDestinationPreview,
  setProgress,
  setQueuedCount,
  setRunStatus,
  showRunLog,
  syncActions,
} from "./panel-dom";

/** Names the catalog's listed sources, so the hint follows sources being listed or unlisted. */
const LISTED_SOURCE_NAMES = new Intl.ListFormat("en", { type: "conjunction" }).format(
  LISTED_GATHER_SOURCES.map((source) => source.label),
);

const SUPPORTED_PAGES_HINT = `Downloads posts and stories from ${LISTED_SOURCE_NAMES}.`;

const PANEL_STATUS_BY_PHASE = {
  collecting: "collecting",
  preparing: "collecting",
  queued: "queued",
  "permission-required": "error",
  writing: "downloading",
  cancelling: "downloading",
  complete: "complete",
  failed: "error",
  cancelled: "error",
  interrupted: "error",
} as const satisfies Record<GatherRunPhase, PanelStatus>;

interface PanelState {
  activeTab: chrome.tabs.Tab | null;
  siteKey: SiteKey | null;
  directoryHandle: FileSystemDirectoryHandle | null;
  status: PanelStatus;
  running: boolean;
  activeRunId: string | null;
  settings: GatherBoxSettings;
  profiles: GatherProfilesState;
  /** What went wrong with the remembered folder, if anything. */
  folderProblem: string | null;
  paneView: PaneViewConnection | null;
  /** The page last sent to Pane View from here, and what became of it. */
  archive: { url: string | null; status: ArchiveStatus };
}

interface DirectoryPickerWindow extends Window {
  showDirectoryPicker?: (options?: {
    mode?: "read" | "readwrite";
  }) => Promise<FileSystemDirectoryHandle>;
}

/** A file you picked to hand back, held while its folder waits for you to confirm access. */
interface PendingHandBack {
  item: HandBackItem;
  file: File;
  directory: FileSystemDirectoryHandle;
}

export class PanelController {
  private readonly state: PanelState = {
    activeTab: null,
    siteKey: null,
    directoryHandle: null,
    status: "idle",
    running: false,
    activeRunId: null,
    settings: { ...DEFAULT_SETTINGS },
    profiles: DEFAULT_PROFILES,
    folderProblem: null,
    paneView: null,
    archive: { url: null, status: "idle" },
  };

  private elements!: PanelElements;
  /** Retry writes under the failed run's site, not whichever tab is active now. */
  private retryTarget: { runId: string; siteKey: SiteKey } | null = null;
  private queue: GatherQueueState = EMPTY_GATHER_QUEUE;
  /** The finished run whose log is shown; null follows the run in progress. */
  private viewedRunId: string | null = null;
  /** Downloads that marked their page archived before it was queued again from here. */
  private readonly requeuedRunIds = new Set<string>();
  private handBackItems: HandBackItem[] = [];
  /** The blocked file whose file picker is open. */
  private handBackTarget: HandBackItem | null = null;
  private pendingHandBack: PendingHandBack | null = null;
  /** Bumped on every folder restore, so a slower earlier restore cannot overwrite a newer one. */
  private folderRestoreToken = 0;

  constructor(private readonly onToggleShortcut: () => void) {}

  async init(document: Document): Promise<void> {
    this.elements = getPanelElements(document);

    this.elements.chooseFolder.addEventListener("click", () => {
      void this.handleChooseFolder();
    });
    this.elements.clearFolder.addEventListener("click", () => {
      void this.handleClearFolder();
    });
    this.elements.downloadButton.addEventListener("click", () => {
      void this.handleDownload();
    });
    this.elements.archiveButton.addEventListener("click", () => {
      void this.handleArchive();
    });
    this.elements.cancelButton.addEventListener("click", () => {
      void this.handleCancel();
    });
    this.elements.retryButton.addEventListener("click", () => {
      void this.handleRetryFailed();
    });
    this.elements.copyErrorsButton.addEventListener("click", () => {
      void this.handleCopyErrors();
    });
    this.elements.profileSelect.addEventListener("change", () => {
      void this.handleSelectProfile(this.elements.profileSelect.value);
    });
    this.elements.manageProfiles.addEventListener("click", () => {
      void chrome.tabs.create({ url: chrome.runtime.getURL(`${OPTIONS_PAGE_PATH}#profiles`) });
    });
    this.elements.batchRuns.addEventListener("click", (event) => {
      const row = event.target instanceof Element ? event.target.closest("li") : null;

      if (row instanceof HTMLElement && row.dataset.runId) {
        this.handleViewRun(row.dataset.runId);
      }
    });
    this.elements.handBackItems.addEventListener("click", (event) => {
      const button = event.target instanceof Element ? event.target.closest("button") : null;
      const row = button?.closest("li");

      const item =
        row instanceof HTMLElement ? this.handBackItems[Number(row.dataset.index)] : undefined;

      const action = button?.dataset.action;

      if (item && (action === "open" || action === "add")) {
        void this.handleHandBackAction(action, item);
      }
    });
    this.elements.handBackFile.addEventListener("change", () => {
      void this.handleHandBackFile();
    });

    document.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.repeat) {
        return;
      }

      if (this.elements.downloadButton.disabled || this.state.running) {
        return;
      }

      // Enter on a control works that control; anywhere else it downloads.
      if (event.target instanceof Element && event.target.closest("a, button, input, select")) {
        return;
      }

      event.preventDefault();
      void this.handleDownload();
    });

    installShortcutKeyListener(
      document,
      () => this.state.settings.pageShortcutsEnabled,
      (action) => {
        if (action === "toggle") {
          this.onToggleShortcut();

          return;
        }

        void this.handleDownload();
      },
    );

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === "sync" && changes[SETTINGS_KEY]) {
        void this.refreshSettings();
      }

      if (areaName === "sync" && changes[PROFILES_KEY]) {
        void this.refreshProfiles();
      }

      if (areaName === "local" && changes[GATHER_QUEUE_STATE_KEY]?.newValue) {
        this.applyGatherQueue(
          GatherQueueStateSchema.parse(changes[GATHER_QUEUE_STATE_KEY].newValue),
        );
      }

      if (areaName === "local" && changes[PANE_VIEW_KEY]) {
        void this.refreshPaneView();
      }
    });

    chrome.tabs.onActivated.addListener(() => {
      void this.detectActiveTab();
    });

    chrome.tabs.onUpdated.addListener((_tabId, changeInfo) => {
      if (changeInfo.status === "complete" || changeInfo.url) {
        void this.detectActiveTab();
      }
    });

    this.state.settings = await loadSettings();
    this.state.profiles = await loadProfiles();
    this.state.paneView = await loadPaneViewConnection();

    await this.detectActiveTab();
    await this.restoreSavedDirectoryHandle();
    this.applyGatherQueue(await loadGatherQueue());
    this.syncPanelActions();
  }

  private async refreshSettings(): Promise<void> {
    this.state.settings = await loadSettings();
    await this.restoreSavedDirectoryHandle();
    this.syncPanelActions();
  }

  private async refreshPaneView(): Promise<void> {
    this.state.paneView = await loadPaneViewConnection();
    this.state.archive = { url: null, status: "idle" };
    // Connecting can grant tab addresses, so a page that had none may have one now.
    await this.detectActiveTab();
  }

  private async refreshProfiles(): Promise<void> {
    await this.applyProfiles(await loadProfiles());
  }

  private async detectActiveTab(): Promise<void> {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      this.state.activeTab = tab ?? null;

      this.state.siteKey =
        tab?.id !== undefined && tab.url ? (matchGatherSource(tab.url)?.source.key ?? null) : null;

      if (tab?.url !== this.state.archive.url && this.state.archive.status !== "sending") {
        this.state.archive = { url: null, status: "idle" };
      }

      await this.restoreSavedDirectoryHandle();
      this.syncPanelActions();
    } catch (error) {
      this.state.siteKey = null;
      this.state.directoryHandle = null;
      this.appendLog(`Could not read the active tab: ${toError(error).message}`, "error");
      this.syncPanelActions();
    }
  }

  private async handleChooseFolder(): Promise<void> {
    if (this.state.running) {
      return;
    }

    const pickerWindow: DirectoryPickerWindow = window;
    const showDirectoryPicker = pickerWindow.showDirectoryPicker;

    if (!showDirectoryPicker) {
      this.appendLog("This browser cannot choose folders.", "error");

      return;
    }

    try {
      const directoryHandle = await showDirectoryPicker.call(pickerWindow, {
        mode: "readwrite",
      });

      await this.setDirectoryHandle(directoryHandle);
    } catch (error) {
      if (!isAbortError(toError(error))) {
        this.appendLog(`Could not choose the folder: ${toError(error).message}`, "error");
      }
    } finally {
      this.syncPanelActions();
    }
  }

  private async handleSelectProfile(profileId: string): Promise<void> {
    if (this.state.running || profileId === this.state.profiles.activeProfileId) {
      return;
    }

    try {
      await this.applyProfiles(await updateProfiles((state) => setActiveProfile(state, profileId)));
    } catch (error) {
      this.appendLog(`Could not switch profile: ${toError(error).message}`, "error");
      this.syncPanelActions();
    }
  }

  /**
   * Any change can alter the Folder line: switching profiles picks another folder, and adding or
   * deleting one changes whether the hint names the profile.
   */
  private async applyProfiles(profiles: GatherProfilesState): Promise<void> {
    this.state.profiles = profiles;
    await this.restoreSavedDirectoryHandle();
    this.syncPanelActions();
  }

  private async handleClearFolder(): Promise<void> {
    if (this.state.running) {
      return;
    }

    try {
      const scope = this.getFolderScope();

      if (scope) {
        await clearDirectoryHandle(scope, this.state.profiles.activeProfileId);
      }

      this.state.directoryHandle = null;
      this.state.folderProblem = null;
    } catch (error) {
      this.appendLog(`Could not clear the folder: ${toError(error).message}`, "error");
    } finally {
      this.syncPanelActions();
    }
  }

  private async handleDownload(): Promise<void> {
    if (this.state.running) {
      return;
    }

    await this.detectActiveTab();

    if (!this.isSupportedTab()) {
      this.appendLog("This is not a supported page.", "error");
      this.syncPanelActions();

      return;
    }

    // The folder and its profile are read together, before the permission prompt can wait on
    // the user, so a profile switched in the meantime cannot pair one with the other.
    const { directoryHandle } = this.state;
    const profileId = this.state.profiles.activeProfileId;

    if (!directoryHandle) {
      this.appendLog("Choose a folder before downloading.", "error");
      this.syncPanelActions();

      return;
    }

    const permission = await ensureDirectoryPermission(directoryHandle, true);

    if (permission === "requires-user-activation") {
      this.appendLog("Folder access needs confirming. Click Download again.", "error");
      this.syncPanelActions();

      return;
    }

    if (permission !== "granted") {
      this.appendLog("Folder is no longer writable. Choose it again.", "error");
      this.syncPanelActions();

      return;
    }

    const tabId = this.state.activeTab?.id;

    if (tabId === undefined) {
      this.appendLog("The page's tab is gone.", "error");

      return;
    }

    this.state.running = true;
    this.syncPanelActions();

    // Snapshot before the request: the queue update for a new job can land before the reply.
    const queuedBefore = new Set(this.queue.jobs.map((job) => job.run.id));

    try {
      const response = await sendPanelRequest({
        type: START_GATHER_RUN_REQUEST,
        target: "background",
        tabId,
        profileId,
      });

      if (response.outcome === "started" || response.outcome === "queued") {
        this.viewedRunId = null;
        this.applyGatherRun(response.run);

        if (response.outcome === "queued") {
          // A page already in the queue gets its existing job back, not a new place in line.
          this.appendLog(
            queuedBefore.has(response.queuedRunId)
              ? `Already in the queue, at position ${response.position}.`
              : `Added to the queue, at position ${response.position}.`,
          );
        }
      } else if (response.outcome === "unsupported-source") {
        this.appendLog("This is not a supported page.", "error");
      } else if (response.outcome === "target-unavailable") {
        this.appendLog("The page's tab is gone.", "error");
      } else {
        this.appendLog(`Could not start: ${response.message}`, "error");
      }
    } finally {
      this.state.running = false;
      this.syncPanelActions();
    }
  }

  /** Sends the active page to To archive, or back to it when Pane View already has it archived. */
  private async handleArchive(): Promise<void> {
    const url = this.state.activeTab?.url;
    const { paneView } = this.state;
    const before = this.getArchiveStatus();

    if (!paneView || !url || before === "sending") {
      return;
    }

    const again = before === "archived";
    this.state.archive = { url, status: "sending" };
    this.syncPanelActions();

    try {
      const downloaded = this.getArchivedRunId(url);
      const status = await sendLink(paneView, url, again ? "requeue" : "queue");
      this.state.archive = { url, status };

      if (downloaded) {
        this.requeuedRunIds.add(downloaded);
      }
    } catch (error) {
      this.state.archive = { url: null, status: "idle" };
      this.appendLog(`Not sent to Pane View: ${toError(error).message}`, "error");
    }

    // The answer is about the page it was asked for, which may no longer be the one shown.
    if (this.state.activeTab?.url !== url) {
      this.state.archive = { url: null, status: "idle" };
    }

    this.syncPanelActions();
  }

  /** The active page's, counting one this panel never sent but a download marked archived. */
  private getArchiveStatus(): ArchiveStatus {
    const { activeTab, archive } = this.state;

    if (archive.status === "sending") {
      return archive.status;
    }

    const downloaded = this.getArchivedRunId(activeTab?.url);

    return downloaded && !this.requeuedRunIds.has(downloaded) ? "archived" : archive.status;
  }

  /** The page's latest download, if it marked the page archived. */
  private getArchivedRunId(url: string | undefined): string | null {
    const run = this.queue.results.findLast((result) => result.tabUrl === url);

    return run?.log.some((entry) => entry.message === ARCHIVED_LOG_MESSAGE) ? run.id : null;
  }

  private async handleCancel(): Promise<void> {
    const runId = this.state.activeRunId;

    if (!runId) {
      return;
    }

    const response = await sendPanelRequest({
      type: CANCEL_GATHER_RUN_REQUEST,
      target: "background",
      runId,
    });

    if (response.outcome === "cancelled") {
      this.applyGatherRun(response.run);
    } else if (response.outcome === "failed") {
      this.appendLog(`Could not cancel: ${response.message}`, "error");
    }
  }

  private async handleRetryFailed(): Promise<void> {
    if (this.state.running) {
      return;
    }

    const target = this.retryTarget;

    if (!target) {
      this.appendLog("There is nothing left to retry.", "error");

      return;
    }

    // The executor reloads this same handle by the run's site, so confirm access to that folder
    // rather than the active tab's — the two differ whenever you retry from another tab.
    const scopeLabel = getGatherSource(target.siteKey)?.label ?? target.siteKey;
    const profileId = this.state.profiles.activeProfileId;

    const directoryHandle = await loadDirectoryHandle(
      folderScope(target.siteKey, this.state.settings.useGlobalFolder),
      profileId,
    );

    if (!directoryHandle) {
      this.appendLog(`Choose a folder for ${scopeLabel} before retrying.`, "error");

      return;
    }

    const permission = await ensureDirectoryPermission(directoryHandle, true);

    if (permission === "requires-user-activation") {
      this.appendLog("Folder access needs confirming. Click Retry again.", "error");

      return;
    }

    if (permission !== "granted") {
      this.appendLog(`Folder for ${scopeLabel} is no longer writable. Choose it again.`, "error");

      return;
    }

    const response = await sendPanelRequest({
      type: RETRY_GATHER_RUN_REQUEST,
      target: "background",
      runId: target.runId,
      profileId,
    });

    if (response.outcome === "started" || response.outcome === "queued") {
      this.viewedRunId = null;
      this.applyGatherRun(response.run);
    } else if (response.outcome === "failed") {
      this.appendLog(`Could not retry: ${response.message}`, "error");
    }
  }

  private async handleCopyErrors(): Promise<void> {
    const run = this.getErrorReportRun();

    if (!run) {
      return;
    }

    const report = buildErrorReport(run);

    try {
      await navigator.clipboard.writeText(report);
      this.appendLog("Errors copied.");
    } catch (error) {
      this.appendLog(`Could not copy the errors: ${toError(error).message}`, "error");
    }
  }

  private async handleHandBackAction(action: HandBackAction, item: HandBackItem): Promise<void> {
    if (action === "open") {
      // The link is opened as an ordinary page visit, so any check the site shows is yours to pass.
      if (!isAllowedDownloadUrl(item.siteKey, item.originalUrl)) {
        this.appendLog(`Could not open ${item.fileName}: its link is not allowed.`, "error");

        return;
      }

      await chrome.tabs.create({ url: item.originalUrl, active: true });

      return;
    }

    const pending = this.pendingHandBack;

    if (pending && isSameHandBackItem(pending.item, item)) {
      // The file was already picked; this click is the user activation the folder prompt needs,
      // so the request comes before anything else is awaited.
      const permission = await ensureDirectoryPermission(pending.directory, true);

      if (permission !== "granted") {
        this.appendLog("Folder is no longer writable. Choose it again.", "error");

        return;
      }

      this.pendingHandBack = null;
      await this.saveHandBack(pending);

      return;
    }

    // The picker needs this click's activation, so it opens before anything is awaited.
    this.handBackTarget = item;
    const input = this.elements.handBackFile;
    input.accept = getExtension(item.fileName);
    input.value = "";
    input.click();
  }

  private async handleHandBackFile(): Promise<void> {
    const item = this.handBackTarget;
    const file = this.elements.handBackFile.files?.[0];
    this.handBackTarget = null;

    if (!item || !file) {
      return;
    }

    // Like Retry, the file goes to the folder remembered now for the run's source, in the
    // profile chosen now.
    const scopeLabel = getGatherSource(item.siteKey)?.label ?? item.siteKey;

    try {
      const directory = await loadDirectoryHandle(
        folderScope(item.siteKey, this.state.settings.useGlobalFolder),
        this.state.profiles.activeProfileId,
      );

      if (!directory) {
        this.appendLog(`Choose a folder for ${scopeLabel} before adding files.`, "error");

        return;
      }

      const permission = await ensureDirectoryPermission(directory, false);

      if (permission === "requires-user-activation") {
        this.pendingHandBack = { item, file, directory };
        this.appendLog(
          `Folder access needs confirming. Click Add file for ${item.fileName} again.`,
          "error",
        );

        return;
      }

      if (permission !== "granted") {
        this.appendLog(`Folder for ${scopeLabel} is no longer writable. Choose it again.`, "error");

        return;
      }

      await this.saveHandBack({ item, file, directory });
    } catch (error) {
      this.appendLog(`Could not add ${file.name}: ${toError(error).message}`, "error");
    }
  }

  private async saveHandBack(handBack: PendingHandBack): Promise<void> {
    const { item, file, directory } = handBack;

    try {
      const saved = await saveHandedBackFile({
        item,
        file,
        rootDirectory: directory,
        settings: this.state.settings,
      });

      const response = await sendPanelRequest({
        type: HAND_BACK_GATHER_FILE_REQUEST,
        target: "background",
        runId: item.runId,
        fileName: item.fileName,
        savedFileName: saved.fileName,
      });

      // A recorded file shows up in the run's own log once the queue updates.
      if (response.outcome === "not-listed") {
        this.appendLog(
          `Saved ${saved.fileName}. Its run no longer lists it as blocked.`,
          "success",
        );
      } else if (response.outcome === "failed") {
        this.appendLog(
          `Saved ${saved.fileName}, but could not record it: ${response.message}`,
          "error",
        );
      }
    } catch (error) {
      this.appendLog(`Could not add ${file.name}: ${toError(error).message}`, "error");
    }
  }

  private async restoreSavedDirectoryHandle(): Promise<void> {
    const token = ++this.folderRestoreToken;
    this.state.directoryHandle = null;
    this.state.folderProblem = null;

    const scope = this.getFolderScope();

    if (!scope) {
      return;
    }

    try {
      const directoryHandle = await loadDirectoryHandle(scope, this.state.profiles.activeProfileId);

      if (token === this.folderRestoreToken) {
        this.state.directoryHandle = directoryHandle;
      }
    } catch (error) {
      if (token === this.folderRestoreToken) {
        this.state.folderProblem = `Could not open the remembered folder: ${toError(error).message}`;
      }
    }
  }

  /** The remembered folder the active tab writes to; null without a site in per-site mode. */
  private getFolderScope() {
    return folderScope(this.state.siteKey, this.state.settings.useGlobalFolder);
  }

  /** Where a remembered folder applies, naming the profile once there is more than one. */
  private getScopeLabel(): string {
    const scope = this.state.settings.useGlobalFolder ? "all sites" : "this site";
    const { profiles } = this.state;
    const profileName = getDistinguishingProfileName(profiles, profiles.activeProfileId);

    return profileName ? `${scope} in "${profileName}"` : scope;
  }

  private async setDirectoryHandle(directoryHandle: FileSystemDirectoryHandle): Promise<void> {
    this.state.directoryHandle = directoryHandle;
    this.state.folderProblem = null;

    const scope = this.getFolderScope();

    try {
      if (!scope) {
        throw new Error("Open a supported page to remember a folder for its site.");
      }

      await saveDirectoryHandle(scope, directoryHandle, this.state.profiles.activeProfileId);
    } catch (error) {
      this.state.folderProblem = `Could not remember this folder: ${toError(error).message}`;
    }
  }

  private isSupportedTab(): boolean {
    return this.state.siteKey !== null;
  }

  private syncPanelActions(): void {
    const hasActiveJob = Boolean(this.state.activeRunId);

    const runInFlight =
      hasActiveJob &&
      (this.state.status === "collecting" ||
        this.state.status === "queued" ||
        this.state.status === "downloading");

    const supported = this.isSupportedTab();
    const hasFolder = Boolean(this.state.directoryHandle);

    syncActions(this.elements, {
      canDownload: supported && hasFolder && !this.state.running,
      running: this.state.running,
      canCancel: hasActiveJob,
      canRetry: this.retryTarget !== null,
      hasErrors: this.getErrorReportRun() !== null,
    });
    // A page that finished quickly leaves the queue count unchanged, so the button itself says
    // whether this page is already queued or saved.
    const pageStatus = getGatherQueuePageStatus(this.queue, this.state.activeTab?.url);

    this.elements.downloadButton.textContent = !supported
      ? "Not a supported page"
      : !hasFolder
        ? "Choose a folder to download"
        : pageStatus === "queued"
          ? "Already in the queue"
          : pageStatus === "gathered"
            ? "Already downloaded"
            : runInFlight
              ? "Add to queue"
              : "Download";
    this.elements.downloadButton.title = supported ? "" : SUPPORTED_PAGES_HINT;

    if (pageStatus) {
      this.elements.downloadButton.dataset.pageStatus = pageStatus;
    } else {
      delete this.elements.downloadButton.dataset.pageStatus;
    }

    // A page with nothing to download has no use for a profile, unless there are some to switch.
    this.elements.profileLine.hidden = !supported && this.state.profiles.profiles.length < 2;
    renderProfiles(this.elements, this.state.profiles, this.state.running);
    renderFolder(
      this.elements,
      this.getFolderScope()
        ? {
            scopeLabel: this.getScopeLabel(),
            folderName: this.state.directoryHandle?.name ?? null,
            behavior: describeSaveBehavior(this.state.siteKey, this.state.settings),
            problem: this.state.folderProblem,
          }
        : null,
    );
    renderArchive(this.elements, {
      connected: this.state.paneView !== null,
      canSend: /^https?:/.test(this.state.activeTab?.url ?? ""),
      status: this.getArchiveStatus(),
    });
  }

  private applyGatherRun(run: GatherRunState): void {
    const justCompleted = run.phase === "complete" && this.state.activeRunId === run.id;
    this.state.activeRunId = isTerminalGatherRunPhase(run.phase) ? null : run.id;

    this.state.status = PANEL_STATUS_BY_PHASE[run.phase];
    setRunStatus(this.elements, this.state.status);
    setProgress(
      this.elements,
      run.progress.completed,
      run.progress.total || 1,
      run.progress.message,
    );

    setDestinationPreview(this.elements, run.destinationPreview ?? "");

    if (this.viewedRunId === null) {
      showRunLog(this.elements, run.id, run.log);
    }

    if (justCompleted) {
      flashDownloadComplete(this.elements);
    }

    this.syncPanelActions();
  }

  private applyGatherQueue(queue: GatherQueueState): void {
    this.queue = queue;
    const displayed = getGatherQueueDisplayRun(queue);
    const latest = getLatestGatherQueueResult(queue);
    const retryable = getRetryableGatherQueueResult(queue);
    const batch = getGatherQueueBatch(queue);
    const batchRuns = displayed ? [displayed, ...batch.recent] : batch.recent;
    const viewed = batchRuns.find((run) => run.id === this.viewedRunId) ?? null;

    // A run that left the batch can no longer be picked, so the log goes back to the current one.
    this.viewedRunId = viewed?.id ?? null;

    if (displayed) {
      this.applyGatherRun(displayed);
    } else if (latest) {
      this.applyGatherRun(latest);
    }

    if (viewed) {
      showRunLog(this.elements, viewed.id, viewed.log);
    }

    setQueuedCount(this.elements, displayed?.queuedCount ?? 0);
    renderBatch(
      this.elements,
      batchRuns.length > 1
        ? {
            runs: batchRuns,
            selectedRunId: viewed?.id ?? batchRuns[0]?.id ?? null,
            pages: batch.pages,
            saved: batch.saved,
            skipped: batch.skipped,
            failed: batch.failed,
          }
        : null,
    );

    this.handBackItems = getGatherQueueHandBackItems(queue);
    renderHandBack(this.elements, this.handBackItems);

    const pending = this.pendingHandBack;

    if (pending && !this.handBackItems.some((item) => isSameHandBackItem(item, pending.item))) {
      this.pendingHandBack = null;
    }

    this.retryTarget = retryable ? { runId: retryable.id, siteKey: retryable.siteKey } : null;

    this.syncPanelActions();
  }

  /**
   * The finished run Copy errors describes: the one picked in the batch list, else the newest
   * finished run, even while the log follows a job still running. A run you cancelled has nothing
   * to report. Retry may target an older run than this one.
   */
  private getErrorReportRun(): GatherRunState | null {
    const viewed = this.queue.results.find((result) => result.id === this.viewedRunId);
    const run = viewed ?? getLatestGatherQueueResult(this.queue);

    if (!run || run.phase === "cancelled") {
      return null;
    }

    return run.failedItems.length > 0 || run.error ? run : null;
  }

  /** Picking the newest run, or the one already shown, returns the log to following the queue. */
  private handleViewRun(runId: string): void {
    const current = getGatherQueueDisplayRun(this.queue) ?? getLatestGatherQueueResult(this.queue);
    this.viewedRunId = runId === current?.id || runId === this.viewedRunId ? null : runId;
    this.applyGatherQueue(this.queue);
  }

  /** Panel messages are shown in the log but never stored; a run's own log is in the queue. */
  private appendLog(message: string, tone?: LogTone): void {
    addLog(this.elements, message, tone);
  }
}

function isSameHandBackItem(left: HandBackItem, right: HandBackItem): boolean {
  return left.runId === right.runId && left.fileName === right.fileName;
}

function buildErrorReport(run: GatherRunState): string {
  const lines = [
    "Gather Box error report",
    `Generated: ${new Date().toISOString()}`,
    `Run finished: ${new Date(run.updatedAt).toISOString()}`,
    `Site: ${run.siteKey}`,
    `Page: ${run.tabUrl}`,
    `Destination: ${run.destinationPreview ?? "unknown"}`,
    ...(run.error ? [`Error: ${run.error}`] : []),
    "",
    ...run.failedItems.map((item) => {
      const url = item.originalUrl ? `\n  URL: ${item.originalUrl}` : "";

      return `- ${item.fileName}: ${item.reason}${url}`;
    }),
  ];

  return lines.join("\n");
}
