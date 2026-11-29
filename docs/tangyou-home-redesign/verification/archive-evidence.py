"""Archive the final Windows checks; write only this evidence directory and its sibling TEST-RESULTS.json."""
from __future__ import annotations

from collections import Counter
from datetime import datetime, timezone
from hashlib import sha256
from pathlib import Path
import json
import re
import shutil
import subprocess

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
SOURCE = ROOT / ".local/verification/home-redesign/gates-final"
DEST = HERE / "gates-final"
SUMMARY = HERE.parent / "TEST-RESULTS.json"
BASELINE = "bf68dcc7a19483e94da02ed2012501258a79f009"
EXPECTED = [
    "npm.cmd run build", "npm.cmd run typecheck", "npm.cmd test",
    "npm.cmd run test:int", "npm.cmd run i18n:check",
    "npm.cmd run audit:prod", "npm.cmd run check",
]
LOCALES = ["zh-CN", "zh-TW", "en", "ja", "ko", "es", "fr", "de"]
ANSI = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")

def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))

def digest(path):
    return sha256(path.read_bytes()).hexdigest()

def emit_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

def rel(path):
    return path.relative_to(ROOT).as_posix()

def canonical_hash(value):
    return sha256(json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()).hexdigest()

def test_path(name):
    normalized = str(name).replace("\\", "/")
    if "/test/" in normalized:
        return "test/" + normalized.split("/test/", 1)[1]
    assert normalized.startswith("test/"), normalized
    return normalized

def inspect_report(path):
    report = read_json(path)
    assert report.get("success") is True, str(path)
    case_counts = Counter()
    file_counts = Counter()
    occurrences = Counter()
    cases = {}
    skipped = []
    failed = []
    for suite in report["testResults"]:
        file_name = test_path(suite["name"])
        statuses = []
        for assertion in suite.get("assertionResults", []):
            raw_status = assertion["status"]
            status = {"pending": "skipped", "skip": "skipped", "disabled": "skipped"}.get(raw_status, raw_status)
            assert status in {"passed", "failed", "skipped", "todo"}, raw_status
            full_name = assertion.get("fullName") or " ".join(assertion.get("ancestorTitles", []) + [assertion.get("title", "")])
            label = file_name + "::" + full_name
            occurrence = occurrences[label]
            occurrences[label] += 1
            key = label + "::" + str(occurrence)
            assert key not in cases
            cases[key] = status
            case_counts[status] += 1
            statuses.append(status)
            if status in {"skipped", "failed"}:
                entry = {"file": file_name, "fullName": full_name, "title": assertion.get("title"), "status": status}
                (skipped if status == "skipped" else failed).append(entry)
        if suite.get("status") == "failed" or "failed" in statuses:
            file_counts["failed"] += 1
        elif statuses and all(status in {"skipped", "todo"} for status in statuses):
            file_counts["skipped"] += 1
        else:
            file_counts["passed"] += 1
    totals = {
        "total": report["numTotalTests"], "passed": report["numPassedTests"],
        "failed": report["numFailedTests"], "skipped": report.get("numPendingTests", 0),
        "todo": report.get("numTodoTests", 0),
    }
    assert totals["total"] == len(cases), (path, totals, len(cases))
    for status in ("passed", "failed", "skipped", "todo"):
        assert totals[status] == case_counts[status], (path, status, totals[status], case_counts[status])
    summary = {
        "sourceReport": str(path),
        "sourceReportSha256": digest(path),
        "sourceReportBytes": path.stat().st_size,
        "success": report["success"],
        "counts": totals,
        "fileCounts": {"total": len(report["testResults"]), **{key: file_counts[key] for key in ("passed", "failed", "skipped")}},
        "reporterSuiteCounts": {
            key: report.get(key) for key in
            ("numTotalTestSuites", "numPassedTestSuites", "numFailedTestSuites", "numPendingTestSuites")
        },
        "reporterSuiteCountNote": "报告中的套件计数包含嵌套描述组，不等于实际测试文件数；文件数由测试文件明细逐个计算。",
        "caseIdentityAndStatusSha256": canonical_hash(cases),
        "duplicateDisplayNamesDisambiguatedByOccurrence": sum(value - 1 for value in occurrences.values()),
        "skippedTests": skipped,
        "failedTests": failed,
    }
    return summary, cases

