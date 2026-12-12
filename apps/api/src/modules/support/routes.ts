import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { Redis } from "ioredis";
import { z } from "zod";
import type { Db } from "../../lib/db/client";
import { supportMessages, users } from "../../lib/db/schema";
import { keys, TTL_SECONDS } from "../../lib/redis/keys";
import { ApiError } from "../../plugins/errors";
import { requireUser } from "../auth/plugin";
import { takeRateToken, type RateLimitResult } from "../limits/store";

/**
 * Support (the app's Profile → Support screen):
 *
 * - `POST /v1/support`: a signed-in user sends a problem report or a feature idea. Besides
 *   what they typed, it carries the details the form shows before sending: app version,
 *   platform, OS version, phone model and, for problems, the app's last recorded problem.
 * - `GET /v1/admin/support` and `PATCH /v1/admin/support/:id`: the admin page lists them
 *   and marks them seen or done. Admins are the ADMIN_EMAILS accounts, as for
 *   /v1/admin/prompts.
 *
 * Messages are deleted with the account (foreign key cascade). Never logged.
 */

export const SUPPORT_TYPES = ["problem", "feature"] as const;
export const SUPPORT_STATUSES = ["new", "seen", "done"] as const;
export const MESSAGE_MAX = 2000;

/** One short line, no control characters. */
const line = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(/^[^\p{Cc}]*$/u, "no control characters");

export const SupportRequest = z
  .object({
    type: z.enum(SUPPORT_TYPES),
    message: z
      .string()
      .trim()
      .min(1)
      .max(MESSAGE_MAX)
      // Newlines and tabs are fine in a message; other control characters aren't.
      .regex(/^(?:[^\p{Cc}]|[\n\t])*$/u, "no control characters"),
    appVersion: z.string().regex(/^[0-9A-Za-z.+-]{1,32}$/),
    platform: z.enum(["android", "windows", "web"]),
    osVersion: line(40).optional(),
    device: line(80).optional(),
    lastProblem: line(300).optional(),
  })
  .strict();
export type SupportRequest = z.infer<typeof SupportRequest>;

export const SupportFilter = z
  .object({
    type: z.enum(SUPPORT_TYPES).optional(),
    status: z.enum(SUPPORT_STATUSES).optional(),
  })
  .strict();
export type SupportFilter = z.infer<typeof SupportFilter>;

export const SupportStatusUpdate = z.object({ status: z.enum(SUPPORT_STATUSES) }).strict();

export interface SupportItem {
  id: string;
  at: string;
  email: string;
  type: (typeof SUPPORT_TYPES)[number];
  status: (typeof SUPPORT_STATUSES)[number];
  message: string;
  appVersion: string;
  platform: string;
  osVersion: string | null;
  device: string | null;
  lastProblem: string | null;
}

export interface SupportStore {
  create(userId: string, req: SupportRequest): Promise<{ id: string }>;
  /** Newest first, at most `limit`. */
  list(filter: SupportFilter, limit: number): Promise<SupportItem[]>;
  /** False when there is no such message. */
  setStatus(id: string, status: (typeof SUPPORT_STATUSES)[number]): Promise<boolean>;
}

export interface SupportDeps {
  store: SupportStore;
  /** Lower-case emails allowed to read and update messages. Empty = nobody. */
  adminEmails: readonly string[];
  /** One send by this user now: allowed, or how long to wait. */
  limit: (userId: string, nowMs: number) => Promise<RateLimitResult>;
}

/** Messages a user may send: 3 a minute (token bucket) and 20 a UTC day. */
export const SUPPORT_PER_MINUTE = 3;
export const SUPPORT_PER_DAY = 20;

