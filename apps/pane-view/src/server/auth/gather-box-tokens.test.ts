import { beforeEach, describe, expect, it } from "vitest";
import { gatherBoxTokens } from "../db/schema";
import { testDatabaseForSuite } from "../library/test-db";
import {
  createGatherBoxToken,
  deleteGatherBoxToken,
  listGatherBoxTokens,
  requireGatherBoxToken,
} from "./gather-box-tokens";

const testDatabase = testDatabaseForSuite();

beforeEach(async () => {
  await testDatabase().db.delete(gatherBoxTokens);
});

function requestWith(token: string | null): Request {
  return new Request("https://pane.example/api/to-archive", {
    headers: token === null ? {} : { Authorization: `Bearer ${token}` },
  });
}

async function statusFor(token: string | null): Promise<number> {
  const refusal = await requireGatherBoxToken(requestWith(token), testDatabase().db);

  return refusal?.status ?? 200;
}

describe("Gather Box tokens", () => {
  it("lets a listed token in, records its use, and refuses it once deleted", async () => {
    const { db } = testDatabase();
    const laptop = await createGatherBoxToken("Laptop", db);
    const desktop = await createGatherBoxToken("Desktop", db);

    expect(laptop.token).not.toBe(desktop.token);
    expect(await statusFor(laptop.token)).toBe(200);

    const lastUsed = new Map(
      (await listGatherBoxTokens(db)).map((token) => [token.name, token.lastUsedAt]),
    );

    expect(lastUsed.get("Laptop")).not.toBeNull();
    expect(lastUsed.get("Desktop")).toBeNull();

    await deleteGatherBoxToken(laptop.id, db);

    expect(await statusFor(laptop.token)).toBe(401);
    expect(await statusFor(desktop.token)).toBe(200);
  });

  it("refuses a request with no token or an unknown one", async () => {
    await createGatherBoxToken("Laptop", testDatabase().db);

    expect(await statusFor(null)).toBe(401);
    expect(await statusFor("gbx_unknown")).toBe(401);
  });

  it("stores no token text", async () => {
    const { db } = testDatabase();
    const { token } = await createGatherBoxToken("Laptop", db);

    expect(JSON.stringify(await db.select().from(gatherBoxTokens))).not.toContain(token);
  });
});
