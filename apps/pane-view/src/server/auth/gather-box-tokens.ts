import { createHash, randomBytes } from "node:crypto";
import { desc, eq, sql } from "drizzle-orm";
import type {
  CreatedGatherBoxToken,
  GatherBoxToken,
} from "@/features/management/management-contract";
import { type Database, db } from "../db";
import { gatherBoxTokens } from "../db/schema";
import { readBearerToken } from "./api-token";

/**
 * Gather Box's own tokens. They open `/api/to-archive` and nothing else, so one kept in a browser
 * can't upload to the library or wipe it, as the sync token can.
 */

type GatherBoxTokenRow = typeof gatherBoxTokens.$inferSelect;

function toGatherBoxToken(row: GatherBoxTokenRow): GatherBoxToken {
  return {
    id: row.id,
    name: row.name,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  };
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function listGatherBoxTokens(database: Database = db): Promise<GatherBoxToken[]> {
  const rows = await database
    .select()
    .from(gatherBoxTokens)
    .orderBy(desc(gatherBoxTokens.createdAt));

  return rows.map(toGatherBoxToken);
}

/** Makes a token. Its text is in the answer and can't be read again. */
export async function createGatherBoxToken(
  name: string,
  database: Database = db,
): Promise<CreatedGatherBoxToken> {
  const token = `gbx_${randomBytes(32).toString("base64url")}`;

  const [row] = await database
    .insert(gatherBoxTokens)
    .values({ name, tokenHash: hashToken(token) })
    .returning();

  if (!row) throw new Error("The token was not created.");

  return { ...toGatherBoxToken(row), token };
}

export async function deleteGatherBoxToken(id: string, database: Database = db): Promise<void> {
  await database.delete(gatherBoxTokens).where(eq(gatherBoxTokens.id, id));
}

/** Null when the request carries a token that is still listed, whose last use it then records. */
export async function requireGatherBoxToken(
  request: Request,
  database: Database = db,
): Promise<Response | null> {
  const token = readBearerToken(request);

  const used = token
    ? await database
        .update(gatherBoxTokens)
        .set({ lastUsedAt: sql`now()` })
        .where(eq(gatherBoxTokens.tokenHash, hashToken(token)))
        .returning({ id: gatherBoxTokens.id })
    : [];

  return used.length > 0 ? null : new Response("Unauthorized", { status: 401 });
}
