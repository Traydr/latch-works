import { describe, expect, it } from "vitest";
import { type PaneViewConnection, RefusedLinkError } from "../shared/pane-view";
import { ToArchive, type ToArchiveDependencies } from "./to-archive";

describe("pages downloaded while Pane View is connected", () => {
  it("are marked archived, and their runs say so", async () => {
    const pane = createPaneView();

    await pane.toArchive.markDownloaded({ id: "one", tabUrl: "https://x.com/a/status/1" });

    expect(pane.archived).toEqual(["https://x.com/a/status/1"]);
    expect(pane.logs).toEqual(["one: Archived in Pane View."]);
  });

  it("wait while Pane View is unreachable, and go out in order with the next one", async () => {
    const pane = createPaneView();
    pane.fail = () => new Error("Could not reach Pane View.");
    await pane.toArchive.markDownloaded({ id: "one", tabUrl: "https://x.com/a/status/1" });

    expect(pane.logs).toEqual([
      "one: Not marked archived yet: Could not reach Pane View. Gather Box will try again.",
    ]);

    pane.fail = () => null;
    await pane.toArchive.markDownloaded({ id: "two", tabUrl: "https://x.com/a/status/2" });

    expect(pane.archived).toEqual(["https://x.com/a/status/1", "https://x.com/a/status/2"]);
    expect(pane.logs.slice(1)).toEqual([
      "one: Archived in Pane View.",
      "two: Archived in Pane View.",
    ]);
  });

  it("do not hold up the others when Pane View refuses one", async () => {
    const pane = createPaneView();
    pane.fail = (url) => (url.endsWith("/1") ? new RefusedLinkError() : null);

    await pane.toArchive.markDownloaded({ id: "one", tabUrl: "https://x.com/a/status/1" });
    await pane.toArchive.markDownloaded({ id: "two", tabUrl: "https://x.com/a/status/2" });

    expect(pane.archived).toEqual(["https://x.com/a/status/2"]);
    expect(pane.logs[0]).toBe("one: Pane View can't store this link.");
  });

  it("are not kept without a connection", async () => {
    const pane = createPaneView();
    pane.connection = null;
    await pane.toArchive.markDownloaded({ id: "one", tabUrl: "https://x.com/a/status/1" });

    pane.connection = { token: "token", url: "https://pane.example" };
    await pane.toArchive.flush();

    expect(pane.archived).toEqual([]);
  });
});

interface FakePaneView {
  archived: string[];
  connection: PaneViewConnection | null;
  /** What Pane View answers for a page instead of taking it. */
  fail(url: string): Error | null;
  logs: string[];
}

function createPaneView() {
  let outbox: Awaited<ReturnType<ToArchiveDependencies["loadOutbox"]>> = [];

  const pane: FakePaneView = {
    archived: [],
    connection: { token: "token", url: "https://pane.example" },
    fail: () => null,
    logs: [],
  };

  const toArchive = new ToArchive({
    loadConnection: async () => pane.connection,
    loadOutbox: async () => structuredClone(outbox),
    saveOutbox: async (entries) => {
      outbox = structuredClone(entries);
    },
    markArchived: async (_connection, url) => {
      const error = pane.fail(url);

      if (error) throw error;

      pane.archived.push(url);
    },
    log: async (runId, entry) => {
      pane.logs.push(`${runId}: ${entry.message}`);
    },
  });

  return Object.assign(pane, { toArchive });
}