export function createSupportLimiter(redis: Redis): SupportDeps["limit"] {
  return async (userId, nowMs) => {
    const minute = await takeRateToken(redis, userId, SUPPORT_PER_MINUTE, nowMs, keys.supportRate);
    if (!minute.allowed) return minute;
    const day = keys.supportDay(userId, new Date(nowMs));
    const [[, count]] = (await redis
      .multi()
      .incr(day)
      .expire(day, TTL_SECONDS.quotaDay)
      .exec()) as [[Error | null, number], [Error | null, number]];
    if (count > SUPPORT_PER_DAY) {
      const next = new Date(nowMs);
      next.setUTCHours(24, 0, 0, 0);
      return { allowed: false, retryAfterMs: next.getTime() - nowMs };
    }
    return { allowed: true, retryAfterMs: 0 };
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIST_LIMIT = 500;

export function createDbSupportStore(db: Db): SupportStore {
  return {
    async create(userId, r) {
      const [row] = await db
        .insert(supportMessages)
        .values({
          userId,
          type: r.type,
          message: r.message,
          appVersion: r.appVersion,
          platform: r.platform,
          osVersion: r.osVersion ?? null,
          device: r.device ?? null,
          lastProblem: r.type === "problem" ? (r.lastProblem ?? null) : null,
        })
        .returning({ id: supportMessages.id });
      return { id: row!.id };
    },
    async list(filter, limit) {
      const where: SQL[] = [];
      if (filter.type) where.push(eq(supportMessages.type, filter.type));
      if (filter.status) where.push(eq(supportMessages.status, filter.status));
      const rows = await db
        .select({
          id: supportMessages.id,
          createdAt: supportMessages.createdAt,
          email: users.email,
          type: supportMessages.type,
          status: supportMessages.status,
          message: supportMessages.message,
          appVersion: supportMessages.appVersion,
          platform: supportMessages.platform,
          osVersion: supportMessages.osVersion,
          device: supportMessages.device,
          lastProblem: supportMessages.lastProblem,
        })
        .from(supportMessages)
        .innerJoin(users, eq(users.id, supportMessages.userId))
        .where(where.length ? and(...where) : undefined)
        .orderBy(desc(supportMessages.createdAt))
        .limit(limit);
      return rows.map(({ createdAt, ...r }) => ({ ...r, at: createdAt.toISOString() }));
    },
    async setStatus(id, status) {
      const rows = await db
        .update(supportMessages)
        .set({ status, updatedAt: sql`now()` })
        .where(eq(supportMessages.id, id))
        .returning({ id: supportMessages.id });
      return rows.length > 0;
    },
  };
}

export function registerSupportRoutes(app: FastifyInstance, deps: SupportDeps): void {
  const admins = new Set(deps.adminEmails.map((e) => e.trim().toLowerCase()).filter(Boolean));
  const requireAdmin = (req: Parameters<typeof requireUser>[0]) => {
    const user = requireUser(req);
    if (!admins.has(user.email.toLowerCase())) {
      throw new ApiError("FORBIDDEN", "This account isn't an admin");
    }
  };

  app.post("/v1/support", { bodyLimit: 16 * 1024 }, async (req, reply) => {
    const user = requireUser(req);
    const body = SupportRequest.parse(req.body);
    const now = Date.now();
    const rate = await deps.limit(user.id, now);
    if (!rate.allowed) {
      reply.header("retry-after", Math.ceil(rate.retryAfterMs / 1000));
      throw new ApiError("RATE_LIMITED", "Too many messages; try again later", {
        resetAt: new Date(now + rate.retryAfterMs),
      });
    }
    const { id } = await deps.store.create(user.id, body);
    return reply.code(201).send({ id });
  });

  app.get("/v1/admin/support", async (req, reply) => {
    requireAdmin(req);
    const filter = SupportFilter.parse(req.query ?? {});
    void reply.header("cache-control", "no-store");
    return { messages: await deps.store.list(filter, LIST_LIMIT) };
  });

  app.patch<{ Params: { id: string } }>("/v1/admin/support/:id", async (req, reply) => {
    requireAdmin(req);
    const { status } = SupportStatusUpdate.parse(req.body);
    if (!UUID.test(req.params.id) || !(await deps.store.setStatus(req.params.id, status))) {
      throw new ApiError("NOT_FOUND", "No such message");
    }
    return reply.code(204).send();
  });
}