def parse_i18n(text):
    total_match = re.search(r"coverage[^\n]*?(\d+) keys total", text)
    assert total_match, "Missing locale total"
    entries = {}
    for locale in LOCALES:
        match = re.search(r"^\s*" + re.escape(locale) + r"\s+.*?\s(\d+)%\s+(\d+)/(\d+)", text, re.M)
        assert match, locale
        coverage, present, total = map(int, match.groups())
        entries[locale] = {"coveragePercent": coverage, "present": present, "total": total, "missing": total - present}
    assert all(entry["present"] == entry["total"] == int(total_match.group(1)) for entry in entries.values())
    return {"localeCount": len(entries), "keysPerLocale": int(total_match.group(1)), "locales": entries}

results = read_json(SOURCE / "results.json")
assert [row["command"] for row in results["results"]] == EXPECTED
assert [row["order"] for row in results["results"]] == list(range(1, 8))
assert all(row["status"] == "passed" and row["exitCode"] == 0 and row.get("finishedAt") for row in results["results"])
before = read_json(SOURCE / "source-before.json")
after = read_json(SOURCE / "source-after.json")
assert before == after, "Source manifests differ"
assert results["sourceSha256"] == before["sha256"] == after["sha256"]
current_mismatches = [
    name for name, expected_hash in before["files"].items()
    if not (ROOT / name).is_file() or digest(ROOT / name) != expected_hash
]
assert not current_mismatches, current_mismatches

DEST.mkdir(parents=True, exist_ok=True)
for name in ("results.json", "source-before.json", "source-after.json"):
    shutil.copyfile(SOURCE / name, DEST / name)
    assert digest(SOURCE / name) == digest(DEST / name)

commands = []
report_cases = {}
report_summaries = {}
all_skipped = []
log_texts = {}
for row in results["results"]:
    source_log = Path(row["log"])
    assert source_log.is_relative_to(SOURCE)
    assert digest(source_log) == row["logSha256"], source_log
    archived_log = DEST / source_log.relative_to(SOURCE)
    archived_log.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source_log, archived_log)
    assert digest(archived_log) == digest(source_log)
    log_texts[row["name"]] = ANSI.sub("", source_log.read_text(encoding="utf-8-sig", errors="replace"))
    item = {
        key: row[key] for key in
        ("order", "name", "command", "status", "exitCode", "startedAt", "finishedAt", "passed", "failed", "skipped", "todo")
    }
    item.update({"log": rel(archived_log), "logSha256": row["logSha256"], "testReportSummaries": []})
    if not row["testReports"]:
        item["countNote"] = "此命令不产生测试用例计数；空值表示不适用，不冒充通过或跳过用例。"
    for report_info in row["testReports"]:
        source_report = Path(report_info["report"])
        assert source_report.is_relative_to(SOURCE)
        compact, cases = inspect_report(source_report)
        kind = "integration" if "vitest-integration-" in source_report.name else "unit"
        key = str(row["order"]) + ":" + kind
        report_cases[key] = cases
        report_summaries[key] = compact
        for count_key in ("total", "passed", "failed", "skipped", "todo"):
            assert compact["counts"][count_key] == report_info[count_key]
        compact_path = archived_log.parent / ("report-" + kind + "-summary.json")
        emit_json(compact_path, compact)
        item["testReportSummaries"].append(rel(compact_path))
        if row["order"] == 4:
            all_skipped.extend(compact["skippedTests"])
    commands.append(item)

