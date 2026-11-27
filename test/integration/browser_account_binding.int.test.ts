import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/db/client.js", async () => {
  const h = await import("./harness.js");
  return { db: h.db, schema: h.schema };
});
vi.mock("../../src/lib/mailer.js", () => ({
  sendMail: vi.fn(async () => ({ ok: true })), isMailerEnabled: vi.fn(async () => false),
}));
vi.mock("../../src/lib/calendar_sync/queue.js", () => ({ requestCalendarSync: vi.fn(async () => undefined) }));
vi.mock("../../src/lib/apns.js", () => ({ pushEventChanged: vi.fn(async () => undefined) }));
vi.mock("../../src/lib/webhooks.js", () => ({
  dispatchWebhook: vi.fn(async () => undefined), eventToWebhookPayload: (event: unknown) => event,
}));

import type { FastifyInstance } from "fastify";
import {
  ensureSchema, resetDb, db, schema, pg, makeUser, makeCalendar,
  makeEvent, buildRoutedApp, loginAs,
} from "./harness.js";

process.env.PUBLIC_BASE_URL ??= "http://localhost:3000";
process.env.DATABASE_URL ??= "postgres://unused:unused@127.0.0.1:1/unused";
process.env.SESSION_SECRET ??= "0123456789abcdef0123456789abcdef0123456789";
const { eventRoutes } = await import("../../src/routes/events.js");
let app: FastifyInstance;

async function account(email: string) {
  const user = await makeUser(email);
  const calendar = await makeCalendar(user.id, email);
  const event = await makeEvent(calendar.id, email);
  return { user, calendar, event, cookie: await loginAs(app, user.id) };
}
let first: Awaited<ReturnType<typeof account>>;
let second: Awaited<ReturnType<typeof account>>;
const listUrl = "/api/events?from=2026-01-01T00%3A00%3A00Z&to=2026-01-31T23%3A59%3A59Z";

beforeAll(async () => {
  await ensureSchema();
  app = await buildRoutedApp(eventRoutes, { prefix: "/api" });
});
beforeEach(async () => {
  await resetDb();
  first = await account("first@example.test");
  second = await account("second@example.test");
});
afterAll(async () => { await app?.close(); await pg.close(); });

describe("browser account binding", () => {
  it.each([true, false])("matching account or legacy client can read its own events (header=%s)", async (bound) => {
    const res = await app.inject({
      url: listUrl,
      headers: { cookie: first.cookie, ...(bound ? { "x-bwc-account": first.user.id } : {}) },
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().events.map((event: { id: string }) => event.id)).toEqual([first.event.id]);
  });

  it("rejects an old tab's read after the browser session changes accounts", async () => {
    const res = await app.inject({
      url: listUrl, headers: { cookie: second.cookie, "x-bwc-account": first.user.id },
    });
    expect(res.statusCode).toBe(409);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.json()).toEqual({ error: "account_mismatch" });
    expect(res.body).not.toContain(second.event.id);
  });

  it.each(["POST", "PATCH", "DELETE"] as const)("rejects an old outbox's %s without changing either account", async (method) => {
    const before = await db.select().from(schema.events).orderBy(schema.events.id);
    const res = await app.inject({
      method,
      url: method === "POST" ? "/api/events" : `/api/events/${second.event.id}`,
      headers: { cookie: second.cookie, "x-bwc-account": first.user.id },
      ...(method === "DELETE" ? {} : { payload: method === "POST" ? {
        calendarId: second.calendar.id, summary: "Stale queued event",
        startsAt: "2026-01-04T09:00:00Z", endsAt: "2026-01-04T10:00:00Z",
      } : { summary: "Stale queued edit" } }),
    });
    expect(res.statusCode, res.body).toBe(409);
    expect(res.json()).toEqual({ error: "account_mismatch" });
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(await db.select().from(schema.events).orderBy(schema.events.id)).toEqual(before);
  });

  it("a supplied account id cannot impersonate another authenticated account", async () => {
    const res = await app.inject({
      url: `/api/events/${second.event.id}`,
      headers: { cookie: first.cookie, "x-bwc-account": second.user.id },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "account_mismatch" });
  });

  it("matching the caller still cannot read another account's private event", async () => {
    const res = await app.inject({
      url: `/api/events/${second.event.id}`,
      headers: { cookie: first.cookie, "x-bwc-account": first.user.id },
    });
    expect(res.statusCode).toBe(404);
    expect(res.body).not.toContain(second.event.uid);
  });

  it("an account id alone is never authentication", async () => {
    const res = await app.inject({ url: listUrl, headers: { "x-bwc-account": first.user.id } });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: "unauthorized" });
  });

  it.each(["", "one,two"])("rejects malformed account bindings (%s)", async (binding) => {
    const res = await app.inject({
      url: listUrl, headers: { cookie: first.cookie, "x-bwc-account": binding },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "account_mismatch" });
  });
});
