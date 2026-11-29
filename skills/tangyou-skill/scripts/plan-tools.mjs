#!/usr/bin/env node
/**
 * Portable Tangyou plan checks and deterministic calendar exports.
 * Timed recurrence is explicitly UTC. timezone controls display-day grouping.
 * For a fixed local clock across DST, provide reviewed explicit occurrences;
 * this tool never silently guesses TZID/DST recurrence semantics.
 */
import rrulePackage from "rrule";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const { RRule, rrulestr } = rrulePackage;
const DAY = 86400000;
const MAX_OCCURRENCES = 50000;
const MAX_CONFLICT_DETAILS = 1000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.0{1,3})?Z$/;
const FIELDS = new Set(["schemaVersion", "planId", "planName", "version", "owner", "period", "timezone", "profile", "events", "safetyNotice", "generatedAt"]);
const EVENT_FIELDS = new Set(["uid", "title", "description", "start", "end", "allDay", "rrule", "source", "confirmation", "reviewRequired"]);
const KINDS = new Set(["week", "month", "quarter", "half-year", "year", "three-year", "five-year", "custom"]);
const RRULE_FIELDS = new Set(["FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "BYMONTHDAY", "BYMONTH", "BYSETPOS", "WKST"]);
const WEEKDAYS = /^(?:MO|TU|WE|TH|FR|SA|SU)$/;

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function realDate(value) {
  return typeof value === "string" && DATE_RE.test(value) && value.slice(0, 4) !== "0000"
    && Number.isFinite(Date.parse(value + "T00:00:00Z"))
    && new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value;
}
function utcDate(value) {
  if (typeof value !== "string" || !UTC_RE.test(value) || !realDate(value.slice(0, 10))) return null;
  const date = new Date(value);
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 19) !== value.slice(0, 19)) return null;
  return date;
}
function formatters(timezone) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  const parts = (date) => Object.fromEntries(formatter.formatToParts(date).filter(x => x.type !== "literal").map(x => [x.type, x.value]));
  const key = (date) => {
    const p = parts(date);
    return p.year.padStart(4, "0") + "-" + p.month + "-" + p.day;
  };
  const midnight = (keyValue) => {
    const target = +new Date(keyValue + "T00:00:00Z");
    let candidate = target;
    for (let i = 0; i < 6; i++) {
      const p = parts(new Date(candidate));
      const represented = +new Date(p.year.padStart(4, "0") + "-" + p.month + "-" + p.day + "T" + p.hour + ":" + p.minute + ":" + p.second + "Z");
      const next = candidate + target - represented;
      if (next === candidate) break;
      candidate = next;
    }
    const p = parts(new Date(candidate));
    if (key(new Date(candidate)) !== keyValue || p.hour !== "00" || p.minute !== "00" || p.second !== "00") {
      throw new Error("该时区的日期午夜存在跳变，请将全天事项改成明确时间后再审核");
    }
    return candidate;
  };
  return { key, midnight };
}
function nextDay(value) {
  return new Date(+new Date(value + "T00:00:00Z") + DAY).toISOString().slice(0, 10);
}
function semanticTitle(title) {
  return title.normalize("NFKC").toLowerCase().replace(/\s+/gu, "");
}
function parseRule(raw, allDay) {
  if (typeof raw !== "string" || !raw || /[\r\n]/.test(raw)) throw new Error("重复规则必须是单行 RRULE（重复规则）值");
  const items = raw.split(";");
  const parts = {};
  for (const item of items) {
    const pair = item.split("=");
    if (pair.length !== 2 || !RRULE_FIELDS.has(pair[0]) || !pair[1] || pair[0] in parts) throw new Error("不支持或重复的规则字段：" + item);
    parts[pair[0]] = pair[1];
  }
  if (!["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(parts.FREQ)) throw new Error("仅支持每日、每周、每月、每年重复");
  if (Boolean(parts.COUNT) === Boolean(parts.UNTIL)) throw new Error("重复规则必须且只能提供 COUNT（次数）或 UNTIL（截止时间）");
  if (parts.COUNT && (!/^[1-9]\d*$/.test(parts.COUNT) || +parts.COUNT > MAX_OCCURRENCES)) throw new Error("重复次数超出可校验范围");
  if (parts.INTERVAL && (!/^[1-9]\d*$/.test(parts.INTERVAL) || +parts.INTERVAL > 3660)) throw new Error("重复间隔无效");
  if (parts.WKST && !WEEKDAYS.test(parts.WKST)) throw new Error("每周起始日无效");
  if (parts.BYDAY && !parts.BYDAY.split(",").every(day => /^(?:[+-]?[1-5])?(?:MO|TU|WE|TH|FR|SA|SU)$/.test(day))) throw new Error("重复星期无效");
  if (parts.BYDAY && ["DAILY", "WEEKLY"].includes(parts.FREQ) && parts.BYDAY.split(",").some(day => !WEEKDAYS.test(day))) throw new Error("每日、每周规则不能使用带序号星期");
  for (const [key, min, max] of [["BYMONTHDAY", -31, 31], ["BYMONTH", 1, 12], ["BYSETPOS", -366, 366]]) {
    if (parts[key] && !parts[key].split(",").every(n => /^[+-]?\d+$/.test(n) && +n >= min && +n <= max && +n !== 0)) throw new Error(key + " 数值无效");
  }
  if (parts.BYSETPOS && !parts.BYDAY && !parts.BYMONTHDAY && !parts.BYMONTH) throw new Error("BYSETPOS（集合位置）必须带筛选条件");
  if (parts.UNTIL) {
    const match = parts.UNTIL.match(allDay ? /^(\d{4})(\d{2})(\d{2})$/ : /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
    if (!match) throw new Error("重复截止时间必须包含完整日期；定时事项还必须包含时、分、秒和 Z（协调世界时标志）");
    const value = match[1] + "-" + match[2] + "-" + match[3];
    const end = allDay ? (realDate(value) ? new Date(value + "T00:00:00Z") : null)
      : utcDate(value + "T" + match[4] + ":" + match[5] + ":" + match[6] + "Z");
    if (!end) throw new Error("重复截止日期不存在");
    parts.untilDate = end;
  }
  return parts;
}

/** No I/O. Rejected input is represented in errors and never considered valid. */
export function validatePlan(plan, options = {}) {
  const report = {
    valid: false, errors: [], warnings: [], conflicts: [], semanticDuplicates: [],
    counts: { masters: 0, recurring: 0, oneOff: 0, occurrences: 0, byFrequency: {}, byDay: {}, byMonth: {}, byYear: {} },
    occurrences: [], conflictCount: 0, semanticDuplicateCount: 0, detailsTruncated: false,
  };
  const addError = (code, message, details = {}) => report.errors.push({ code, message, ...details });
  if (!object(options) || Object.keys(options).some(key => key !== "includeOccurrences")) {
    addError("OPTIONS", "存在不支持的校验选项"); return report;
  }
  if (!object(plan)) { addError("PLAN", "计划必须是对象"); return report; }
  for (const key of Object.keys(plan)) if (!FIELDS.has(key)) addError("UNKNOWN_FIELD", "未识别的计划字段：" + key);
  if (plan.schemaVersion !== "1.0") addError("SCHEMA", "计划结构版本必须为 1.0");
  if (typeof plan.planId !== "string" || plan.planId.length < 8 || /[\r\n]/.test(plan.planId)) addError("PLAN_ID", "计划编号无效");
  if (typeof plan.planName !== "string" || !plan.planName.trim() || plan.planName.length > 120) addError("PLAN_NAME", "计划名称无效");
  if (!Number.isInteger(plan.version) || plan.version < 1) addError("VERSION", "计划版本必须是正整数");
  if (!object(plan.owner) || typeof plan.owner.displayName !== "string" || !plan.owner.displayName.trim() || (plan.owner.accountRef != null && typeof plan.owner.accountRef !== "string")) addError("OWNER", "所属人物或账号引用无效");
  if (!object(plan.profile)) addError("PROFILE", "资料摘要必须是对象");
  if (typeof plan.safetyNotice !== "string" || !plan.safetyNotice.trim()) addError("NOTICE", "缺少计划说明");
  if (plan.generatedAt !== undefined && !utcDate(plan.generatedAt)) addError("GENERATED_AT", "生成时间必须是含秒的有效协调世界时");
  if (!plan.generatedAt) report.warnings.push({ code: "NO_GENERATED_AT", message: "尚未记录固定版本生成时间；正式导出前必须补充 generatedAt（生成时间）" });
  let dates;
  try {
    if (typeof plan.timezone !== "string" || !plan.timezone) throw new Error();
    dates = formatters(plan.timezone);
    dates.key(new Date(0));
  } catch { addError("TIMEZONE", "时区无效"); }
  const period = plan.period;
  if (!object(period) || !realDate(period.startDate) || !realDate(period.endDate) || !KINDS.has(period.kind) || period.startDate > period.endDate) addError("PERIOD", "计划周期无效");
  else if ((+new Date(period.endDate) - +new Date(period.startDate)) / DAY > 1830) addError("PERIOD_LIMIT", "一次最多校验五年；更长周期请分阶段生成");
  if (!Array.isArray(plan.events) || !plan.events.length || plan.events.length > 10000) addError("EVENTS", "计划须包含 1 至 10000 条事项");
  if (report.errors.length) return report;

  for (let day = period.startDate; day <= period.endDate; day = nextDay(day)) report.counts.byDay[day] = 0;
  const seen = new Set();
  const occurrences = [];
  report.counts.masters = plan.events.length;
  for (const [index, event] of plan.events.entries()) {
    const before = report.errors.length;
    const info = { index, uid: event?.uid };
    if (!object(event)) { addError("EVENT", "事项必须是对象", info); continue; }
    for (const key of Object.keys(event)) if (!EVENT_FIELDS.has(key)) addError("UNKNOWN_EVENT_FIELD", "未识别的事项字段：" + key, info);
    if (typeof event.uid !== "string" || event.uid.length < 8 || /[\r\n,;\\\s]/u.test(event.uid)) addError("UID", "事项唯一编号无效", info);
    else if (seen.has(event.uid)) addError("DUPLICATE_UID", "事项唯一编号重复", info);
    else seen.add(event.uid);
    if (typeof event.title !== "string" || !event.title.trim() || /[\r\n]/.test(event.title)) addError("TITLE", "事项标题无效", info);
    if (event.description != null && typeof event.description !== "string") addError("DESCRIPTION", "事项说明必须为文字", info);
    if (!["user", "clinician", "assistant_suggestion"].includes(event.source)) addError("SOURCE", "事项来源无效", info);
    if (event.confirmation !== "confirmed" || (event.reviewRequired !== undefined && event.reviewRequired !== false)) addError("UNCONFIRMED", "正式计划不能包含待确认或待审核事项", info);
    if (event.allDay !== undefined && typeof event.allDay !== "boolean") addError("ALL_DAY", "全天标记必须为布尔值", info);
    if (event.rrule !== undefined && event.rrule !== null && (typeof event.rrule !== "string" || !event.rrule)) addError("RULE", "重复规则必须是非空文字或空值", info);
    const allDay = event.allDay === true;
    let start, end;
    if (allDay) {
      if (!realDate(event.start) || !realDate(event.end)) addError("ALL_DAY_DATE", "全天事项必须使用日期值，结束日期不包含在内", info);
      else { start = new Date(event.start + "T00:00:00Z"); end = new Date(event.end + "T00:00:00Z"); }
    } else {
      start = utcDate(event.start); end = utcDate(event.end);
      if (!start || !end) addError("DATE_TIME", "时间必须是有效的带秒协调世界时；不接受无时区、无秒或非零毫秒", info);
    }
    if (start && end && +end <= +start) addError("DURATION", "结束时间必须晚于开始时间", info);
    if (before !== report.errors.length) continue;
    const duration = +end - +start;
    const startDay = allDay ? event.start : dates.key(start);
    const lastDay = allDay ? new Date(+end - DAY).toISOString().slice(0, 10) : dates.key(new Date(+end - 1));
    if (startDay < period.startDate || lastDay > period.endDate) { addError("OUTSIDE_PERIOD", "事项超出计划周期", info); continue; }
    let starts = [start];
    if (event.rrule) {
      report.counts.recurring++;
      try {
        const parts = parseRule(event.rrule, allDay);
        report.counts.byFrequency[parts.FREQ] = (report.counts.byFrequency[parts.FREQ] ?? 0) + 1;
        if (parts.untilDate) {
          const untilDay = allDay ? parts.untilDate.toISOString().slice(0, 10) : dates.key(parts.untilDate);
          if (+parts.untilDate < +start || untilDay > period.endDate) throw new Error("重复截止时间超出计划周期或早于首次开始");
        }
        let rule = rrulestr(event.rrule, { dtstart: start });
        // Bound COUNT expansion too: impossible filters must not search until year 9999.
        if (parts.COUNT) {
          const upper = allDay ? +new Date(nextDay(period.endDate) + "T00:00:00Z") : dates.midnight(nextDay(period.endDate));
          rule = new RRule({ ...rule.origOptions, until: new Date(upper - 1) });
        }
        let limitReason = null;
        starts = rule.all((date, i) => {
          const key = allDay ? date.toISOString().slice(0, 10) : dates.key(date);
          if (i + occurrences.length >= MAX_OCCURRENCES) { limitReason = "展开数量超出安全校验上限"; return false; }
          if (key > period.endDate) { limitReason = "重复次数生成了计划周期之外的事项"; return false; }
          return true;
        });
        if (limitReason) throw new Error(limitReason);
        if (parts.COUNT && starts.length !== +parts.COUNT) throw new Error("重复次数未能完整落在计划周期内");
        if (!starts.length || +starts[0] !== +start) throw new Error("重复规则与首次开始日期不一致");
      } catch (error) { addError("RECURRENCE", error.message, info); continue; }
    } else report.counts.oneOff++;
    for (const value of starts) {
      const endValue = new Date(+value + duration);
      const first = allDay ? value.toISOString().slice(0, 10) : dates.key(value);
      const last = allDay ? new Date(+endValue - DAY).toISOString().slice(0, 10) : dates.key(new Date(+endValue - 1));
      if (first < period.startDate || last > period.endDate) { addError("OUTSIDE_PERIOD", "重复事项超出计划周期", { ...info, date: first }); break; }
      try {
        const startMs = allDay ? dates.midnight(first) : +value;
        const endMs = allDay ? dates.midnight(endValue.toISOString().slice(0, 10)) : +endValue;
        occurrences.push({ uid: event.uid, title: event.title, start: new Date(startMs).toISOString(), end: new Date(endMs).toISOString(), date: first, allDay });
      } catch (error) { addError("ALL_DAY_ZONE", error.message, info); break; }
      if (occurrences.length > MAX_OCCURRENCES) { addError("OCCURRENCE_LIMIT", "展开数量超出安全校验上限", info); break; }
    }
  }

  occurrences.sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end) || a.uid.localeCompare(b.uid));
  const semantic = new Map();
  let active = [];
  for (const occurrence of occurrences) {
    const first = occurrence.date;
    const last = dates.key(new Date(+new Date(occurrence.end) - 1));
    for (let day = first; day <= last; day = nextDay(day)) report.counts.byDay[day] = (report.counts.byDay[day] ?? 0) + 1;
    const month = first.slice(0, 7), year = first.slice(0, 4);
    report.counts.byMonth[month] = (report.counts.byMonth[month] ?? 0) + 1;
    report.counts.byYear[year] = (report.counts.byYear[year] ?? 0) + 1;
    const identity = semanticTitle(occurrence.title) + "|" + occurrence.start + "|" + occurrence.end + "|" + occurrence.allDay;
    const previous = semantic.get(identity);
    if (previous) {
      report.semanticDuplicateCount++;
      if (report.semanticDuplicates.length < MAX_CONFLICT_DETAILS) report.semanticDuplicates.push({ date: first, uids: [previous.uid, occurrence.uid], title: occurrence.title, start: occurrence.start, end: occurrence.end });
    } else semantic.set(identity, occurrence);
    active = active.filter(other => other.end > occurrence.start);
    report.conflictCount += active.length;
    for (const other of active.slice(0, MAX_CONFLICT_DETAILS - report.conflicts.length)) {
      report.conflicts.push({
        date: first, start: occurrence.start, end: other.end < occurrence.end ? other.end : occurrence.end,
        uids: [other.uid, occurrence.uid], titles: [other.title, occurrence.title],
      });
    }
    active.push(occurrence);
  }
  report.counts.occurrences = occurrences.length;
  if (report.conflictCount) addError("TIME_CONFLICTS", "存在 " + report.conflictCount + " 对重叠安排");
  if (report.semanticDuplicateCount) addError("SEMANTIC_DUPLICATES", "存在 " + report.semanticDuplicateCount + " 对同名同时段安排");
  report.detailsTruncated = report.conflictCount > report.conflicts.length || report.semanticDuplicateCount > report.semanticDuplicates.length;
  if (options.includeOccurrences !== false) report.occurrences = occurrences;
  report.valid = report.errors.length === 0;
  return report;
}

function textValue(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/\r\n|\r|\n/g, "\\n").replace(/;/g, "\\;").replace(/,/g, "\\,");
}
function utcIcs(value) {
  return new Date(value).toISOString().replace(/[-:]/g, "").replace(".000", "");
}
function foldLine(value) {
  const out = [];
  let line = "", size = 0;
  for (const char of value) {
    const bytes = Buffer.byteLength(char, "utf8");
    if (size + bytes > 75) { out.push(line); line = " "; size = 1; }
    line += char; size += bytes;
  }
  out.push(line);
  return out.join("\r\n");
}

