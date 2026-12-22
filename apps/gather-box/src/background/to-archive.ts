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
import { getSourcePolicy } from "../shared/source-policies";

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
 * one that Pane View could not take, or whose sending was cut off, goes out with the next flush.
 * That holds across disconnecting, which is how a refused token or a wrong address is corrected.
 */
export class ToArchive {
  /** Every change to the stored outbox runs here. Never held while waiting for Pane View. */
  private readonly exclusive = createSerialQueue();
  /** One flush at a time, so no page is sent twice. */
  private readonly sending = createSerialQueue();

  constructor(private readonly dependencies: ToArchiveDependencies) {}

  async markDownloaded(
    run: Pick<GatherRunState, "id" | "incomplete" | "siteKey" | "tabUrl">,
  ): Promise<void> {
    if (!(await this.dependencies.loadConnection())) {
      return;
    }

    if (run.incomplete) {
      await this.dependencies.log(run.id, {
        message: "Not marked archived: the page may have more files.",
        tone: "error",
      });

      return;
    }

    const url = getSourcePolicy(run.siteKey).downloadedPageUrl?.(run.tabUrl) ?? run.tabUrl;

    await this.exclusive(async () => {
      const waiting = await this.dependencies.loadOutbox();

      await this.dependencies.saveOutbox(
        [...waiting, { runId: run.id, url }].slice(-MAX_OUTBOX_LENGTH),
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
    return this.sending(async () => {
      while (true) {
        const connection = await this.dependencies.loadConnection();
        const [next] = connection ? await this.dependencies.loadOutbox() : [];

        if (!connection || !next) {
          return null;
        }

        let entry: RunLogEntry = { message: ARCHIVED_LOG_MESSAGE, tone: "success" };

        try {
          await this.dependencies.markArchived(connection, next.url);
        } catch (error) {
          if (!(error instanceof RefusedLinkError)) {
            return toError(error);
          }

          entry = { message: error.message, tone: "error" };
        }

        await this.exclusive(async () => {
          const waiting = await this.dependencies.loadOutbox();
          await this.dependencies.saveOutbox(waiting.filter(({ runId }) => runId !== next.runId));
        });
        await this.dependencies.log(next.runId, entry);
      }
    });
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
