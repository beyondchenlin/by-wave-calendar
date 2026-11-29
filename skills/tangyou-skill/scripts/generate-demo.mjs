/**
 * Deterministic fictional Wang Uncle demonstration.
 * This generator only writes the bundled example, never the database.
 * Every source activity survives; conflicting one-off times move within the
 * same local day. Re-running produces byte-identical plan.json.
 */
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import rrulePackage from "rrule";
import { validatePlan } from "./plan-tools.mjs";

const { rrulestr } = rrulePackage;
const START_DATE = "2026-11-01";
const END_DATE = "2027-12-31";
const PERIOD_START = new Date(START_DATE + "T00:00:00+08:00");
const PERIOD_END = new Date("2028-01-01T00:00:00+08:00");
const GENERATED_AT = "2026-11-29T10:20:00.000Z";
const UNTIL = "20271231T155959Z";
const MINUTE = 60_000;
const DEMO_DESCRIPTION = "虚构演示日程，可由用户按实际家庭安排自由修改。";
const BASE = {
  "schemaVersion": "1.0",
  "planId": "tangyou-demo-wang-2027-dense-v2",
  "owner": {
    "displayName": "王叔叔（虚构示例）",
    "accountRef": null
  },
  "timezone": "Asia/Shanghai",
  "profile": {
    "fictional": true,
    "age": {
      "value": 68,
      "status": "self_reported"
    },
    "diabetesType": {
      "value": "二型糖尿病",
      "status": "self_reported"
    },
    "durationYears": {
      "value": 8,
      "status": "self_reported"
    },
    "wakeTime": {
      "value": "07:00",
      "status": "self_reported"
    },
    "sleepTime": {
      "value": "22:00",
      "status": "self_reported"
    },
    "activity": {
      "value": "日常在家，偶尔散步",
      "status": "self_reported"
    },
    "medication": {
      "value": null,
      "status": "unknown"
    },
    "clinicianInstructions": {
      "value": null,
      "status": "unknown"
    },
    "notes": "完全虚构的演示人物；未提供药物剂量、医疗目标或检查医嘱。"
  }
};

