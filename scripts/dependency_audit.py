"""Audit locked dependencies without installing packages or running their scripts."""
from datetime import date, datetime, timezone
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

LOCKS = (
    "Cargo.lock",
    "tests/native/nsis-installer/Cargo.lock",
    "package-lock.json",
    "website/package-lock.json",
    "tests/desktop/readers/package-lock.json",
)


# Cheerio still needs domutils 3. See CONTRIBUTING.md for the removal criteria.
DOMUTILS_REVIEW = date(2027, 2, 1)
DOMUTILS_HIGH = {
    ("domutils", "GHSA-42h4-gpjh-8xhf", "high"),
    ("domutils", "GHSA-67qx-9g9r-35qr", "high"),
}


def deferred(lock, files, current, today):
    """Only the reviewed copies in the two tooling trees qualify."""
    tracked = current & DOMUTILS_HIGH
    if not tracked or today >= DOMUTILS_REVIEW or lock not in ("package-lock.json", "website/package-lock.json"):
        return set()
    packages = json.loads(files["package-lock.json"])["packages"]
    paths = [path for path in packages if path.endswith("node_modules/domutils")]
    if paths != ["node_modules/domutils"]:
        return set()
    package = packages[paths[0]]
    if package["version"] != "3.2.2" or (lock == "package-lock.json" and package.get("dev") is not True):
        return set()
    return tracked


def findings(report, cargo):
    """Return one entry per affected package and advisory, not every parent."""
    if "error" in report:
        raise ValueError("Audit service returned an error")
    if cargo:
        if not report["database"]["advisory-count"] or not report["lockfile"]["dependency-count"]:
            raise ValueError("Empty advisory database or Cargo lockfile")
        vulns = report["vulnerabilities"]
        if vulns["count"] != len(vulns["list"]):
            raise ValueError("Incomplete Cargo audit")
        return {(v["package"]["name"], v["advisory"]["id"], "vulnerability")
                for v in vulns["list"]}

    if report["auditReportVersion"] != 2 or not report["metadata"]["dependencies"]["total"]:
        raise ValueError("Unsupported npm report or empty dependency tree")
    entries = report["vulnerabilities"]
    if len(entries) != report["metadata"]["vulnerabilities"]["total"]:
        raise ValueError("Incomplete npm audit")
    # String references in 'via' point to other entries in this same report.
    result = {(name, item["url"].rsplit("/", 1)[-1], item["severity"])
              for name, info in entries.items() for item in info["via"] if isinstance(item, dict)}
    if entries and not result:
        raise ValueError("Missing npm advisory details")
    return result


def scan(lock, files, database):
    # Isolate both revisions from checkout-specific .npmrc and Cargo settings.
    with tempfile.TemporaryDirectory() as work:
        for name, data in files.items():
            (Path(work) / name).write_bytes(data)
        cargo = lock.endswith("Cargo.lock")
        # The runner has a fresh RustSec clone, but no crates.io index. Offline
        # yanked checks otherwise log a lookup error for every uninstalled crate.
        cmd = (["cargo-audit", "audit", "--json", "--no-fetch", "--no-yanked",
                "--db", str(database)]
               if cargo else ["npm", "audit", "--json", "--package-lock-only", "--ignore-scripts"])
        process = subprocess.run(cmd, cwd=work, capture_output=True, timeout=150)
        if process.stderr:
            print(process.stderr.decode(errors="replace"), file=sys.stderr)
            if cargo and any(line.startswith(b"error:") for line in process.stderr.splitlines()):
                raise RuntimeError("Cargo audit reported an incomplete scan")
        if process.returncode not in (0, 1):
            raise RuntimeError(f"Scanner failed with exit {process.returncode}")
        report = json.loads(process.stdout)
        result = findings(report, cargo)
        if process.returncode and not result:
            raise RuntimeError("Scanner failed without a vulnerability report")
        if cargo:
            for kind, entries in report["warnings"].items():
                print(lock, kind, ", ".join(sorted({entry["package"]["name"] for entry in entries})))
        return result


def snapshot(lock, revision):
    path = Path(lock)
    paths = [path] if path.name == "Cargo.lock" else [path, path.with_name("package.json")]
    return {p.name: subprocess.check_output(["git", "show", f"{revision}:{p.as_posix()}"])
            for p in paths}


def blocking(current, previous):
    return {item for item in current - previous if item[2] in ("vulnerability", "high", "critical")}


def main(database, base):
    today = datetime.now(timezone.utc).date()
    errors = 0
    summary = ["## Dependency audits", "",
               "Compared with the PR base." if base else "Full scan of the selected commit.", ""]
    for lock in LOCKS:
        try:
            head = snapshot(lock, "HEAD")
            current = scan(lock, head, database)
            previous = set()
            if base:
                old = snapshot(lock, base)
                previous = current if old == head else scan(lock, old, database)
            # Never waive a new PR finding, including reintroduction after a fix.
            accepted = deferred(lock, head, current, today)
            if base:
                accepted &= previous
            blockers = blocking(current, previous if base else accepted)
            errors += len(blockers)
            summary.append(f"- `{lock}` — {len(current)} advisories, {len(blockers)} blocking")
            for item in sorted(current):
                status = "blocking" if item in blockers else "reported"
                if item in accepted:
                    status = f"deferred until {DOMUTILS_REVIEW} UTC (3.2.2)"
                package, advisory, severity = item
                summary.append(f"  - {status} — `{package}` {advisory} ({severity})")
        except (OSError, ValueError, RuntimeError, TypeError, KeyError, AttributeError, subprocess.SubprocessError) as error:
            errors += 1
            print(f"{lock} audit failed: {error}", file=sys.stderr)
            summary.append(f"- `{lock}` — audit failed, see job log")
    report = "\n".join(summary) + "\n"
    print(report)
    if os.getenv("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as output:
            output.write(report)
    return int(bool(errors))


if __name__ == "__main__":
    sys.exit(main(Path(sys.argv[1]).resolve(), os.getenv("AUDIT_BASE")))