assert report_cases["3:unit"] == report_cases["7:unit"], "Unit identities or statuses changed"
assert report_cases["4:integration"] == report_cases["7:integration"], "Integration identities or statuses changed"
assert len(all_skipped) == 6
skip_sources = []
for file_name in sorted({entry["file"] for entry in all_skipped}):
    current_bytes = (ROOT / file_name).read_bytes()
    baseline_bytes = subprocess.run(
        ["git", "show", BASELINE + ":" + file_name],
        cwd=ROOT, check=True, capture_output=True,
    ).stdout
    normalized_current = current_bytes.replace(b"\r\n", b"\n")
    normalized_baseline = baseline_bytes.replace(b"\r\n", b"\n")
    assert normalized_current == normalized_baseline, file_name
    gate_lines = [
        {"line": i + 1, "text": line.strip()}
        for i, line in enumerate(normalized_current.decode("utf-8-sig").splitlines())
        if "BWC_BENCH" in line and "describe.skip" in line
    ]
    assert gate_lines, file_name
    skip_sources.append({
        "file": file_name, "baselineCommit": BASELINE,
        "currentSha256": sha256(current_bytes).hexdigest(),
        "baselineSha256": sha256(baseline_bytes).hexdigest(),
        "unchangedIgnoringLineEndings": True,
        "unchangedNormalizedSha256": sha256(normalized_current).hexdigest(),
        "gateLines": gate_lines,
    })
skipped_doc = {
    "count": 6, "countedAsPassed": False, "sameSixSkippedAgainInCompositeCheck": True,
    "reason": "这三份原有性能基准文件仅在 BWC_BENCH（性能基准开关）设为1时启用；本轮保持原有跳过，未将其计为通过。",
    "tests": all_skipped, "originalSourceEvidence": skip_sources,
}
emit_json(DEST / "skipped-performance-tests.json", skipped_doc)

i18n = parse_i18n(log_texts["i18n-check"])
assert i18n == parse_i18n(log_texts["check"])
audit_match = re.search(r"found (\d+) vulnerabilities", log_texts["audit-prod"])
assert audit_match
audit = {"scope": "production-dependencies", "vulnerabilities": int(audit_match.group(1)), "developmentDependenciesOmitted": True}
assert audit["vulnerabilities"] == 0
package = read_json(ROOT / "package.json")
assert package["scripts"]["check"] in log_texts["check"]
source_comparison = {
    "recordedAggregateSha256": before["sha256"],
    "beforeAfterObjectsEqual": True,
    "beforeAfterFileBytesEqual": digest(SOURCE / "source-before.json") == digest(SOURCE / "source-after.json"),
    "filesBefore": len(before["files"]), "filesAfter": len(after["files"]),
    "addedFiles": [], "removedFiles": [], "changedFiles": [],
    "currentWorktreeAlsoMatchesEveryRecordedFile": True, "currentMismatches": [],
    "scopeNote": "比较门禁记录中全部源码、测试、脚本与配置条目；文档和构建产物是否纳入由原始清单决定，不把清单范围外内容声称为已散列。",
}
emit_json(DEST / "source-comparison.json", source_comparison)

unique_counts = Counter()
for key in ("3:unit", "4:integration"):
    unique_counts.update(report_cases[key].values())
reported_counts = Counter()
for cases in report_cases.values():
    reported_counts.update(cases.values())
deduplication = {
    "uniqueTestCases": sum(unique_counts.values()),
    "uniquePassed": unique_counts["passed"], "uniqueFailed": unique_counts["failed"],
    "uniqueSkipped": unique_counts["skipped"], "uniqueTodo": unique_counts["todo"],
    "reportedTestInstancesAcrossAllCommandInvocations": sum(reported_counts.values()),
    "passedExecutionsAcrossAllCommandInvocations": reported_counts["passed"],
    "failedExecutionsAcrossAllCommandInvocations": reported_counts["failed"],
    "skippedReportInstancesAcrossAllCommandInvocations": reported_counts["skipped"],
    "unitRepeatIdentityAndStatusEqual": True, "integrationRepeatIdentityAndStatusEqual": True,
    "method": "按测试类型、相对文件名、完整用例名称及同名出现序号核对；综合检查中的单元和集成测试与前面独立命令逐项一致。",
    "note": "综合检查重复运行全部单元与集成测试，并重复类型及八语言检查；其2943通过、6跳过不能再计作新增覆盖。全程5886次通过记录和12次跳过记录，对应2943个不同通过用例和6个不同跳过用例。",
}