/** A valid fixed version yields identical bytes across repeated exports. */
export function buildIcs(plan) {
  const report = validatePlan(plan, { includeOccurrences: false });
  if (!report.valid) throw new Error("计划校验失败：" + report.errors.map(error => error.message).join("；"));
  if (!plan.generatedAt) throw new Error("正式导出前必须补充固定的 generatedAt（版本生成时间）");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Tangyou//Plan 1.1//ZH", "CALSCALE:GREGORIAN", "X-WR-CALNAME:" + textValue(plan.planName), "X-WR-TIMEZONE:" + textValue(plan.timezone)];
  for (const event of [...plan.events].sort((a, b) => a.start.localeCompare(b.start) || a.uid.localeCompare(b.uid))) {
    lines.push("BEGIN:VEVENT", "UID:" + event.uid, "DTSTAMP:" + utcIcs(plan.generatedAt), "SEQUENCE:" + plan.version, "SUMMARY:" + textValue(event.title));
    if (event.description) lines.push("DESCRIPTION:" + textValue(event.description));
    if (event.allDay) lines.push("DTSTART;VALUE=DATE:" + event.start.replace(/-/g, ""), "DTEND;VALUE=DATE:" + event.end.replace(/-/g, ""));
    else lines.push("DTSTART:" + utcIcs(event.start), "DTEND:" + utcIcs(event.end));
    if (event.rrule) lines.push("RRULE:" + event.rrule);
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}

export function buildSummary(plan, report = validatePlan(plan, { includeOccurrences: false })) {
  if (!report.valid) throw new Error("有错误的计划不能生成正式摘要");
  const escape = value => String(value).replace(/[|\r\n]/g, " ");
  const lines = [
    "# " + plan.planName, "",
    "- 人物：" + plan.owner.displayName,
    "- 计划周期：" + plan.period.startDate + " 至 " + plan.period.endDate,
    "- 时区：" + plan.timezone + "（显示日期使用此时区；定时重复规则按协调世界时展开）",
    "- 版本：" + plan.version,
    "- 日程定义：" + report.counts.masters + " 条，其中重复系列 " + report.counts.recurring + " 条、单次事项 " + report.counts.oneOff + " 条。",
    "- 完整周期展开：" + report.counts.occurrences + " 次安排。",
    "- 校验结果：时间冲突 " + report.conflictCount + " 对；同名同时段重复 " + report.semanticDuplicateCount + " 对。",
    "", "## 每月展示数量", "", "| 月份 | 安排次数 |", "|---|---:|",
    ...Object.entries(report.counts.byMonth).map(([month, count]) => "| " + month + " | " + count + " |"),
    "", "## 主要安排", "", "| 事项 | 首次开始 | 重复情况 |", "|---|---|---|",
    ...plan.events.filter(event => event.rrule).map(event => "| " + escape(event.title) + " | " + event.start + " | " + escape(event.rrule) + " |"),
    "", "## 说明", "", plan.safetyNotice, "",
    "本摘要由计划数据自动生成。数量属于文件校验结果，不代表已经导入数据库或完成健康目标。实际导入应另行核对预览、结果和页面。",
    "",
  ];
  return lines.join("\n");
}

async function main() {
  const args = process.argv.slice(2);
  const input = args.shift();
  if (!input || input.startsWith("-")) throw new Error("用法：node plan-tools.mjs <plan.json> [--write] [--report <report.json>]");
  let write = false, reportPath = null;
  while (args.length) {
    const option = args.shift();
    if (option === "--write") write = true;
    else if (option === "--report" && args[0] && !args[0].startsWith("-")) reportPath = args.shift();
    else throw new Error("不支持的命令参数：" + option);
  }
  const path = resolve(input);
  const plan = JSON.parse((await readFile(path, "utf8")).replace(/^\uFEFF/, ""));
  const report = validatePlan(plan, { includeOccurrences: false });
  if (reportPath) await writeFile(resolve(reportPath), JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log(JSON.stringify({ valid: report.valid, counts: { ...report.counts, byDay: undefined }, errors: report.errors, warnings: report.warnings, conflictCount: report.conflictCount, semanticDuplicateCount: report.semanticDuplicateCount }, null, 2));
  if (!report.valid) { process.exitCode = 1; return; }
  if (write) {
    const ics = buildIcs(plan);
    const summary = buildSummary(plan, report);
    await writeFile(resolve(dirname(path), "calendar.ics"), ics, "utf8");
    await writeFile(resolve(dirname(path), "plan-summary.md"), summary, "utf8");
    console.log("已从同一计划生成日历文件和摘要。");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
