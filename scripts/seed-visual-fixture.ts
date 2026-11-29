import "dotenv/config";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import postgres from "postgres";
import bcrypt from "bcryptjs";

// This is a local development fixture, never an account importer or migration.
if (process.env.NODE_ENV === "production") throw new Error("拒绝在生产环境操作视觉测试数据");
const url = process.env.DATABASE_URL;
if (!url) throw new Error("缺少 DATABASE_URL");
if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname)) {
  throw new Error("视觉测试脚本仅允许连接本机数据库");
}
const emails = ["visual-a@tangyou.local", "visual-b@tangyou.local", "visual-owner@tangyou.local"] as const;
if (emails.some(email => !/^[a-z0-9-]+@tangyou\.local$/.test(email))) throw new Error("测试邮箱域名不安全");
const manifestPath = path.resolve(".local/visual-fixture.json");
const fingerprint = createHash("sha256").update(url).digest("hex");
const fixedTime = "2026-11-28T10:20:00+08:00";
type Account = { id: string; email: string; password: string; displayName: string };
type Calendar = { id: string; ownerId: string; name: string };
type Fixture = { version: 2; runId: string; databaseFingerprint: string; status: "creating" | "ready" | "cleaned"; fixedTime: string; accounts: Account[]; calendars: Calendar[]; eventIds: string[]; pendingAccount?: Omit<Account, "id"> };
const sql = postgres(url, { max: 1, prepare: false });
let closeProvisioning: (() => Promise<void>) | undefined;
async function readManifest(): Promise<Fixture | null> {
  try { return JSON.parse(await readFile(manifestPath, "utf8")) as Fixture; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
}
async function save(m: Fixture) {
  await mkdir(path.dirname(manifestPath), { recursive: true });
  await writeFile(manifestPath + ".tmp", JSON.stringify(m, null, 2) + "\n", { mode: 0o600 });
  await rename(manifestPath + ".tmp", manifestPath);
}
function assertManifest(m: Fixture) {
  if (m.version !== 2 || m.databaseFingerprint !== fingerprint || !/^[0-9a-f-]{36}$/.test(m.runId)) throw new Error("测试清单与数据库不匹配");
  if ((!m.accounts.length && !m.pendingAccount) || [...m.accounts, ...(m.pendingAccount ? [m.pendingAccount] : [])].some(a => !(emails as readonly string[]).includes(a.email) || !a.displayName.includes(m.runId))) throw new Error("测试清单包含非专属账户");
}
// Recover a crash between a database commit and the local manifest rename.
// Only this unpredictable run marker is accepted, never calendar names alone.
async function recover(m: Fixture) {
  assertManifest(m);
  await sql.begin(async tx => {
    const candidates = [...m.accounts, ...(m.pendingAccount ? [m.pendingAccount] : [])];
    const rows = await tx`select id,email,display_name,is_admin from users where email=any(${candidates.map(a => a.email)}) for update`;
    if (rows.some(u => u.is_admin || !candidates.some(a => a.email === u.email && a.displayName === u.display_name && (!("id" in a) || a.id === u.id)))) throw new Error("恢复时发现非本次专属账户");
    const accounts: Account[] = rows.map(u => ({ ...candidates.find(a => a.email === u.email)!, id: u.id }));
    const ids = accounts.map(a => a.id);
    const calendars = await tx`select id,owner_id,name,description,color,timezone from calendars where owner_id=any(${ids}) for update`;
    const calIds = calendars.map(c => c.id);
    const events = await tx`select id,calendar_id,uid from events where calendar_id=any(${calIds}) for update`;
    const members = await tx`select calendar_id,user_id from calendar_members where calendar_id=any(${calIds}) or user_id=any(${ids})`;
    if (members.some(x => !calIds.includes(x.calendar_id) || !ids.includes(x.user_id)) || events.some(e => !String(e.uid).startsWith(`visual-fixture:${m.runId}:`))) throw new Error("清单外数据或共享关系阻止恢复");
    for (const c of calendars) {
      if (c.description === `visual-fixture:${m.runId}`) continue;
      // Provisioning creates exactly one empty default calendar before returning.
      if (c.description !== null || c.name !== "My Calendar" || c.color !== "#6366f1" || c.timezone !== "Asia/Shanghai" || calendars.filter(x => x.owner_id === c.owner_id).length !== 1 || events.some(e => e.calendar_id === c.id) || members.some(x => x.calendar_id === c.id)) throw new Error("未标记日历不符合本次建号的空默认日历，拒绝恢复");
      await tx`update calendars set description=${`visual-fixture:${m.runId}`} where id=${c.id} and owner_id=${c.owner_id}`;
    }
    m.accounts = accounts;
    m.calendars = calendars.map(c => ({ id: c.id, ownerId: c.owner_id, name: c.name }));
    m.eventIds = events.map(e => e.id);
    delete m.pendingAccount;
  });
  await save(m);
  const receipt = { recovered: true, generatedAt: new Date().toISOString(), users: m.accounts.map(a => ({ id: a.id, email: a.email })), calendarIds: m.calendars.map(c => c.id), eventIds: m.eventIds };
  await mkdir("docs/tangyou-home-redesign/verification", { recursive: true });
  await writeFile("docs/tangyou-home-redesign/verification/visual-fixture-recovery.json", JSON.stringify(receipt, null, 2) + "\n");
  console.log(JSON.stringify({ recovered: true, users: m.accounts.length, calendars: m.calendars.length, events: m.eventIds.length }));
}
async function cleanup(m: Fixture) {
  assertManifest(m);
  const ids = m.accounts.map(a => a.id), calIds = m.calendars.map(c => c.id);
  await sql.begin(async tx => {
    const users = await tx`select id,email,display_name,is_admin from users where id=any(${ids}) for update`;
    if (users.length !== ids.length || users.some(u => !m.accounts.some(a => a.id === u.id && a.email === u.email && a.displayName === u.display_name) || u.is_admin)) throw new Error("账户所有权校验失败，未清理");
    const calendars = await tx`select id,owner_id,description from calendars where owner_id=any(${ids}) or id=any(${calIds}) for update`;
    if (calendars.length !== calIds.length || calendars.some(c => !m.calendars.some(x => x.id === c.id && x.ownerId === c.owner_id) || c.description !== `visual-fixture:${m.runId}`)) throw new Error("日历清单不一致，未清理");
    const members = await tx`select calendar_id,user_id from calendar_members where calendar_id=any(${calIds}) or user_id=any(${ids})`;
    if (members.some(x => !calIds.includes(x.calendar_id) || !ids.includes(x.user_id))) throw new Error("测试账户与真实账户发生共享关系，未清理");
    const events = await tx`select id,uid from events where calendar_id=any(${calIds}) for update`;
    if (events.length !== m.eventIds.length || events.some(e => !m.eventIds.includes(e.id) || !String(e.uid).startsWith(`visual-fixture:${m.runId}:`))) throw new Error("存在清单外事项，未清理");
    await tx`delete from users where id=any(${ids})`;
    // The sync ledger intentionally has no foreign keys; remove only this fixture's entries.
    await tx`delete from event_changes where calendar_id=any(${calIds}) or user_id=any(${ids})`;
  });
  m.status = "cleaned";
  // Keep only a non-secret cleanup receipt.
  m.accounts = m.accounts.map(a => ({ ...a, password: "" }));
  await save(m);
  console.log(JSON.stringify({ cleaned: true, accounts: m.accounts.map(a => a.email), calendars: calIds.length, events: m.eventIds.length }));
}
async function seed() {
  const previous = await readManifest();
  if (previous && previous.status !== "cleaned") {
    assertManifest(previous);
    throw new Error("已有测试清单；先检查并运行 --cleanup，拒绝覆盖或认领既存账户");
  }
  const existing = await sql`select email from users where email=any(${[...emails]})`;
  if (existing.length) throw new Error("指定测试邮箱已存在，拒绝覆盖；请核对旧测试数据的确切归属");
  const { provisionAccount } = await import("../src/lib/account_provisioning.js");
  const { db } = await import("../src/db/client.js");
  closeProvisioning = async () => { await db.$client.end(); };
  const m: Fixture = { version: 2, runId: randomUUID(), databaseFingerprint: fingerprint, status: "creating", fixedTime, accounts: [], calendars: [], eventIds: [] };
  await save(m);
  for (const [i, email] of emails.entries()) {
    const password = randomBytes(24).toString("base64url") + "!1aA";
    const displayName = `[visual-fixture:${m.runId}] ${i === 0 ? "视觉测试 A" : i === 1 ? "视觉测试 B" : "共享来源测试"}`;
    m.pendingAccount = { email, password, displayName };
    await save(m);
    const created = await provisionAccount({ email, emailVerified: true, displayName, origin: { kind: "admin" }, passwordHash: await bcrypt.hash(password, 12), onExistingEmail: "refuse" });
    if (!created.ok) throw new Error("建号服务拒绝：" + created.reason.code);
    if (!created.created || created.user.isAdmin) throw new Error("拒绝认领已有账户或管理员");
    m.accounts.push({ id: created.user.id, email, password, displayName });
    delete m.pendingAccount;
    await save(m);
    await sql`update users set locale='zh-CN',theme_palette='emerald',theme_mode='light',notify_reminder_email=false,notify_reminder_push=false,notify_event_changes=false,notify_inbox_push=false where id=${created.user.id}`;
    const defaults = await sql`select id,name from calendars where owner_id=${created.user.id}`;
    if (defaults.length !== 1) throw new Error("建号默认日历数量异常，保留清单供核查");
    const calendar = defaults[0]!;
    await sql`update calendars set description=${`visual-fixture:${m.runId}`} where id=${calendar.id}`;
    m.calendars.push({ id: calendar.id, ownerId: created.user.id, name: calendar.name });
    await save(m);
  }
  const [a, b, owner] = m.accounts as [Account, Account, Account];
  await sql.begin(async tx => {
    const bDefault = m.calendars.find(c => c.ownerId === b.id)!;
    const bEvents = await tx`select id from events where calendar_id=${bDefault.id}`;
    if (bEvents.length) throw new Error("空账户出现事项，拒绝删除其日历");
    await tx`delete from calendars where id=${bDefault.id} and owner_id=${b.id}`;
    m.calendars = m.calendars.filter(c => c.id !== bDefault.id);
    const personal = m.calendars.find(c => c.ownerId === a.id)!;
    const shared = m.calendars.find(c => c.ownerId === owner.id)!;
    personal.name = "视觉测试·个人日历";
    shared.name = "视觉测试·共享只读日历";
    await tx`update calendars set name=${personal.name},color='#47785d',timezone='Asia/Shanghai' where id=${personal.id}`;
    await tx`update calendars set name=${shared.name},color='#6688bb',timezone='Asia/Shanghai' where id=${shared.id}`;
    const [review] = await tx`insert into calendars (owner_id,name,color,timezone,description) values (${a.id},'视觉测试·家庭日历','#d18a42','Asia/Shanghai',${`visual-fixture:${m.runId}`}) returning id,name`;
    if (!review) throw new Error("创建第二本日历失败");
    m.calendars.push({ id: review.id, ownerId: a.id, name: review.name });
    await tx`insert into calendar_members (calendar_id,user_id,role) values (${shared.id},${a.id},'viewer')`;
    async function add(calendarId: string, start: string, end: string, summary: string, location: string | null = null, allDay = false) {
      const [event] = await tx`insert into events (calendar_id,uid,summary,location,starts_at,ends_at,all_day,extra) values (${calendarId},${`visual-fixture:${m.runId}:${randomUUID()}`},${summary},${location},${new Date(start).toISOString()},${new Date(end).toISOString()},${allDay},${tx.json({ alarms: [] })}) returning id`;
      if (!event) throw new Error("写入测试事项失败");
      m.eventIds.push(event.id);
    }
    const stamp = (day: string, time: string) => `2026-11-${day}T${time}:00+08:00`;
    await add(personal.id, stamp("28", "07:30"), stamp("28", "07:50"), "晨间记录");
    await add(review.id, stamp("28", "09:30"), stamp("28", "10:30"), "复诊沟通", "市中心医院门诊楼");
    await add(personal.id, stamp("28", "14:00"), stamp("28", "14:45"), "下午散步与记录", "滨江公园");
    // All-day values store civil dates at UTC midnight; timed events above use Shanghai instants.
    await add(personal.id, "2026-11-25T00:00:00Z", "2026-11-26T00:00:00Z", "全天家庭安排", null, true);
    await add(review.id, stamp("26", "08:00"), stamp("28", "20:00"), "跨三天的家庭照护安排");
    const longTitle = "这是一条用于检查手机电脑在不同宽度与字号下自动换行是否完整清晰的四十字长标题测试";
    if ([...longTitle].length !== 40) throw new Error("长标题必须恰好四十字");
    await add(personal.id, stamp("26", "10:00"), stamp("26", "10:45"), longTitle);
    await add(shared.id, stamp("28", "16:00"), stamp("28", "16:30"), "来自共享只读日历的事项");
    // Cross-day event already occupies Friday: add five to give exactly six.
    for (let i = 0; i < 5; i++) {
      const hour = String(7 + i).padStart(2, "0");
      await add(personal.id, stamp("27", hour + ":00"), stamp("27", hour + ":25"), ["晨间安排", "上午记录", "复诊提醒", "午间散步", "下午安排"][i]!);
    }
    await add(review.id, stamp("24", "12:00"), stamp("24", "12:30"), "当天唯一一项");
    // Monday and Sunday are empty; all-day and cross-day coverage remain real API data.
  });
  m.status = "ready";
  await save(m);
  console.log(JSON.stringify({ seeded: true, accounts: m.accounts.map(a => a.email), calendars: m.calendars.length, events: m.eventIds.length, fixedTime, timezone: "Asia/Shanghai", credentialsFile: ".local/visual-fixture.json", visualBHasOwnCalendar: false }, null, 2));
}
try {
  if (process.argv.includes("--recover")) {
    const m = await readManifest();
    if (!m || m.status === "cleaned") throw new Error("没有需要恢复的清单");
    await recover(m);
  } else if (process.argv.includes("--cleanup")) {
    const m = await readManifest();
    if (!m || m.status === "cleaned") throw new Error("没有可清理的专属测试清单");
    await cleanup(m);
  } else await seed();
} finally {
  await sql.end();
  if (closeProvisioning) await closeProvisioning();
}