// Stable identity is independent of the generated version and displayed date.
const RECURRING = [
  {"uid":"tangyou-demo-2027-daily-morning@bywave.local","title":"晨间生活记录","description":"按个人实际情况记录晨间生活状态；内容可随时调整。"},
  {"uid":"tangyou-demo-2027-breakfast@bywave.local","title":"早餐与当天安排","description":"安排早餐和查看当天日历；饮食内容由本人按个人情况决定。"},
  {"uid":"tangyou-demo-2027-morning-activity@bywave.local","title":"上午活动时间","description":"按个人能力和当天状态选择散步或轻松活动；不构成运动处方。"},
  {"uid":"tangyou-demo-2027-lunch-log@bywave.local","title":"午间生活记录","description":"记录午间生活情况和个人备注。"},
  {"uid":"tangyou-demo-2027-afternoon-rest@bywave.local","title":"下午休息与活动","description":"根据当天精力安排休息或自己选择的日常活动。"},
  {"uid":"tangyou-demo-2027-evening-meal@bywave.local","title":"晚餐与家庭时间","description":"安排晚餐和家庭交流；饮食选择遵循个人已有指导。"},
  {"uid":"tangyou-demo-2027-evening-log@bywave.local","title":"晚间生活记录","description":"整理当天生活记录，补充需要回访时讨论的问题。"},
  {"uid":"tangyou-demo-2027-winddown@bywave.local","title":"睡前准备与明日查看","description":"查看明日日历，准备休息。"},
  {"uid":"tangyou-demo-2027-weekly-review@bywave.local","title":"每周生活回顾","description":"回顾本周生活安排是否方便，记录希望调整的事项。"},
  {"uid":"tangyou-demo-2027-weekly-grocery@bywave.local","title":"每周采购清单整理","description":"整理家庭采购清单，按个人饮食习惯和家庭需要准备。"},
  {"uid":"tangyou-demo-2027-weekly-family@bywave.local","title":"每周家庭联系","description":"与家人联系，分享近况和需要协助的安排。"},
  {"uid":"tangyou-demo-2027-weekly-calendar@bywave.local","title":"检查下周日历","description":"查看下周预约和家庭安排，必要时修改日程。"},
  {"uid":"tangyou-demo-2027-monthly-review@bywave.local","title":"月度计划回顾","description":"检查本月日历安排是否符合当前作息，必要时调整下月计划。"},
  {"uid":"tangyou-demo-2027-monthly-family@bywave.local","title":"月度家庭活动安排","description":"和家人商量本月活动及出行安排。"},
  {"uid":"tangyou-demo-2027-monthly-records@bywave.local","title":"整理本月生活记录","description":"整理本月生活记录，准备回访交流。"},
  {"uid":"tangyou-demo-2027-quarterly-review@bywave.local","title":"季度生活计划回顾","description":"每季度回顾生活安排和个人目标；医疗相关调整以医生意见为准。"},
  {"uid":"tangyou-demo-2027-quarterly-family@bywave.local","title":"季度家庭沟通","description":"和家人沟通下一阶段生活安排及需要的支持。"}
];
const ANNUAL_ACTIVITIES = [
  ["tangyou-demo-2027-special-1@bywave.local","家庭散步与聊天","2027-01-08","15:00",45],
  ["tangyou-demo-2027-special-2@bywave.local","整理家中生活用品","2027-01-15","10:00",30],
  ["tangyou-demo-2027-special-3@bywave.local","与家人共进午餐","2027-01-22","11:30",60],
  ["tangyou-demo-2027-special-4@bywave.local","月末照片和记录整理","2027-01-30","15:00",30],
  ["tangyou-demo-2027-special-5@bywave.local","春节家庭采购","2027-02-06","09:30",60],
  ["tangyou-demo-2027-special-6@bywave.local","与家人视频联系","2027-02-12","19:00",30],
  ["tangyou-demo-2027-special-7@bywave.local","整理春季出行想法","2027-02-19","10:00",30],
  ["tangyou-demo-2027-special-8@bywave.local","家庭休闲活动","2027-02-27","15:00",60],
  ["tangyou-demo-2027-special-9@bywave.local","春季衣物整理","2027-03-06","09:30",45],
  ["tangyou-demo-2027-special-10@bywave.local","家庭聚餐安排","2027-03-14","16:00",30],
  ["tangyou-demo-2027-special-11@bywave.local","公园休闲活动","2027-03-20","09:30",60],
  ["tangyou-demo-2027-special-12@bywave.local","整理第一季度生活记录","2027-03-27","15:00",45],
  ["tangyou-demo-2027-special-13@bywave.local","清明家庭活动安排","2027-04-04","10:00",30],
  ["tangyou-demo-2027-special-14@bywave.local","家庭采购与准备","2027-04-11","09:30",45],
  ["tangyou-demo-2027-special-15@bywave.local","与家人外出休闲","2027-04-18","15:00",60],
  ["tangyou-demo-2027-special-16@bywave.local","整理本月照片","2027-04-26","19:00",30],
  ["tangyou-demo-2027-special-17@bywave.local","五一家庭活动","2027-05-02","10:00",60],
  ["tangyou-demo-2027-special-18@bywave.local","家庭联系日","2027-05-09","19:00",30],
  ["tangyou-demo-2027-special-19@bywave.local","整理夏季生活用品","2027-05-16","10:00",30],
  ["tangyou-demo-2027-special-20@bywave.local","五月生活回顾","2027-05-29","15:00",45],
  ["tangyou-demo-2027-special-21@bywave.local","夏季家庭采购","2027-06-05","09:30",45],
  ["tangyou-demo-2027-special-22@bywave.local","家庭聚餐","2027-06-13","11:30",60],
  ["tangyou-demo-2027-special-23@bywave.local","父亲节家庭活动","2027-06-20","10:00",60],
  ["tangyou-demo-2027-special-24@bywave.local","整理第二季度记录","2027-06-27","15:00",45],
  ["tangyou-demo-2027-special-25@bywave.local","夏日家庭休闲","2027-07-04","09:00",60],
  ["tangyou-demo-2027-special-26@bywave.local","与家人视频联系","2027-07-11","19:00",30],
  ["tangyou-demo-2027-special-27@bywave.local","整理家庭相册","2027-07-18","15:00",45],
  ["tangyou-demo-2027-special-28@bywave.local","七月计划回顾","2027-07-29","10:00",30],
  ["tangyou-demo-2027-special-29@bywave.local","家庭采购安排","2027-08-07","09:30",45],
  ["tangyou-demo-2027-special-30@bywave.local","与家人共度周末","2027-08-15","11:30",60],
  ["tangyou-demo-2027-special-31@bywave.local","整理秋季活动想法","2027-08-21","15:00",30],
  ["tangyou-demo-2027-special-32@bywave.local","八月生活回顾","2027-08-28","10:00",30],
  ["tangyou-demo-2027-special-33@bywave.local","秋季家庭活动","2027-09-05","09:30",60],
  ["tangyou-demo-2027-special-34@bywave.local","家庭聚餐安排","2027-09-12","16:00",30],
  ["tangyou-demo-2027-special-35@bywave.local","整理第三季度生活记录","2027-09-19","10:00",45],
  ["tangyou-demo-2027-special-36@bywave.local","准备国庆家庭安排","2027-09-26","15:00",30],
  ["tangyou-demo-2027-special-37@bywave.local","国庆家庭活动","2027-10-01","10:00",60],
  ["tangyou-demo-2027-special-38@bywave.local","与家人外出休闲","2027-10-10","09:30",60],
  ["tangyou-demo-2027-special-39@bywave.local","整理家中物品","2027-10-17","15:00",45],
  ["tangyou-demo-2027-special-40@bywave.local","十月生活回顾","2027-10-30","10:00",30],
  ["tangyou-demo-2027-special-41@bywave.local","家庭采购安排","2027-11-07","09:30",45],
  ["tangyou-demo-2027-special-42@bywave.local","与家人视频联系","2027-11-14","19:00",30],
  ["tangyou-demo-2027-special-43@bywave.local","整理冬季用品","2027-11-21","15:00",45],
  ["tangyou-demo-2027-special-44@bywave.local","十一月生活回顾","2027-11-28","10:00",30],
  ["tangyou-demo-2027-special-45@bywave.local","冬季家庭活动","2027-12-05","10:00",60],
  ["tangyou-demo-2027-special-46@bywave.local","年度照片整理","2027-12-12","15:00",45],
  ["tangyou-demo-2027-special-47@bywave.local","年度生活计划回顾","2027-12-20","10:00",60],
  ["tangyou-demo-2027-special-48@bywave.local","与家人商量新年安排","2027-12-26","16:00",30],
  ["tangyou-demo-2027-special-49@bywave.local","整理年度生活记录","2027-12-30","10:00",45]
];
// Additional current-month and next-month examples: date, time, duration,
// title, stable local key. No glucose readings or treatment instructions.
const RECENT_ACTIVITIES = [
  ["2026-11-02", "14:00", 30, "整理家里常用物品", "recent-20261102-home"],
  ["2026-11-05", "10:00", 30, "与老朋友聊天", "recent-20261105-friends"],
  ["2026-11-08", "14:00", 45, "和家人去公园看看", "recent-20261108-park"],
  ["2026-11-12", "10:30", 30, "准备一周家庭采购", "recent-20261112-shopping"],
  ["2026-11-16", "14:00", 30, "整理手机里的家庭照片", "recent-20261116-photos"],
  ["2026-11-20", "19:00", 30, "和家人商量周末安排", "recent-20261120-weekend"],
  ["2026-11-24", "10:30", 45, "整理换季衣物", "recent-20261124-clothes"],
  ["2026-11-27", "14:00", 45, "参加邻里交流活动", "recent-20261127-neighbours"],
  ["2026-11-29", "19:00", 30, "和家人聊聊这一周", "recent-20261129-family"],
  ["2026-11-30", "14:00", 30, "整理十一月生活相册", "recent-20261130-album"],
  ["2026-12-03", "14:00", 30, "列一张冬季生活清单", "recent-20261203-list"],
  ["2026-12-06", "11:00", 60, "周末家庭午餐", "recent-20261206-lunch"],
  ["2026-12-09", "14:00", 45, "和朋友交流兴趣爱好", "recent-20261209-hobby"],
  ["2026-12-12", "14:00", 45, "整理家中书报", "recent-20261212-books"],
  ["2026-12-15", "10:30", 30, "整理日历里的个人备注", "recent-20261215-notes"],
  ["2026-12-18", "19:00", 30, "与家人视频聊天", "recent-20261218-video"],
  ["2026-12-21", "14:00", 45, "整理这一年的家庭照片", "recent-20261221-photos"],
  ["2026-12-24", "10:30", 30, "准备周末家庭采购", "recent-20261224-shopping"],
  ["2026-12-27", "14:00", 45, "和家人商量新年活动", "recent-20261227-newyear"],
  ["2026-12-30", "19:00", 30, "写下明年的生活愿望", "recent-20261230-wishes"]
];
const LAYOUT = {
  "daily-morning": ["2026-11-01", "07:30", 10, "FREQ=DAILY"],
  "breakfast": ["2026-11-01", "08:00", 15, "FREQ=DAILY"],
  "morning-activity": ["2026-11-01", "09:30", 30, "FREQ=DAILY"],
  "lunch-log": ["2026-11-01", "12:00", 10, "FREQ=DAILY"],
  "afternoon-rest": ["2026-11-01", "15:30", 30, "FREQ=DAILY"],
  "evening-meal": ["2026-11-01", "18:00", 30, "FREQ=DAILY"],
  "evening-log": ["2026-11-01", "20:30", 10, "FREQ=DAILY"],
  "winddown": ["2026-11-01", "21:30", 10, "FREQ=DAILY"],
  "weekly-review": ["2026-11-01", "16:30", 30, "FREQ=WEEKLY;BYDAY=SU"],
  "weekly-grocery": ["2026-11-07", "10:30", 30, "FREQ=WEEKLY;BYDAY=SA"],
  "weekly-family": ["2026-11-04", "19:00", 30, "FREQ=WEEKLY;BYDAY=WE"],
  "weekly-calendar": ["2026-11-02", "17:00", 15, "FREQ=WEEKLY;BYDAY=MO"],
  "monthly-review": ["2026-11-01", "11:15", 30, "FREQ=MONTHLY;BYMONTHDAY=1"],
  "monthly-family": ["2026-11-05", "14:00", 30, "FREQ=MONTHLY;BYMONTHDAY=5"],
  "monthly-records": ["2026-11-28", "10:00", 20, "FREQ=MONTHLY;BYMONTHDAY=28"],
  "quarterly-review": ["2027-01-01", "14:30", 30, "FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=1"],
  "quarterly-family": ["2027-01-10", "14:30", 30, "FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=10"]
};

