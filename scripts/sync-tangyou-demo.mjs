import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "../src/db/client.ts";
import { parseEvents } from "../src/lib/ical.ts";
import { previewIcsText, importTimeZone, mergeImportExtra } from "../src/lib/ics_import.ts";
import { validatePlan, buildIcs } from "../skills/tangyou-skill/scripts/plan-tools.mjs";

const EMAIL = "demo@tangyou.local";
const CALENDAR_ID = "9beb132c-6796-4abc-b723-6783d7c48673";
const CALENDAR_NAME = "王叔叔的生活日历（演示）";
const SOURCE = "file:tangyou-skill-wang-shushu-demo.ics";
const PLAN_PATH = "skills/tangyou-skill/examples/wang-shushu-2027/plan.json";
// Reviewed against all 66 v2 definitions plus the two original v1 rows.
// This one-time migration never treats an arbitrary new snapshot as permission.
const APPROVED_BASELINE_HASH = "0347b243302882f62ba93d1c3bf195177e6023fd1ebdf67d063588868b0b1e93";
const RETIRED = new Map([
  ["tangyou-demo-2027-evening-log@bywave.local", "tangyou-demo-2027-daily-evening@bywave.local"],
  ["tangyou-demo-2027-special-47@bywave.local", "tangyou-demo-2027-annual-review@bywave.local"],
]);
const readJson = async path => JSON.parse((await readFile(path, "utf8")).replace(/^\uFEFF/, ""));
const stable = value => JSON.stringify(value, (_key, v) =>
  v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v);
const fingerprint = value => createHash("sha256").update(stable(value)).digest("hex");
const die = message => { throw new Error(message); };

function fields(event, existing) {
  return {
    uid: event.uid, summary: event.summary, description: event.description ?? null,
    location: event.location ?? null, startsAt: event.startsAt, endsAt: event.endsAt,
    allDay: event.allDay, rrule: event.rrule ?? null,
    extra: mergeImportExtra(existing?.extra ?? null, SOURCE, event.alarms ?? null,
      importTimeZone(event), {
        categories: event.categories ?? null, attendees: null, organizer: null,
        transp: event.transp ?? null, status: event.status ?? null, url: event.url ?? null,
      }),
  };
}
function same(row, next) {
  return Object.entries(next).every(([key, value]) => stable(row[key] ?? null) === stable(value ?? null));
}
function planChanges(rows, parsed, baseline, plan) {
  const desired = new Set(parsed.map(e => e.uid));
  const current = new Map(rows.map(r => [r.uid, r]));
  const before = new Map(baseline.events.map(r => [r.uid, r]));
  const changes = { added: [], updated: [], retired: [], unchanged: [] };
  for (const row of rows) {
    if (!row.deletedAt && !desired.has(row.uid) && !RETIRED.has(row.uid)) {
      die("目标演示日历出现计划以外的记录，已停止覆盖：" + row.uid);
    }
  }
  for (const event of parsed) {
    const existing = current.get(event.uid);
    if (existing?.deletedAt) die("计划中的事项已被手动取消，已停止恢复：" + event.uid);
    const next = fields(event, existing);
    if (existing && same(existing, next)) {
      changes.unchanged.push(event.uid);
      continue;
    }
    if (existing) {
      const previous = before.get(event.uid);
      if (!previous || fingerprint(existing) !== fingerprint(previous)) {
        die("已有事项与修复前快照不一致，已保护手动修改：" + event.uid);
      }
      const extra = existing.extra ?? {};
      if ((existing.exdates?.length ?? 0) || existing.location || existing.rawIcs ||
          Object.keys(extra).some(k => !["source", "timezone", "categories"].includes(k))) {
        die("事项存在额外用户设置，已停止覆盖：" + event.uid);
      }
      changes.updated.push({ id: existing.id, ...next });
    } else {
      changes.added.push(next);
    }
  }
  for (const [uid, replacement] of RETIRED) {
    if (!desired.has(replacement)) die("缺少退役事项的保留版本：" + replacement);
    const existing = current.get(uid);
    if (!existing || existing.deletedAt) continue;
    const previous = before.get(uid);
    if (!previous || fingerprint(existing) !== fingerprint(previous)) {
      die("待清理事项已有变化，已停止清理：" + uid);
    }
    const extra = existing.extra ?? {};
    if ((existing.exdates?.length ?? 0) || existing.location || existing.rawIcs ||
        Object.keys(extra).some(k => !["source", "timezone", "categories"].includes(k))) {
      die("待清理事项存在额外用户设置，已停止清理：" + uid);
    }
    changes.retired.push({ id: existing.id, uid, replacement });
  }
  if (plan.profile?.fictional !== true) die("此工具只用于明确标记的虚构演示");
  return changes;
}

