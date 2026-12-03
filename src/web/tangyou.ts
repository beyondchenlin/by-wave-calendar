import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { csrfTokenFor } from "../lib/csrf.js";
import { readFlash } from "../lib/flash.js";
import { clientStrings, isValidLocale, tForRequest } from "../lib/i18n.js";
import { eq } from "drizzle-orm";
import { db, schema } from "../db/client.js";

import { env } from "../env.js";
import { loadUserFromRequest } from "../lib/session.js";
import { tangyouDemo } from "../lib/tangyou_demo.js";
import { listTimezones } from "../lib/timezones.js";

type DemoSection = "home" | "calendar" | "notifications" | "profile" | "search";
export function renderTangyouDemo(req: FastifyRequest, reply: FastifyReply, section: DemoSection) {
  const t = tForRequest(req);
  const locale = (req as FastifyRequest & { locale?: string }).locale;
  const { data: demoData, events } = tangyouDemo();
  if (section === "calendar") {
    const lang = isValidLocale(locale) ? locale : "zh-CN";
    return reply.header("Cache-Control", "private, no-store").view("app/calendar-app", {
      title: t("nav.calendar"), guestSection: section, user: null, appShell: true,
      csrfToken: csrfTokenFor(req), flash: readFlash(req, reply),
      calendars: demoData.calendars, demoData, timezones: listTimezones(lang),
      jsStrings: { ...clientStrings(lang), "app.event.allDay": t("app.event.allDay") },
      publicBaseUrl: env.PUBLIC_BASE_URL.replace(/\/$/, ""),
    });
  }
  const rawQuery = (req.query as { q?: unknown }).q;
  const query = typeof rawQuery === "string" ? rawQuery.trim().slice(0, 200) : "";
  const now = new Date().toISOString();
  const needle = query.toLowerCase();
  const results = section === "notifications" ? events.filter(event => event.startsAt > now).slice(0, 2)
    : section === "search" && needle ? events.filter(event => event.summary.toLowerCase().includes(needle)) : [];
  return reply.header("Cache-Control", "private, no-store").view(section === "home" ? "app/tangyou-home" : "app/tangyou-demo", {
    title: t(section === "search" ? "nav.search" : "ty." + section), guestSection: section, user: null,
    csrfToken: csrfTokenFor(req), flash: readFlash(req, reply), demoData, query, results,
    homeStrings: clientStrings(isValidLocale(locale) ? locale : "zh-CN", "ty."),
    canCreatePlan: false, ownedCalendarIds: [], appShell: false,
  });
}

type PageUser = { id: string; email: string; displayName: string | null; isAdmin: boolean };

/** Keep the mobile customization separate from upstream calendar/auth logic. */
export function registerTangyouPages(
  app: FastifyInstance,
  requireUser: (req: FastifyRequest, reply: FastifyReply) => Promise<PageUser | null>,
) {
  if (env.TANGYOU_PRODUCTION) {
    const pages = { calendar: "/app", notifications: "/app/notifications", profile: "/app/profile", search: "/app/search" };
    for (const section of Object.keys(pages) as (keyof typeof pages)[]) {
      app.get("/demo/" + section, async (req, reply) => {
        if (await loadUserFromRequest(req)) return reply.header("Cache-Control", "no-store").redirect(pages[section]);
        return renderTangyouDemo(req, reply, section);
      });
    }
  }
  app.get("/app/home", async (req, reply) => {
    if (env.TANGYOU_PRODUCTION && !(await loadUserFromRequest(req))) return reply.header("Cache-Control", "no-store").redirect("/");
    const user = await requireUser(req, reply);
    if (!user) return reply;
    const locale = (req as FastifyRequest & { locale?: string }).locale;
    // The window API also returns shared calendars; only owned calendars
    // accept writes in the existing event API. Never infer this from count.
    const owned = await db.select({id:schema.calendars.id}).from(schema.calendars)
      .where(eq(schema.calendars.ownerId, user.id));
    return reply.header("Cache-Control", "no-store").view("app/tangyou-home", {
      title: tForRequest(req)("ty.home"),
      user,
      csrfToken: csrfTokenFor(req),
      flash: readFlash(req, reply),
      homeStrings: clientStrings(isValidLocale(locale) ? locale : "zh-CN", "ty."),
      canCreatePlan: owned.length > 0,
      ownedCalendarIds: owned.map((calendar) => calendar.id),
    });
  });

  app.get("/app/profile", async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return reply;
    return reply.header("Cache-Control", "no-store").view("app/tangyou-profile", {
      title: tForRequest(req)("ty.profile"),
      user,
      csrfToken: csrfTokenFor(req),
      flash: readFlash(req, reply),
    });
  });
}
