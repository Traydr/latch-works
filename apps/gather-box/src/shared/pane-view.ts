import * as z from "zod/mini";
import { PANE_VIEW_KEY } from "./constants";

/**
 * The Pane View server whose To archive list this browser sends pages to. It is kept in local
 * storage, never in Chrome sync, so a token stays with the browser it was made for.
 */
export interface PaneViewConnection {
  /** Without a trailing slash. */
  url: string;
  token: string;
}

const PaneViewConnectionSchema = z.object({ url: z.string(), token: z.string() });

/** `queue` adds a page for later, `requeue` one already archived, `archive` marks it archived. */
export type SendLinkAction = "queue" | "requeue" | "archive";

/** What became of the page: new in the list, already waiting there, or archived. */
export type SentLink = "added" | "waiting" | "archived";

const SentLinkSchema = z.object({ kind: z.enum(["added", "waiting", "archived"]) });

/** The run-log line for a page marked archived, which the side panel also looks for. */
export const ARCHIVED_LOG_MESSAGE = "Archived in Pane View.";

const ConnectionCheckSchema = z.object({ ok: z.literal(true) });

const REQUEST_TIMEOUT_MS = 15_000;

/** Pane View answered, and will never take this page. Trying again later cannot help. */
export class RefusedLinkError extends Error {
  constructor() {
    super("Pane View can't store this link.");
    this.name = "RefusedLinkError";
  }
}

export async function loadPaneViewConnection(): Promise<PaneViewConnection | null> {
  const stored = await chrome.storage.local.get(PANE_VIEW_KEY);
  const connection = PaneViewConnectionSchema.safeParse(stored[PANE_VIEW_KEY]);

  return connection.success ? connection.data : null;
}

export async function savePaneViewConnection(connection: PaneViewConnection): Promise<void> {
  await chrome.storage.local.set({ [PANE_VIEW_KEY]: connection });
}

export async function forgetPaneViewConnection(): Promise<void> {
  await chrome.storage.local.remove(PANE_VIEW_KEY);
}

/** The server address as typed, with `https://` when no scheme was; null when it isn't one. */
export function parsePaneViewUrl(text: string): string | null {
  const typed = text.trim();
  const url = URL.parse(/^[a-z][a-z\d+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`);

  if (!typed || !url || (url.protocol !== "https:" && url.protocol !== "http:")) {
    return null;
  }

  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

/** What Chrome must grant: the server itself, and tab addresses on sites Gather Box can't gather. */
export function paneViewPermissions(url: string): chrome.permissions.Permissions {
  const { protocol, hostname } = new URL(url);

  // A match pattern has no port and covers every one.
  return { permissions: ["tabs"], origins: [`${protocol}//${hostname}/*`] };
}

/** Rejects, saying why, unless the address is a Pane View that takes the token. */
export async function checkPaneView(connection: PaneViewConnection): Promise<void> {
  const answer = ConnectionCheckSchema.safeParse(await request(connection));

  if (!answer.success) {
    throw notPaneView();
  }
}

export async function sendLink(
  connection: PaneViewConnection,
  url: string,
  action: SendLinkAction,
): Promise<SentLink> {
  const answer = SentLinkSchema.safeParse(await request(connection, { action, url }));

  if (!answer.success) {
    throw notPaneView();
  }

  return answer.data.kind;
}

/** Posts `body` when there is one; the parsed JSON answer, or an error that says what to fix. */
async function request(
  { token, url }: PaneViewConnection,
  body?: { action: SendLinkAction; url: string },
) {
  const response = await fetch(`${url}/api/to-archive`, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : null,
    cache: "no-store",
    credentials: "omit",
    // The token goes to the address you typed and nowhere else.
    redirect: "error",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  }).catch(() => {
    throw new Error("Could not reach Pane View.");
  });

  if (response.status === 401) {
    throw new Error("Pane View refused the token.");
  }

  if (response.status === 422 || response.status === 400) {
    throw new RefusedLinkError();
  }

  if (response.status === 404) {
    throw notPaneView();
  }

  if (!response.ok) {
    throw new Error(`Pane View answered with an error (HTTP ${response.status}).`);
  }

  return response.json().catch(() => null);
}

function notPaneView(): Error {
  return new Error("No Pane View with a To archive list at this address. It may need updating.");
}