async function ensureNoRelations(connection, calendarId, eventIds) {
  const checks = [
    ["共享成员", schema.calendarMembers, eq(schema.calendarMembers.calendarId, calendarId)],
    ["日历分享链接", schema.shareTokens, eq(schema.shareTokens.calendarId, calendarId)],
    ["日历邀请", schema.calendarInvitations, eq(schema.calendarInvitations.calendarId, calendarId)],
    ["外部同步", schema.calendarSyncPairs, eq(schema.calendarSyncPairs.calendarId, calendarId)],
    ["订阅来源", schema.calendarSubscriptions, eq(schema.calendarSubscriptions.calendarId, calendarId)],
  ];
  if (eventIds.length) {
    checks.push(
      ["事件邀请", schema.eventInviteTokens, inArray(schema.eventInviteTokens.sourceEventId, eventIds)],
      ["关联预约", schema.bookings, inArray(schema.bookings.eventId, eventIds)],
    );
  }
  for (const [label, table, where] of checks) {
    if ((await connection.select().from(table).where(where).limit(1)).length) {
      die("演示日历存在" + label + "，已停止自动修复");
    }
  }
}

async function verifyStored(parsed, plan) {
  const rows = await db.select().from(schema.events).where(eq(schema.events.calendarId, CALENDAR_ID));
  const active = rows.filter(r => !r.deletedAt);
  if (active.length !== parsed.length) die("实际有效记录数量与计划不一致");
  const byUid = new Map(active.map(r => [r.uid, r]));
  for (const event of parsed) {
    const row = byUid.get(event.uid);
    if (!row || !same(row, fields(event, row))) die("实际记录与计划不一致：" + event.uid);
  }
  if ([...RETIRED.keys()].some(uid => byUid.has(uid))) die("退役事项仍在展示");
  const stored = {
    ...plan,
    events: active.map(row => ({
      uid: row.uid, title: row.summary, description: row.description, start: row.startsAt.toISOString(),
      end: row.endsAt.toISOString(), allDay: row.allDay, rrule: row.rrule,
      source: "assistant_suggestion", confirmation: "confirmed", reviewRequired: false,
    })),
  };
  const result = validatePlan(stored);
  if (!result.valid) die("落库后的完整日程检查失败：" + JSON.stringify(result.errors.slice(0, 5)));
  return { rows, active: active.length, conflicts: result.conflicts.length,
    semanticDuplicates: result.semanticDuplicates.length, counts: result.counts };
}

