import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { csrfTokenFor } from "../lib/csrf.js";
import { readFlash } from "../lib/flash.js";
import { clientStrings, isValidLocale, tForRequest } from "../lib/i18n.js";
import { eq } from "drizzle-orm";
import { db, schema } from "../db/client.js";

type PageUser = { id: string; email: string; displayName: string | null; isAdmin: boolean };

/** Keep the mobile customization separate from upstream calendar/auth logic. */
export function registerTangyouPages(
  app: FastifyInstance,
  requireUser: (req: FastifyRequest, reply: FastifyReply) => Promise<PageUser | null>,
) {
  app.get("/app/home", async (req, reply) => {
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