function localInstant(date, time) {
  return new Date(date + "T" + time + ":00+08:00");
}
function makeEvent(uid, title, description, start, duration, rrule = null) {
  return {
    uid, title, description,
    start: start.toISOString(),
    end: new Date(start.getTime() + duration * MINUTE).toISOString(),
    allDay: false, rrule,
    source: "assistant_suggestion", confirmation: "confirmed",
    reviewRequired: false
  };
}
function localDate(instant) {
  return new Date(instant + 8 * 60 * MINUTE).toISOString().slice(0, 10);
}
function conflicts(start, end, occupied) {
  return occupied.some(item => start < item.end && item.start < end);
}
function expandRecurring(events) {
  const byDay = new Map();
  for (const event of events) {
    const duration = Date.parse(event.end) - Date.parse(event.start);
    const rule = rrulestr(event.rrule, { dtstart: new Date(event.start) });
    for (const start of rule.between(PERIOD_START, new Date(PERIOD_END.getTime() - 1), true)) {
      const key = localDate(start.getTime());
      const occupied = byDay.get(key) ?? [];
      occupied.push({ uid: event.uid, start: start.getTime(), end: start.getTime() + duration });
      byDay.set(key, occupied);
    }
  }
  return byDay;
}

/** Move within the same day, preserving the duration and all activity topics. */
function placeActivity(activity, byDay, moves) {
  const [uid, title, date, time, duration] = activity;
  const preferred = localInstant(date, time).getTime();
  const occupied = byDay.get(date) ?? [];
  const earliest = localInstant(date, "07:00").getTime();
  const latestEnd = localInstant(date, "22:00").getTime();
  const candidates = [];
  for (let start = earliest; start + duration * MINUTE <= latestEnd; start += 5 * MINUTE) {
    if (!conflicts(start, start + duration * MINUTE, occupied)) candidates.push(start);
  }
  candidates.sort((a, b) => Math.abs(a - preferred) - Math.abs(b - preferred) || a - b);
  const chosen = candidates[0];
  if (chosen === undefined) throw new Error("No safe time for " + uid + " on " + date);
  const event = makeEvent(uid, title, DEMO_DESCRIPTION, new Date(chosen), duration);
  occupied.push({ uid, start: chosen, end: chosen + duration * MINUTE });
  byDay.set(date, occupied);
  if (chosen !== preferred) moves.push({ uid, date, from: new Date(preferred).toISOString(), to: event.start });
  return event;
}

