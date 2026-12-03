import { afterAll, describe, expect, it, vi } from "vitest";
import Fastify from "fastify";

vi.mock("../../src/db/client.js", async () => {
  const harness = await import("./harness.js");
  return { db: harness.db, schema: harness.schema };
});

import { env } from "../../src/env.js";
import { icsRoutes } from "../../src/routes/ics.js";
import { adminRoutes } from "../../src/web/admin.js";
import { appDownloadRoutes } from "../../src/web/app_downloads.js";
import { addRemote, applyUpdate, checkForUpdates, restartProcess, verifyUpdateSignature } from "../../src/lib/self_update.js";
import { getSettings, reloadSettings, updateSettings } from "../../src/lib/site_settings.js";
import { warnOperationFailed } from "../../src/lib/operation_log.js";
import { loginAddress } from "../../src/lib/tangyou_username.js";
import { applyPasswordReset, exchangeRecoveryCode, issueRecoveryCode, loadValidReset } from "../../src/lib/password_reset.js";
import { provisionAccount } from "../../src/lib/account_provisioning.js";
import { tangyouDemo } from "../../src/lib/tangyou_demo.js";
import { ensureSchema, pg } from "./harness.js";

afterAll(async () => { await pg?.close(); });

describe("Tangyou production boundaries", () => {
  it("shows the original fictional calendar, including recurring notes and the full published period", () => {
    const { data, events } = tangyouDemo();
    expect(data.calendars.map(c => c.name)).toEqual(["王叔叔生活日历（近期与2027年度演示）"]);
    expect(data.series.find(s => s.summary === "晨间生活记录")?.description).toContain("晨间生活状态");
    expect(events.filter(e => e.day.startsWith("2026-12"))).toHaveLength(278);
    expect(events.filter(e => e.day.startsWith("2027"))).toHaveLength(3221);
    expect(events).toHaveLength(3770);
    expect(new Set(events.map(e => e.id)).size).toBe(events.length);
  });

  it("opens ordinary username accounts and permits each offline recovery code to reset only its owner once", async () => {
    await ensureSchema();
    env.TANGYOU_PRODUCTION = true;
    try {
      reloadSettings();
      await getSettings();
      await updateSettings({ registrationMode: "username" });
      const email = loginAddress("Demo_One");
      const signup = { email, passwordHash: "test-hash", emailVerified: false, origin: { kind: "username" as const }, onExistingEmail: "refuse" as const };
      const made = await provisionAccount(signup);
      if (!made.ok) throw Error(made.reason.code);
      expect(made.user).toMatchObject({ email: "demo_one@tangyou.invalid", isAdmin: false, emailVerified: false });
      expect(await provisionAccount(signup)).toMatchObject({ok:false, reason:{code:"email_taken"}});
      const first = await issueRecoveryCode(made.user.id, "test-hash");
      const code = await issueRecoveryCode(made.user.id, "test-hash");
      expect(code).toMatch(/^(?:[A-F0-9]{4}-){7}[A-F0-9]{4}$/);
      expect(await exchangeRecoveryCode(email, first!)).toBeNull();
      expect(await exchangeRecoveryCode(loginAddress("other_name"), code!)).toBeNull();
      const token = await exchangeRecoveryCode(email, code!);
      expect(await exchangeRecoveryCode(email, code!)).toBeNull();
      expect(await loadValidReset(token!)).toEqual({ userId: made.user.id });
      expect(await applyPasswordReset(token!, made.user.id, "new-test-hash")).toBe(true);
      expect(await applyPasswordReset(token!, made.user.id, "again")).toBe(false);
    } finally {
      env.TANGYOU_PRODUCTION = false;
      reloadSettings();
    }
  });

  it("omits database parameters and event content from operation warnings", () => {
    env.TANGYOU_PRODUCTION = true;
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      warnOperationFailed("Calendar notification failed", new Error("params: synthetic health note"));
      expect(warning.mock.calls).toEqual([["Calendar notification failed"]]);
    } finally {
      warning.mockRestore();
      env.TANGYOU_PRODUCTION = false;
    }
  });

  it("blocks server updates before a remote, uploaded file or process manager is used", async () => {
    const app = Fastify();
    vi.stubEnv("NODE_ENV", "production");
    try {
      await app.register(adminRoutes);
      for (const operation of ["add-remote", "apply", "apply-stream", "upload", "restart"]) {
        const res = await app.inject({ method: "POST", url: `/admin/update/${operation}` });
        expect(res.statusCode).toBe(403);
        expect(res.json()).toEqual({ error: "update_managed" });
      }
      await expect(checkForUpdates("unexpected")).rejects.toThrow("verified Tangyou release");
      expect((await addRemote("origin", "https://example.invalid/")).ok).toBe(false);
      expect((await applyUpdate("unexpected")).ok).toBe(false);
      expect((await restartProcess()).ok).toBe(false);
      expect(await verifyUpdateSignature("missing.tar.gz", "")).toBe(false);
    } finally {
      await app.close();
      vi.unstubAllEnvs();
    }
  });

  it("keeps public registration and client data surfaces closed with historical settings", async () => {
    await ensureSchema();
    env.TANGYOU_PRODUCTION = true;
    const app = Fastify();
    try {
      reloadSettings();
      await getSettings();
      await updateSettings({ registrationMode: "public", apiEnabled: true, appsEnabled: true, embedEnabled: true });
      expect(await getSettings()).toMatchObject({ registrationMode: "closed", apiEnabled: false, appsEnabled: false, embedEnabled: false, riskLoginEnabled: false });
      await updateSettings({ registrationMode: "invite" });
      expect((await getSettings()).registrationMode).toBe("invite");

      await app.register(adminRoutes);
      await app.register(icsRoutes);
      await app.register(appDownloadRoutes);
      for (const url of ["/ics/synthetic.ics", "/embed/synthetic", "/api/app/android/latest", "/admin/client-release", "/admin/backup"]) {
        expect((await app.inject({ method: "GET", url })).statusCode, url).toBe(404);
      }
    } finally {
      env.TANGYOU_PRODUCTION = false;
      reloadSettings();
      await app.close();
    }
  });
});