export async function main(args = process.argv.slice(2)) {
  const get = name => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1]; };
  const snapshotPath = get("--snapshot");
  const reportPath = get("--report");
  if (!snapshotPath) die("必须指定 --snapshot 修复前快照路径；默认只预览，加 --apply 才执行");
  const baseline = await readJson(snapshotPath);
  if (fingerprint(baseline) !== APPROVED_BASELINE_HASH) die("不是已核对的原始演示快照，已停止修复");
  if (baseline.owner?.email !== EMAIL || baseline.calendar?.id !== CALENDAR_ID ||
      baseline.calendar.ownerId !== baseline.owner.id) die("快照归属不符合此演示");
  const plan = await readJson(PLAN_PATH);
  const validated = validatePlan(plan);
  if (!validated.valid) die("计划未通过检查：" + JSON.stringify(validated.errors.slice(0, 5)));
  const ics = buildIcs(plan);
  const savedIcs = (await readFile(PLAN_PATH.replace("plan.json", "calendar.ics"), "utf8")).replace(/^\uFEFF/, "");
  if (ics !== savedIcs) die("日历文件不是当前计划生成的，已停止导入");
  const parsed = parseEvents(ics);
  if (parsed.length !== plan.events.length) die("日历解析数量与计划不一致");
  const planByUid = new Map(plan.events.map(event => [event.uid, event]));
  for (const event of parsed) {
    const definition = planByUid.get(event.uid);
    if (!definition || definition.title !== event.summary ||
        (definition.description ?? null) !== (event.description ?? null) ||
        definition.start !== event.startsAt.toISOString() || definition.end !== event.endsAt.toISOString() ||
        definition.allDay !== event.allDay || (definition.rrule ?? null) !== (event.rrule ?? null)) {
      die("导出解析结果与原始计划不一致：" + event.uid);
    }
  }
  const [calendar] = await db.select().from(schema.calendars).where(eq(schema.calendars.id, CALENDAR_ID));
  if (!calendar) die("指定演示日历不存在");
  if (calendar.name !== CALENDAR_NAME && calendar.name !== baseline.calendar.name) {
    die("演示日历名称已被手动修改，已停止覆盖");
  }
  if (calendar.timezone !== plan.timezone) die("演示日历时区与计划不一致，已停止修改");
  const [owner] = await db.select({ id: schema.users.id, email: schema.users.email })
    .from(schema.users).where(eq(schema.users.id, calendar.ownerId));
  if (owner?.email !== EMAIL || owner.id !== baseline.owner.id) die("目标日历归属错误");
  const rows = await db.select().from(schema.events).where(eq(schema.events.calendarId, CALENDAR_ID));
  const changes = planChanges(rows, parsed, baseline, plan);
  await ensureNoRelations(db, CALENDAR_ID, rows.map(r => r.id));
  const preview = await previewIcsText(CALENDAR_ID, ics, { sourceTag: SOURCE });
  if (preview.invalid || preview.invalidReasons.length ||
      preview.inserted !== changes.added.length || preview.updated !== changes.updated.length) {
    die("应用导入预览与专项修复计划不一致：" + JSON.stringify(preview));
  }
  const result = {
    applied: false, at: new Date().toISOString(), calendarId: CALENDAR_ID,
    planId: plan.planId, version: plan.version, planHash: fingerprint(plan),
    added: changes.added.length, updated: changes.updated.length,
    retired: changes.retired.length, unchanged: changes.unchanged.length,
    renamed: calendar.name !== CALENDAR_NAME,
    preview, counts: validated.counts,
  };
  if (args.includes("--apply")) {
    const observedFingerprint = fingerprint(rows.slice().sort((a, b) => a.uid.localeCompare(b.uid)));
    const observedCalendar = fingerprint(calendar);
    await db.transaction(async tx => {
      const [lockedCalendar] = await tx.select().from(schema.calendars)
        .where(eq(schema.calendars.id, CALENDAR_ID)).for("update");
      if (!lockedCalendar || fingerprint(lockedCalendar) !== observedCalendar) die("日历在预览后发生变化，已停止");
      const lockedRows = await tx.select().from(schema.events)
        .where(eq(schema.events.calendarId, CALENDAR_ID)).for("update");
      if (fingerprint(lockedRows.slice().sort((a, b) => a.uid.localeCompare(b.uid))) !== observedFingerprint) {
        die("预览后出现新修改，整个修复已取消");
      }
      await ensureNoRelations(tx, CALENDAR_ID, lockedRows.map(r => r.id));
      const now = new Date();
      for (const item of changes.updated) {
        const { id, ...next } = item;
        await tx.update(schema.events).set({ ...next, updatedAt: now })
          .where(and(eq(schema.events.id, id), eq(schema.events.calendarId, CALENDAR_ID)));
      }
      if (changes.added.length) {
        await tx.insert(schema.events).values(changes.added.map(next => ({
          ...next, calendarId: CALENDAR_ID, exdates: null, updatedAt: now,
        })));
      }
      for (const item of changes.retired) {
        await tx.update(schema.events).set({ deletedAt: now, updatedAt: now })
          .where(and(eq(schema.events.id, item.id), eq(schema.events.calendarId, CALENDAR_ID)));
      }
      if (result.renamed) await tx.update(schema.calendars).set({ name: CALENDAR_NAME, updatedAt: now })
        .where(eq(schema.calendars.id, CALENDAR_ID));
    });
    result.applied = true;
    const stored = await verifyStored(parsed, plan);
    const secondPreview = await previewIcsText(CALENDAR_ID, ics, { sourceTag: SOURCE });
    if (secondPreview.invalid || secondPreview.inserted || secondPreview.updated) die("重复导入检查失败");
    result.verification = {
      active: stored.active, conflicts: stored.conflicts, semanticDuplicates: stored.semanticDuplicates,
      repeatPreview: secondPreview, counts: stored.counts,
    };
    if (reportPath) await writeFile(reportPath.replace(/\.json$/, "-after.json"),
      JSON.stringify({ calendarId: CALENDAR_ID, events: stored.rows }, null, 2), "utf8");
  }
  if (reportPath) await writeFile(reportPath, JSON.stringify(result, null, 2), "utf8");
  console.log(JSON.stringify({
    applied: result.applied, added: result.added, updated: result.updated, retired: result.retired,
    unchanged: result.unchanged, renamed: result.renamed, preview: result.preview,
    counts: { masters: validated.counts.masters, occurrences: validated.counts.occurrences,
      today: validated.counts.byDay["2026-11-29"], byMonth: validated.counts.byMonth,
      byYear: validated.counts.byYear },
    verification: result.verification ? {
      active: result.verification.active, conflicts: result.verification.conflicts,
      semanticDuplicates: result.verification.semanticDuplicates, repeatPreview: result.verification.repeatPreview,
    } : null,
  }, null, 2));
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(() => process.exit(0)).catch(error => { console.error(error.message); process.exit(1); });
}