manifest_path = DEST / "archive-manifest.json"
evidence_paths = sorted(path for path in HERE.rglob("*") if path.is_file() and path != manifest_path)
inventory = [{"path": rel(path), "bytes": path.stat().st_size, "sha256": digest(path)} for path in evidence_paths]
manifest = {
    "recordedAt": datetime.now(timezone.utc).isoformat(),
    "sourceDirectory": str(SOURCE), "archiveDirectory": rel(DEST),
    "fileCountIncludingThisManifest": len(inventory) + 1,
    "files": inventory,
    "manifestSelfHashExcluded": True,
    "fullTestReportsCopied": False,
    "note": "原始七条命令日志、原结果、源码前后清单均按字节复制。四份大型测试报告保留原地，仅归档带原报告散列的小摘要。",
}
emit_json(manifest_path, manifest)
summary = {
    "schemaVersion": 1,
    "projectDirectory": str(ROOT),
    "environment": "Windows（视窗系统）",
    "branch": "dev",
    "baselineCommit": BASELINE,
    "startedAt": results["startedAt"], "finishedAt": results["updatedAt"],
    "sequentialCommandOrderVerified": True,
    "commandCount": 7, "passedCommands": 7, "failedCommands": 0,
    "sourceIntegrity": source_comparison,
    "commands": commands,
    "testFileCounts": {
        "unit": report_summaries["3:unit"]["fileCounts"],
        "integration": report_summaries["4:integration"]["fileCounts"],
        "compositeCheck": {
            "total": report_summaries["7:unit"]["fileCounts"]["total"] + report_summaries["7:integration"]["fileCounts"]["total"],
            "passed": report_summaries["7:unit"]["fileCounts"]["passed"] + report_summaries["7:integration"]["fileCounts"]["passed"],
            "failed": 0, "skipped": report_summaries["7:integration"]["fileCounts"]["skipped"],
        },
    },
    "deduplication": deduplication,
    "i18n": i18n, "productionAudit": audit,
    "skippedPerformanceTests": skipped_doc,
    "compositeCheckScript": package["scripts"]["check"],
    "archive": {
        "directory": rel(DEST), "manifest": rel(manifest_path),
        "evidenceFiles": len(inventory) + 1,
        "filesIncludingThisSummary": len(inventory) + 2,
        "originalLogs": 7, "originalRunMetadataFiles": 3,
        "compactTestReportSummaries": 4, "skippedTestsEvidenceFiles": 1,
        "sourceComparisonFiles": 1, "manifestFiles": 1, "archiverScripts": 1,
        "originalFullReportBytesNotCopied": sum(item["sourceReportBytes"] for item in report_summaries.values()),
    },
    "limitations": [
        "只归档并校验本轮已执行的最终命令，不增加测试运行或改变跳过条件。",
        "构建、类型检查、翻译检查及审计没有测试用例分母，相关用例计数为空值。",
        "本文件不把专项结果再次加入全量，也不把桌面模拟或静态截图记作实体手机测试。",
        "此归档过程只写本文件与同级 verification（验收证据）目录，没有修改实现、测试或其他报告。",
    ],
}
emit_json(SUMMARY, summary)
assert sum(1 for path in HERE.rglob("*") if path.is_file()) == summary["archive"]["evidenceFiles"]
print(json.dumps({
    "commands": [{key: item[key] for key in ("order", "command", "exitCode", "passed", "failed", "skipped")} for item in commands],
    "sourceIntegrity": source_comparison, "testFileCounts": summary["testFileCounts"],
    "deduplication": deduplication, "i18n": i18n, "productionAudit": audit,
    "skippedPerformanceTests": all_skipped, "archive": summary["archive"],
}, ensure_ascii=True, indent=2))
