import { describe, expect, it, vi } from "vitest";
import { buildApp } from "../../src/app";
import { createLogger } from "../../src/lib/logger";
import {
  MESSAGE_MAX,
  SupportRequest,
  type SupportDeps,
  type SupportItem,
  type SupportStore,
} from "../../src/modules/support/routes";

function fakeStore(): SupportStore & { created: unknown[]; statuses: Map<string, string> } {
  const created: unknown[] = [];
  const statuses = new Map<string, string>([["0b8f3c1e-2f4a-4d5e-9a1b-1234567890ab", "new"]]);
  return {
    created,
    statuses,
    create: vi.fn(async (userId: string, req: unknown) => {
      created.push({ userId, req });
      return { id: "id-1" };
    }),
    list: vi.fn(async (): Promise<SupportItem[]> => [
      {
        id: "0b8f3c1e-2f4a-4d5e-9a1b-1234567890ab",
        at: "2026-12-12T10:00:00.000Z",
        email: "user@example.com",
        type: "problem",
        status: "new",
        message: "Mic stops after 2 seconds",
        appVersion: "0.1.0",
        platform: "android",
        osVersion: "Android 16",
        device: "vivo V2420",
        lastProblem: "12 Dec 10:00:00  mic: busy",
      },
    ]),
    setStatus: vi.fn(async (id: string, status: string) => {
      if (!statuses.has(id)) return false;
      statuses.set(id, status);
      return true;
    }),
  };
}

function makeApp(store: SupportStore, limit?: SupportDeps["limit"]) {
  return buildApp({
    logger: createLogger({ level: "silent" }),
    auth: {
      verify: async (t) => ({ sub: t, email: `${t}@example.com`, emailVerified: true }),
      resolveUser: async (id) => ({
        id: `u-${id.sub}`,
        authProviderId: id.sub,
        email: id.email,
        planId: "free",
        status: "active",
      }),
    },
    support: {
      store,
      adminEmails: ["Owner@Example.com"],
      limit: limit ?? (async () => ({ allowed: true, retryAfterMs: 0 })),
    },
  });
}

const valid = {
  type: "problem",
  message: "The mic stops after two seconds.\nOn WhatsApp only.",
  appVersion: "0.1.0",
  platform: "android",
  osVersion: "Android 16",
  device: "vivo V2420",
  lastProblem: "12 Dec 10:00:00  mic: busy",
};

const send = (app: ReturnType<typeof makeApp>, who: string | null, payload: unknown) =>
  app.inject({
    method: "POST",
    url: "/v1/support",
    headers: who ? { authorization: `Bearer ${who}` } : {},
    payload: payload as Record<string, unknown>,
  });

describe("SupportRequest", () => {
  it("accepts a problem report with device details", () => {
    expect(SupportRequest.parse(valid).message).toContain("\n");
  });

  it("trims the message and rejects an empty one", () => {
    expect(SupportRequest.safeParse({ ...valid, message: "   " }).success).toBe(false);
  });

  it(`rejects messages over ${MESSAGE_MAX} characters`, () => {
    const long = { ...valid, message: "a".repeat(MESSAGE_MAX + 1) };
    expect(SupportRequest.safeParse(long).success).toBe(false);
    expect(SupportRequest.safeParse({ ...valid, message: "a".repeat(MESSAGE_MAX) }).success).toBe(
      true,
    );
  });

  it("rejects unknown types, platforms and fields", () => {
    expect(SupportRequest.safeParse({ ...valid, type: "bug" }).success).toBe(false);
    expect(SupportRequest.safeParse({ ...valid, platform: "ios" }).success).toBe(false);
    expect(SupportRequest.safeParse({ ...valid, transcript: "hi" }).success).toBe(false);
  });

  it("rejects control characters in the device lines and odd versions", () => {
    expect(SupportRequest.safeParse({ ...valid, device: "vivo\u0000" }).success).toBe(false);
    expect(SupportRequest.safeParse({ ...valid, appVersion: "1.0 beta" }).success).toBe(false);
    expect(SupportRequest.safeParse({ ...valid, lastProblem: "x".repeat(301) }).success).toBe(
      false,
    );
  });
});

describe("POST /v1/support", () => {
  it("requires a sign-in", async () => {
    const res = await send(makeApp(fakeStore()), null, valid);
    expect(res.statusCode).toBe(401);
  });

  it("stores the message for the signed-in user", async () => {
    const store = fakeStore();
    const res = await send(makeApp(store), "alice", valid);
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ id: "id-1" });
    expect(store.created).toEqual([
      {
        userId: "u-alice",
        req: expect.objectContaining({ type: "problem", device: "vivo V2420" }),
      },
    ]);
  });

  it("answers 400 without echoing the message on bad input", async () => {
    const store = fakeStore();
    const res = await send(makeApp(store), "alice", { ...valid, message: "" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_FAILED");
    expect(store.created).toEqual([]);
  });

  it("answers 429 with retry-after when the user is over the limit", async () => {
    const store = fakeStore();
    const limit = vi.fn(async () => ({ allowed: false, retryAfterMs: 20_000 }));
    const res = await send(makeApp(store, limit), "alice", valid);
    expect(res.statusCode).toBe(429);
    expect(res.headers["retry-after"]).toBe("20");
    expect(limit).toHaveBeenCalledWith("u-alice", expect.any(Number));
    expect(store.created).toEqual([]);
  });
});

describe("admin support routes", () => {
  it("lists messages for admins only", async () => {
    const store = fakeStore();
    const app = makeApp(store);
    const denied = await app.inject({
      method: "GET",
      url: "/v1/admin/support",
      headers: { authorization: "Bearer alice" },
    });
    expect(denied.statusCode).toBe(403);

    const ok = await app.inject({
      method: "GET",
      url: "/v1/admin/support?type=problem&status=new",
      headers: { authorization: "Bearer owner" },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.headers["cache-control"]).toBe("no-store");
    expect(ok.json().messages[0].email).toBe("user@example.com");
    expect(store.list).toHaveBeenCalledWith({ type: "problem", status: "new" }, 500);
  });

  it("rejects unknown filters", async () => {
    const res = await makeApp(fakeStore()).inject({
      method: "GET",
      url: "/v1/admin/support?status=open",
      headers: { authorization: "Bearer owner" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("updates a message's status", async () => {
    const store = fakeStore();
    const app = makeApp(store);
    const id = "0b8f3c1e-2f4a-4d5e-9a1b-1234567890ab";
    const patch = (who: string, url: string, status: string) =>
      app.inject({
        method: "PATCH",
        url,
        headers: { authorization: `Bearer ${who}` },
        payload: { status },
      });

    expect((await patch("alice", `/v1/admin/support/${id}`, "done")).statusCode).toBe(403);
    expect((await patch("owner", `/v1/admin/support/${id}`, "done")).statusCode).toBe(204);
    expect(store.statuses.get(id)).toBe("done");
    expect((await patch("owner", `/v1/admin/support/${id}`, "closed")).statusCode).toBe(400);
    expect((await patch("owner", "/v1/admin/support/not-a-uuid", "seen")).statusCode).toBe(404);
    const missing = "11111111-2222-4333-8444-555555555555";
    expect((await patch("owner", `/v1/admin/support/${missing}`, "seen")).statusCode).toBe(404);
  });
});
