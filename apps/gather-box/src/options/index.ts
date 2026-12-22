import * as z from "zod/mini";
import { COMMANDS, DOWNLOAD_CONCURRENCY } from "../shared/constants";
import { toError } from "../shared/errors";
import { requireElement } from "../shared/require-element";
import {
  type CredentialsChoice,
  CredentialsChoiceSchema,
  CredentialsModeSchema,
  DEFAULT_SETTINGS,
  type GatherBoxSettings,
  loadSettings,
  saveSettings,
} from "../shared/settings";
import { getGatherSource, LISTED_GATHER_SOURCES, type SiteKey } from "../shared/source-catalog";
import { initPaneViewForm } from "./pane-view-form";
import { initProfileEditor } from "./profile-editor";

interface SettingsFormElements {
  form: HTMLFormElement;
  downloadConcurrency: HTMLInputElement;
  useGlobalFolder: HTMLInputElement;
  mediaCompatibilityMode: HTMLInputElement;
  xPostFolders: HTMLInputElement;
  verboseLogging: HTMLInputElement;
  pageShortcutsEnabled: HTMLInputElement;
  toggleCommandShortcut: HTMLElement;
  downloadCommandShortcut: HTMLElement;
  credentialsMode: HTMLSelectElement;
  perSiteCredentials: HTMLElement;
  saveStatus: HTMLElement;
}

document.addEventListener("DOMContentLoaded", () => {
  void init();
  void initProfileEditor(document);
  void initPaneViewForm(document);
});

async function init(): Promise<void> {
  const elements = getFormElements();
  const settings = await loadSettings();

  renderPerSiteCredentials(elements.perSiteCredentials, settings);
  applySettingsToForm(elements, settings);
  await renderCommandShortcuts(elements);

  elements.form.addEventListener("submit", (event) => event.preventDefault());

  let { downloadConcurrency } = settings;

  // Every change saves itself, so only a failure has something to say.
  elements.form.addEventListener("change", () => {
    downloadConcurrency = settleConcurrency(elements.downloadConcurrency, downloadConcurrency);
    elements.perSiteCredentials.hidden = elements.credentialsMode.value !== "perSite";

    handleSave(elements, downloadConcurrency).then(
      () => {
        elements.saveStatus.textContent = "";
      },
      (error) => {
        elements.saveStatus.textContent = `Could not save: ${toError(error).message}`;
      },
    );
  });

  // A page cannot link to Chrome's own pages, but an extension can open them.
  requireElement(document, "changeShortcuts", HTMLButtonElement).addEventListener("click", () => {
    void chrome.tabs.create({ url: "chrome://extensions/shortcuts" });
  });
}

function getFormElements(): SettingsFormElements {
  return {
    form: requireElement(document, "settingsForm", HTMLFormElement),
    downloadConcurrency: requireElement(document, "downloadConcurrency", HTMLInputElement),
    useGlobalFolder: requireElement(document, "useGlobalFolder", HTMLInputElement),
    mediaCompatibilityMode: requireElement(document, "mediaCompatibilityMode", HTMLInputElement),
    xPostFolders: requireElement(document, "xPostFolders", HTMLInputElement),
    verboseLogging: requireElement(document, "verboseLogging", HTMLInputElement),
    pageShortcutsEnabled: requireElement(document, "pageShortcutsEnabled", HTMLInputElement),
    toggleCommandShortcut: requireElement(document, "toggleCommandShortcut", HTMLElement),
    downloadCommandShortcut: requireElement(document, "downloadCommandShortcut", HTMLElement),
    credentialsMode: requireElement(document, "credentialsMode", HTMLSelectElement),
    perSiteCredentials: requireElement(document, "perSiteCredentials", HTMLElement),
    saveStatus: requireElement(document, "saveStatus", HTMLElement),
  };
}

async function renderCommandShortcuts(elements: SettingsFormElements): Promise<void> {
  const commands = await chrome.commands.getAll();
  const shortcuts = new Map(commands.map((command) => [command.name, command.shortcut]));
  elements.toggleCommandShortcut.textContent = shortcuts.get(COMMANDS.toggle) || "Not set";
  elements.downloadCommandShortcut.textContent = shortcuts.get(COMMANDS.download) || "Not set";
}

function renderPerSiteCredentials(container: HTMLElement, settings: GatherBoxSettings): void {
  container.replaceChildren();

  for (const site of LISTED_GATHER_SOURCES) {
    const row = document.createElement("div");
    row.className = "row";

    const label = document.createElement("label");
    label.textContent = site.label;
    label.htmlFor = `credentials-${site.key}`;

    const select = document.createElement("select");
    select.className = "select";
    select.id = `credentials-${site.key}`;
    select.dataset.siteKey = site.key;
    select.innerHTML = `
      <option value="default">Site default</option>
      <option value="include">Always</option>
      <option value="omit">Never</option>
    `;

    const current = settings.credentialsPerSite[site.key];
    select.value = current ?? "default";

    row.append(label, select);
    container.appendChild(row);
  }
}

function applySettingsToForm(elements: SettingsFormElements, settings: GatherBoxSettings): void {
  elements.downloadConcurrency.min = String(DOWNLOAD_CONCURRENCY.min);
  elements.downloadConcurrency.max = String(DOWNLOAD_CONCURRENCY.max);
  elements.downloadConcurrency.value = String(settings.downloadConcurrency);
  elements.mediaCompatibilityMode.checked = settings.mediaCompatibilityMode;
  elements.xPostFolders.checked = settings.xPostFolders;
  elements.verboseLogging.checked = settings.verboseLogging;
  elements.pageShortcutsEnabled.checked = settings.pageShortcutsEnabled;
  elements.credentialsMode.value = settings.credentialsMode;
  elements.perSiteCredentials.hidden = settings.credentialsMode !== "perSite";
  elements.useGlobalFolder.checked = settings.useGlobalFolder;
}

/** The number to save, also put in the field: in range, or the last one if it was cleared. */
function settleConcurrency(field: HTMLInputElement, last: number): number {
  const typed = field.valueAsNumber;

  const settled = Number.isNaN(typed)
    ? last
    : Math.min(DOWNLOAD_CONCURRENCY.max, Math.max(DOWNLOAD_CONCURRENCY.min, Math.round(typed)));

  field.value = String(settled);

  return settled;
}

async function handleSave(
  elements: SettingsFormElements,
  downloadConcurrency: number,
): Promise<void> {
  const settings: GatherBoxSettings = {
    downloadConcurrency,
    mediaCompatibilityMode: elements.mediaCompatibilityMode.checked,
    verboseLogging: elements.verboseLogging.checked,
    pageShortcutsEnabled: elements.pageShortcutsEnabled.checked,
    useGlobalFolder: elements.useGlobalFolder.checked,
    xPostFolders: elements.xPostFolders.checked,
    credentialsMode: z
      .catch(CredentialsModeSchema, DEFAULT_SETTINGS.credentialsMode)
      .parse(elements.credentialsMode.value),
    credentialsPerSite: readPerSiteCredentials(elements.perSiteCredentials),
  };

  await saveSettings(settings);
}

function readPerSiteCredentials(container: HTMLElement) {
  const result: Partial<Record<SiteKey, CredentialsChoice>> = {};

  for (const select of container.querySelectorAll<HTMLSelectElement>("select[data-site-key]")) {
    const source = getGatherSource(select.dataset.siteKey ?? "");
    const choice = CredentialsChoiceSchema.safeParse(select.value);

    if (source && choice.success) {
      result[source.key] = choice.data;
    }
  }

  return result;
}
