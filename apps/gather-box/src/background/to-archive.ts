import * as z from "zod/mini";
import { PANE_VIEW_OUTBOX_KEY } from "../shared/constants";
import { toError } from "../shared/errors";
import type { GatherRunState, RunLogEntry } from "../shared/gather-run";
import {
  ARCHIVED_LOG_MESSAGE,
  loadPaneViewConnection,
  type PaneViewConnection,
  RefusedLinkError,
  sendLink,
} from "../shared/pane-view";
import { createSerialQueue } from "../shared/serial-queue";

/** A downloaded page Pane View has not been told about yet. */
const OutboxEntrySchema = z.object({ runId: z.string(), url: z.string() });

type OutboxEntry = z.infer<typeof OutboxEntrySchema>;

const OutboxSchema = z.catch(z.array(OutboxEntrySchema), []);

/** Past this many pages the oldest are dropped, so a server that is gone cannot fill storage. */
const MAX_OUTBOX_LENGTH = 500;

export interface ToArchiveDependencies {
  loadConnection(): Promise<PaneViewConnection | null>;
  loadOutbox(): Promise<OutboxEntry[]>;
  saveOutbox(entries: OutboxEntry[]): Promise<void>;
  markArchived(connection: PaneViewConnection, url: string): Promise<void>;
  /** Adds a line to a finished run's log; the run may be gone by now. */
  log(runId: string, entry: RunLogEntry): Promise<void>;
}

/**
 * Marks each downloaded page archived in Pane View. A page is written down before it is sent, so
 * one that Pane View could not take, or that a stopped service worker cut off, goes out with the
 * next flush.
 */
export class ToArchive {
  private readonly exclusive = createSerialQueue();

  constructor(private readonly dependencies: ToArchiveDependencies) {}

  async markDownloaded(run: Pick<GatherRunState, "id" | "tabUrl">): Promise<void> {
    if (!(await this.dependencies.loadConnection())) {
      return;
    }

    await this.exclusive(async () => {
      const waiting = await this.dependencies.loadOutbox();

      await this.dependencies.saveOutbox(
        [...waiting, { runId: run.id, url: run.tabUrl }].slice(-MAX_OUTBOX_LENGTH),
      );
    });

    const error = await this.flush();

    if (error) {
      await this.dependencies.log(run.id, {
        message: `Not marked archived yet: ${error.message} Gather Box will try again.`,
        tone: "error",
      });
    }
  }

  /** Sends everything waiting, oldest first; stops at, and returns, the first failure to send. */
  flush(): Promise<Error | null> {
    return this.exclusive(async () => {
      const connection = await this.dependencies.loadConnection();
      let waiting = connection ? await this.dependencies.loadOutbox() : [];

      for (let next = waiting[0]; connection && next; next = waiting[0]) {
        let entry: RunLogEntry = { message: ARCHIVED_LOG_MESSAGE, tone: "success" };

        try {
          await this.dependencies.markArchived(connection, next.url);
        } catch (error) {
          if (!(error instanceof RefusedLinkError)) {
            return toError(error);
          }

          entry = { message: error.message, tone: "error" };
        }

        waiting = waiting.slice(1);
        await this.dependencies.saveOutbox(waiting);
        await this.dependencies.log(next.runId, entry);
      }

      return null;
    });
  }

  /** Drops what was waiting for a server you disconnected. */
  forget(): Promise<void> {
    return this.exclusive(() => this.dependencies.saveOutbox([]));
  }
}

export function createChromeToArchiveDependencies(
  log: ToArchiveDependencies["log"],
): ToArchiveDependencies {
  return {
    loadConnection: loadPaneViewConnection,
    loadOutbox: async () => {
      const stored = await chrome.storage.local.get(PANE_VIEW_OUTBOX_KEY);

      return OutboxSchema.parse(stored[PANE_VIEW_OUTBOX_KEY]);
    },
    saveOutbox: (entries) => chrome.storage.local.set({ [PANE_VIEW_OUTBOX_KEY]: entries }),
    markArchived: async (connection, url) => {
      await sendLink(connection, url, "archive");
    },
    log,
  };
}
