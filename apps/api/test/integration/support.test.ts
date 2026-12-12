import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { supportMessages, users } from "../../src/lib/db/schema";
import { createDbSupportStore } from "../../src/modules/support/routes";
import { startPostgres, type PgFixture } from "./helpers";

let pg: PgFixture;

beforeAll(async () => {
  pg = await startPostgres();
}, 120_000);

afterAll(async () => {
  await pg?.stop();
});

const base = {
  message: "Hello",
  appVersion: "0.1.0",
  platform: "android" as const,
  osVersion: "Android 16",
  device: "vivo V2420",
};

describe("support messages (Postgres)", () => {
  it("stores, lists newest first with filters, updates status, and goes with the account", async () => {
    const db = pg.handle.db;
    const store = createDbSupportStore(db);
    const [a, b] = await db
      .insert(users)
      .values([
        { email: "a@x.com", authProviderId: "sa" },
        { email: "b@x.com", authProviderId: "sb" },
      ])
      .returning({ id: users.id });

    const first = await store.create(a!.id, {
      ...base,
      type: "problem",
      lastProblem: "mic: busy",
    });
    // A feature idea never keeps a last problem, even if one is sent.
    await store.create(b!.id, { ...base, type: "feature", lastProblem: "mic: busy" });

    const all = await store.list({}, 500);
    expect(all.map((m) => m.email)).toEqual(["b@x.com", "a@x.com"]);
    expect(all[0]).toMatchObject({ type: "feature", status: "new", lastProblem: null });
    expect(all[1]).toMatchObject({
      type: "problem",
      lastProblem: "mic: busy",
      device: "vivo V2420",
    });

    expect(await store.setStatus(first.id, "done")).toBe(true);
    expect(await store.setStatus("11111111-2222-4333-8444-555555555555", "seen")).toBe(false);
    expect((await store.list({ status: "done" }, 500)).map((m) => m.id)).toEqual([first.id]);
    expect((await store.list({ type: "feature" }, 500)).map((m) => m.email)).toEqual(["b@x.com"]);

    await db.delete(users).where(eq(users.id, a!.id));
    const left = await db.select().from(supportMessages);
    expect(left.map((m) => m.userId)).toEqual([b!.id]);
  });
});