export function createDemoPlan() {
  const events = RECURRING.map(source => {
    const key = source.uid.replace("tangyou-demo-2027-", "").replace("@bywave.local", "");
    const layout = LAYOUT[key];
    if (!layout) throw new Error("Missing recurring layout: " + key);
    const [date, time, duration, rule] = layout;
    const uid = key === "evening-log" ? "tangyou-demo-2027-daily-evening@bywave.local" : source.uid;
    return makeEvent(uid, source.title, source.description, localInstant(date, time), duration, rule + ";UNTIL=" + UNTIL);
  });
  const occupied = expandRecurring(events);
  const moves = [];
  const annual = ANNUAL_ACTIVITIES.map(([uid, ...rest]) => [
    uid === "tangyou-demo-2027-special-47@bywave.local" ? "tangyou-demo-2027-annual-review@bywave.local" : uid,
    ...rest
  ]);
  const recent = RECENT_ACTIVITIES.map(([date, time, duration, title, key]) => [
    "tangyou-demo-" + key + "@bywave.local", title, date, time, duration
  ]);
  for (const activity of [...recent, ...annual].sort((a, b) => a[2].localeCompare(b[2]) || a[0].localeCompare(b[0]))) {
    events.push(placeActivity(activity, occupied, moves));
  }
  const plan = {
    ...BASE,
    planName: "王叔叔生活日历（近期与2027年度演示）",
    version: 3,
    generatedAt: GENERATED_AT,
    period: { startDate: START_DATE, endDate: END_DATE, kind: "custom" },
    events,
    safetyNotice: "本计划用于虚构人物的界面展示，所有人物资料与日程均为模拟内容；生活管理与日程规划不构成医疗诊断或治疗建议。"
  };
  const report = validatePlan(plan);
  if (!report.valid) throw new Error("Demo validation failed: " + JSON.stringify({ errors: report.errors, conflicts: report.conflicts, semanticDuplicates: report.semanticDuplicates }));
  return { plan, report, moves };
}

async function main() {
  if (process.argv.length > 2) throw new Error("This fixed demonstration accepts no arguments.");
  const { plan, report, moves } = createDemoPlan();
  const path = new URL("../examples/wang-shushu-2027/plan.json", import.meta.url);
  await writeFile(path, JSON.stringify(plan, null, 2) + "\n", "utf8");
  const counts = report.counts;
  const week = Object.entries(counts.byDay).filter(([date]) => date >= "2026-11-23" && date <= "2026-11-29").reduce((n, [, count]) => n + count, 0);
  console.log(JSON.stringify({
    output: fileURLToPath(path), masters: counts.masters,
    occurrences: counts.occurrences, byMonth: counts.byMonth, byYear: counts.byYear,
    today: counts.byDay["2026-11-29"], currentWeek: week,
    conflicts: report.conflicts.length, movedOneOffs: moves.length
  }));
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await main();
}
