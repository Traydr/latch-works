import { toError } from "../shared/errors";
import {
  checkPaneView,
  forgetPaneViewConnection,
  loadPaneViewConnection,
  paneViewPermissions,
  parsePaneViewUrl,
  savePaneViewConnection,
} from "../shared/pane-view";
import { requireElement } from "../shared/require-element";

/** Connects this browser to the Pane View whose To archive list it sends pages to. */
export async function initPaneViewForm(document: Document): Promise<void> {
  const form = requireElement(document, "paneViewForm", HTMLFormElement);
  const urlInput = requireElement(document, "paneViewUrl", HTMLInputElement);
  const tokenInput = requireElement(document, "paneViewToken", HTMLInputElement);
  const status = requireElement(document, "paneViewStatus", HTMLElement);
  const connectButton = requireElement(document, "paneViewConnect", HTMLButtonElement);
  const disconnectButton = requireElement(document, "paneViewDisconnect", HTMLButtonElement);

  const report = (message: string, failed = false) => {
    status.textContent = message;
    status.classList.toggle("status-error", failed);
  };

  const showConnected = (connected: boolean) => {
    urlInput.readOnly = connected;
    tokenInput.readOnly = connected;
    connectButton.hidden = connected;
    disconnectButton.hidden = !connected;
    report(connected ? "Connected" : "");
  };

  const connect = async () => {
    const url = parsePaneViewUrl(urlInput.value);
    const token = tokenInput.value.trim();

    if (!url || !token) {
      report(url ? "Enter a token." : "That isn't a web address.", true);

      return;
    }

    // Chrome only asks while the click that submitted the form is being handled, so nothing is
    // awaited before this.
    const granted = await chrome.permissions.request(paneViewPermissions(url));

    if (!granted) {
      report("Chrome needs your permission to reach that address.", true);

      return;
    }

    report("Connecting…");

    try {
      await checkPaneView({ token, url });
    } catch (error) {
      await releasePermissions(url);
      throw error;
    }

    await savePaneViewConnection({ token, url });
    urlInput.value = url;
    showConnected(true);
  };

  const disconnect = async () => {
    const connection = await loadPaneViewConnection();
    await forgetPaneViewConnection();
    tokenInput.value = "";
    showConnected(false);

    if (connection) {
      await releasePermissions(connection.url);
    }
  };

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    connectButton.disabled = true;

    connect()
      .catch((error) => report(toError(error).message, true))
      .finally(() => {
        connectButton.disabled = false;
      });
  });

  disconnectButton.addEventListener("click", () => {
    disconnect().catch((error) => report(toError(error).message, true));
  });

  const connection = await loadPaneViewConnection();

  if (connection) {
    urlInput.value = connection.url;
    tokenInput.value = connection.token;
    showConnected(true);
  }
}

/** Gives back what connecting asked for. Chrome refuses for a site Gather Box downloads from. */
async function releasePermissions(url: string): Promise<void> {
  await chrome.permissions.remove(paneViewPermissions(url)).catch(() => false);
}
