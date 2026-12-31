from datetime import timedelta
import json
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
import dependency_audit as audit


class DependencyAudit(unittest.TestCase):
    def test_new_and_existing_advisories(self):
        existing = ("lib", "GHSA-old", "high")
        critical = ("lib", "GHSA-new", "critical")
        rust = ("crate", "RUSTSEC-test", "vulnerability")
        current = {existing, critical, rust, ("pkg", "GHSA-low", "moderate")}
        self.assertEqual(audit.blocking(current, {existing}), {rust, critical})
        self.assertEqual(audit.blocking(current, set()), {existing, rust, critical})
        self.assertEqual(audit.blocking(current, current), set())

    def test_only_reviewed_domutils_copies_can_be_deferred(self):
        lock = "package-lock.json"
        package = {"version": "3.2.2", "dev": True}
        packages = {"node_modules/domutils": package}
        before = audit.DOMUTILS_REVIEW - timedelta(days=1)

        def deferred(path=lock, today=before):
            files = {lock: json.dumps({"packages": packages}).encode()}
            return audit.deferred(path, files, audit.DOMUTILS_HIGH, today)

        self.assertEqual(deferred(), audit.DOMUTILS_HIGH)
        self.assertFalse(deferred("tests/desktop/readers/package-lock.json"))
        self.assertFalse(deferred(today=audit.DOMUTILS_REVIEW))
        self.assertFalse(deferred(today=audit.DOMUTILS_REVIEW + timedelta(days=1)))
        package.pop("dev")
        self.assertFalse(deferred())
        self.assertEqual(deferred("website/package-lock.json"), audit.DOMUTILS_HIGH)
        package["version"] = "4.0.2"
        self.assertFalse(deferred("website/package-lock.json"))
        package["version"] = "3.2.2"
        packages["node_modules/other/node_modules/domutils"] = package
        self.assertFalse(deferred("website/package-lock.json"))

    @patch.object(audit, "LOCKS", ("package-lock.json",))
    @patch.dict("os.environ", {"GITHUB_STEP_SUMMARY": ""})
    @patch("dependency_audit.datetime")
    @patch("dependency_audit.snapshot")
    @patch("dependency_audit.scan")
    @patch("builtins.print")
    def test_full_audit_tracks_severity_and_pr_reintroduction(self, log, scan, snapshot, clock):
        clock.now.return_value.date.return_value = audit.DOMUTILS_REVIEW - timedelta(days=1)
        snapshot.side_effect = lambda lock, revision: {lock: json.dumps({"packages": {
            "node_modules/domutils": {"version": "3.2.2", "dev": True},
        }, "name": revision}).encode()}
        scan.return_value = audit.DOMUTILS_HIGH
        self.assertEqual(audit.main(None, None), 0)
        for _, advisory, _ in audit.DOMUTILS_HIGH:
            self.assertIn(advisory + " (high)", log.call_args.args[0])
        self.assertIn(f"deferred until {audit.DOMUTILS_REVIEW}", log.call_args.args[0])
        for extra in [("domutils", "GHSA-42h4-gpjh-8xhf", "critical"),
                      ("other", "GHSA-42h4-gpjh-8xhf", "high"),
                      ("domutils", "GHSA-new", "high")]:
            scan.return_value = audit.DOMUTILS_HIGH | {extra}
            self.assertEqual(audit.main(None, None), 1)
        scan.side_effect = [audit.DOMUTILS_HIGH, set()]
        self.assertEqual(audit.main(None, "base"), 1)

    def test_npm_counts_the_advisory_once_across_parents(self):
        advisory = {"url": "https://github.com/advisories/GHSA-test", "severity": "high"}
        report = {
            "auditReportVersion": 2,
            "metadata": {"dependencies": {"total": 2}, "vulnerabilities": {"total": 2}},
            "vulnerabilities": {"parent": {"via": ["lib"]}, "lib": {"via": [advisory]}},
        }
        self.assertEqual(audit.findings(report, False), {("lib", "GHSA-test", "high")})
        del report["vulnerabilities"]["lib"]
        with self.assertRaises(ValueError):
            audit.findings(report, False)

    def test_rustsec_distinguishes_warnings_and_vulnerabilities(self):
        report = {
            "database": {"advisory-count": 10},
            "lockfile": {"dependency-count": 20},
            "vulnerabilities": {"count": 1, "list": [
                {"package": {"name": "lib"}, "advisory": {"id": "RUSTSEC-test"}},
            ]},
            "warnings": {"unmaintained": [{"package": {"name": "old"}}]},
        }
        self.assertEqual(audit.findings(report, True), {("lib", "RUSTSEC-test", "vulnerability")})
        report["database"]["advisory-count"] = 0
        with self.assertRaises(ValueError):
            audit.findings(report, True)

    @patch("dependency_audit.subprocess.run")
    def test_scanner_errors_cannot_pass(self, run):
        for code, output in [(2, b""), (1, b'{"error": {}}'), (0, b"not JSON")]:
            with self.subTest(code=code):
                run.return_value = subprocess.CompletedProcess([], code, stdout=output)
                with self.assertRaises((ValueError, RuntimeError)):
                    audit.scan("package-lock.json", {}, None)

    @patch("dependency_audit.subprocess.run")
    def test_offline_rustsec_scan_rejects_partial_results(self, run):
        run.return_value = subprocess.CompletedProcess([], 0, stdout=b"{}", stderr=b"error: missing data")
        with patch("builtins.print"), self.assertRaisesRegex(RuntimeError, "incomplete scan"):
            audit.scan("Cargo.lock", {}, Path("advisory-db"))
        command = run.call_args.args[0]
        self.assertIn("--no-fetch", command)
        self.assertIn("--no-yanked", command)

    @patch("dependency_audit.scan")
    @patch("dependency_audit.snapshot")
    @patch.object(audit, "LOCKS", ("Cargo.lock",))
    @patch.dict("os.environ", {"GITHUB_STEP_SUMMARY": ""})
    @patch("builtins.print")
    def test_pr_compares_both_revisions_and_full_scan_blocks_existing(self, log, snapshot, scan):
        snapshot.side_effect = lambda lock, revision: {"Cargo.lock": revision.encode()}
        scan.return_value = {("crate", "RUSTSEC-test", "vulnerability")}
        self.assertEqual(audit.main(None, "base"), 0)
        self.assertEqual(scan.call_count, 2)
        self.assertEqual(audit.main(None, None), 1)
        scan.side_effect = [scan.return_value, set()]
        self.assertEqual(audit.main(None, "base"), 1)
