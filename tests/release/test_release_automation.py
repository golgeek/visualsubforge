"""Release safety checks use synthetic GitHub responses and never contact GitHub."""
import os
import subprocess
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.append(str(Path(__file__).resolve().parents[2] / "scripts"))
import release_artifacts as artifacts
import release_gate as gate
import release_publish as publication

COMMIT = "a" * 40
OBJECT = "b" * 40
TAG = "v0.2.0"
BASE = "v0.1.1"
ENV = dict(GITHUB_REPOSITORY="owner/demo", GITHUB_REPOSITORY_ID="7", GITHUB_SHA=COMMIT,
           GITHUB_RUN_ID="11", GITHUB_EVENT_NAME="workflow_dispatch", GITHUB_REF="refs/heads/main",
           DEPLOY="enabled")


@patch.dict(os.environ, ENV)
class JobHistory(unittest.TestCase):
    @patch("release_gate.time.sleep")
    @patch("release_gate.subprocess.check_output")
    def test_retry_discards_partial_read_and_keeps_all_attempts(self, read, sleep):
        error = subprocess.CalledProcessError(1, "gh", output=b'partial', stderr=b'gh: Server Error (HTTP 502)')
        read.side_effect = [error, b'[{"total_count":2,"jobs":[{"id":1}]},{"total_count":2,"jobs":[{"id":7}]}]']
        self.assertEqual(gate.job_history(9), [{"id": 1}, {"id": 7}])
        sleep.assert_called_once_with(5)
        self.assertEqual(read.call_count, 2)
        for call in read.call_args_list:
            self.assertEqual(call.args[0], ["gh", "api", "--paginate", "--slurp",
                                           "repos/owner/demo/actions/runs/9/jobs?filter=all&per_page=25"])

    @patch("release_gate.time.sleep")
    def test_permanent_and_exhausted_failures_stop(self, sleep):
        for status, count in [(403, 1), (503, 3)]:
            error = subprocess.CalledProcessError(1, "gh", stderr=f"gh: Server Error (HTTP {status})".encode())
            with patch.object(gate, "api", side_effect=error) as read:
                with self.assertRaisesRegex(ValueError, "Could not read job history"):
                    gate.job_history(9)
                self.assertEqual(read.call_count, count)
        self.assertEqual(sleep.call_count, 2)

    @patch("release_gate.time.sleep")
    def test_matrix_growth_requires_a_consistent_reread(self, sleep):
        before = dict(total_count=1, jobs=[dict(id=1)])
        after = dict(total_count=2, jobs=[dict(id=2)])
        with patch.object(gate, "api", side_effect=[[before, after], [dict(before, total_count=2), after]]):
            self.assertEqual(gate.job_history(9), [{"id": 1}, {"id": 2}])
        sleep.assert_called_once_with(5)

    @patch("release_gate.time.sleep")
    def test_incomplete_or_duplicate_jobs_do_not_establish_provenance(self, sleep):
        page = dict(total_count=2, jobs=[dict(id=1)])
        for pages in ([], [page], [page, page], [page, dict(total_count=3, jobs=[dict(id=2)])]):
            with patch.object(gate, "api", return_value=pages):
                with self.assertRaisesRegex(ValueError, "inconsistent job history"):
                    gate.job_history(9)


@patch.dict(os.environ, ENV)
class ReleaseAdmission(unittest.TestCase):
    def setUp(self):
        self.ref = {"type": "tag", "sha": OBJECT}
        self.head = {"type": "commit", "sha": COMMIT}
        self.checks = [dict(id=i, path=f".github/workflows/{name}.yml", head_branch="main",
                            event="push", head_sha=COMMIT, conclusion="success")
                       for i, name in enumerate(("native", "checks"), start=1)]
        self.previous = [dict(tag_name=BASE, draft=False, published_at="2026-01-01")]
        self.policies = [dict(id=i, target="tag", enforcement="active") for i in [1, 2]]
        self.listener = dict(event="push", head_branch=TAG, head_sha=COMMIT, head_repository={"id": 7},
                             path=".github/workflows/release-tag.yml", display_title=f"Protected release {TAG}",
                             actor={"login": "maintainer"}, status="in_progress")
        self.jobs = [dict(id=i, name=name, conclusion="success" if i < 3 else "skipped")
                     for i, name in enumerate(("collect", "verify-mac", "controls", "draft", "website"))]
        scope = {"ref_name": {"include": ["refs/tags/v*"], "exclude": []}}
        self.responses = {
            "actions/workflows/release.yml/runs": [dict(workflow_runs=[{"id": 11}])],
            "git/ref/heads/main": dict(object=dict(self.head)),
            f"git/ref/tags/{TAG}": dict(object=self.ref),
            f"git/tags/{OBJECT}": dict(object=self.head),
            "releases": [self.previous],
            "actions/runs": [dict(workflow_runs=self.checks)],
            "actions/runs/10": self.listener,
            "collaborators/maintainer/permission": dict(permission="admin"),
            "rulesets": [self.policies],
            "rulesets/1": dict(conditions=scope, rules=[dict(type="creation")],
                               bypass_actors=[dict(actor_type="RepositoryRole", actor_id=5)]),
            "rulesets/2": dict(conditions=scope, rules=[dict(type="update"), dict(type="deletion")],
                               bypass_actors=[]),
            "actions/runs/9": dict(event="workflow_dispatch", path=".github/workflows/release.yml",
                                   head_branch="main", head_repository={"id": 7}, conclusion="success"),
            "actions/runs/9/jobs": [dict(jobs=self.jobs, total_count=len(self.jobs))],
            "pages": dict(build_type="workflow"),
            "actions/workflows/website.yml": dict(state="active"),
        }

        def lookup(path, **kwargs):
            return self.responses[path.split("?")[0]]

        self.enterContext(patch.object(gate, "api", side_effect=lookup))
        self.marker = self.enterContext(patch.object(Path, "read_text", return_value="9\n"))

    def automatic(self):
        return gate.prepare(TAG, False, OBJECT, "10")

    def test_manual_rehearsal_needs_no_tag_and_draft_never_publishes(self):
        self.policies.clear()
        self.assertEqual(gate.prepare(TAG, False, "", "")["mode"], "draft")
        del self.responses[f"git/ref/tags/{TAG}"]
        result = gate.prepare(TAG, True, "", "")
        self.assertEqual((result["mode"], result["tag_object"]), ("dry", ""))
        self.marker.assert_not_called()

    def test_protected_annotated_tag_and_lightweight_tag(self):
        self.assertEqual(self.automatic()["mode"], "publish")
        with patch.dict(self.listener, head_sha=OBJECT):
            self.assertEqual(self.automatic()["mode"], "publish")
        self.ref.update(self.head)
        self.assertEqual(gate.prepare(TAG, False, COMMIT, "10")["mode"], "publish")

    def test_same_commit_retag_and_wrong_commit_block_recheck(self):
        self.ref["sha"] = "c" * 40
        with self.assertRaisesRegex(ValueError, "object changed"):
            gate.recheck(TAG, OBJECT, BASE, automatic=False)
        self.ref["sha"] = OBJECT
        self.head["sha"] = "c" * 40
        with self.assertRaisesRegex(ValueError, "does not point"):
            gate.recheck(TAG, OBJECT, BASE, automatic=True)

    def test_invalid_or_non_increasing_tag(self):
        for tag in ("v0.02.0", "v0.0.1", BASE, "refs/tags/v0.2.0"):
            with self.subTest(tag=tag), self.assertRaises(ValueError):
                gate.prepare(tag, True, "", "")
        self.previous.append(dict(tag_name="v0.1.10", draft=False, published_at="2026-01-02"))
        with self.assertRaisesRegex(ValueError, "Previous published"):
            gate.recheck(TAG, OBJECT, BASE, automatic=True)

    def test_stale_main_and_failed_or_missing_main_checks(self):
        self.responses["git/ref/heads/main"]["object"]["sha"] = "c" * 40
        with self.assertRaisesRegex(ValueError, "main has moved"):
            self.automatic()
        self.responses["git/ref/heads/main"]["object"]["sha"] = COMMIT
        for result in (None, "cancelled", "failure"):
            self.checks[-1]["conclusion"] = result
            with self.assertRaisesRegex(ValueError, "not green"):
                self.automatic()
        self.checks.pop()
        with self.assertRaisesRegex(ValueError, "No main push"):
            self.automatic()

    def test_conflict_or_untrusted_dispatch(self):
        self.responses["actions/workflows/release.yml/runs"][0]["workflow_runs"].append({"id": 12})
        with self.assertRaisesRegex(ValueError, "Conflicting"):
            self.automatic()
        with patch.dict(os.environ, GITHUB_REF=f"refs/tags/{TAG}"), self.assertRaisesRegex(ValueError, "main"):
            self.automatic()

    def test_no_bypass_or_missing_rules(self):
        self.responses["rulesets/2"]["bypass_actors"].append(dict(actor_type="Team"))
        with self.assertRaisesRegex(ValueError, "no bypass"):
            self.automatic()
        self.policies.pop()
        with self.assertRaisesRegex(ValueError, "Missing active"):
            self.automatic()

    def test_unrelated_or_unauthorized_listener(self):
        self.responses["collaborators/maintainer/permission"]["permission"] = "write"
        with self.assertRaisesRegex(ValueError, "administrator"):
            self.automatic()
        self.listener["event"] = "workflow_dispatch"
        with self.assertRaisesRegex(ValueError, "supplied listener"):
            self.automatic()

    def test_rollout_requires_reviewed_signed_rehearsal_and_pages(self):
        self.responses["pages"]["build_type"] = "legacy"
        with self.assertRaisesRegex(ValueError, "Pages"):
            self.automatic()
        self.jobs[1]["conclusion"] = "skipped"
        with self.assertRaisesRegex(ValueError, "signed images"):
            self.automatic()
        self.marker.side_effect = FileNotFoundError
        with self.assertRaises(FileNotFoundError):
            self.automatic()

    def test_review_artifact_is_pinned_to_collect_output(self):
        with patch.object(artifacts, "api", return_value=[]), \
                patch.object(artifacts, "select_artifact", return_value={"id": 19}):
            for expected in ("18", ""):
                with self.assertRaisesRegex(ValueError, "replaced"):
                    artifacts.fetch([("verification", "review", expected)])


@patch.dict(os.environ, ENV)
class Publication(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.downloads = root / "downloads"
        self.downloads.mkdir()
        self.app = self.downloads / "app.dmg"
        self.app.write_bytes(b"signed")
        self.manifest = self.downloads / "SHA256SUMS"
        self.manifest.write_bytes(f"{publication.digest(self.app)}  app.dmg\n".encode())
        self.notes = root / "release.md"
        self.notes.write_bytes(b"Notes\n")
        self.args = (self.downloads, self.notes, publication.digest(self.manifest), publication.digest(self.notes))
        self.assets = [dict(name=p.name, id=i, size=p.stat().st_size, state="uploaded",
                            digest=f"sha256:{publication.digest(p)}") for i, p in enumerate([self.app, self.manifest])]
        self.release = dict(id=45, tag_name=TAG, draft=True, name="VisualSubForge 0.2.0", prerelease=False,
                            target_commitish=COMMIT, body="Notes\r\n", assets=self.assets)
        self.enterContext(patch.object(publication, "releases", return_value=[self.release]))
        self.remote = self.enterContext(patch.object(publication, "api", return_value=self.release))
        self.write = self.enterContext(patch.object(publication, "write_release"))
        self.upload = self.enterContext(patch.object(publication, "upload"))
        self.read = self.enterContext(patch.object(publication.subprocess, "check_output",
            side_effect=lambda command: self.notes.read_bytes() if command[0] == "node" else self.manifest.read_bytes()))
        self.enterContext(patch.object(publication, "rollout"))
        self.check = self.enterContext(patch.object(publication, "recheck"))

    def candidate(self, mode="publish"):
        publication.publish(TAG, OBJECT, BASE, mode, *self.args)

    def test_manual_partial_draft_fills_only_missing_assets(self):
        complete = dict(self.release, assets=list(self.assets))
        self.assets.pop()
        self.remote.side_effect = [self.release, complete]
        self.candidate("draft")
        self.upload.assert_called_once_with(45, self.manifest)
        self.write.assert_not_called()

    def test_stop_if_draft_published_or_replaced_between_uploads(self):
        for change in (dict(draft=False), dict(id=46)):
            with self.subTest(change=change):
                self.upload.reset_mock()
                self.release["assets"] = []
                self.remote.side_effect = [self.release, dict(self.release, **change)]
                with self.assertRaises(ValueError):
                    self.candidate()
                self.upload.assert_called_once_with(45, self.app)
                self.write.assert_not_called()

    def test_publish_only_verified_draft_then_check_public_state(self):
        self.remote.side_effect = [self.release, self.release, dict(self.release, draft=False)]
        self.candidate()
        self.assertEqual(self.check.call_count, 2)
        self.write.assert_called_once_with("PATCH", "releases/45",
                                           {"draft": False, "prerelease": False, "make_latest": "true"})
        self.upload.assert_not_called()

    def test_beta_publishes_without_taking_latest(self):
        tag = TAG + "-beta.12"
        self.release.update(tag_name=tag, prerelease=True, name="VisualSubForge " + tag[1:])
        self.remote.side_effect = [self.release, self.release, dict(self.release, draft=False)]
        publication.publish(tag, OBJECT, BASE, "publish", *self.args)
        self.write.assert_called_once_with("PATCH", "releases/45",
                                           {"draft": False, "prerelease": True, "make_latest": "false"})

    def test_failed_final_recheck_leaves_draft_unpublished(self):
        self.check.side_effect = [None, ValueError("main has moved")]
        with self.assertRaisesRegex(ValueError, "main has moved"):
            self.candidate()
        self.write.assert_not_called()

    def test_conflicting_release_or_asset_never_overwritten(self):
        for replacement in (dict(draft=False), dict(target_commitish="other"), dict(body="edited"),
                            dict(assets=[dict(self.assets[0], digest="sha256:wrong")]),
                            dict(assets=[dict(self.assets[0], size=123)]),
                            dict(assets=[dict(self.assets[0], name="unexpected")])):
            with self.subTest(change=replacement), patch.dict(self.release, replacement), self.assertRaises(ValueError):
                self.candidate()
        self.upload.assert_not_called()
        self.write.assert_not_called()

    def test_modified_download_and_remote_manifest_rejected(self):
        self.read.side_effect = [b"modified"]
        with self.assertRaisesRegex(ValueError, "Remote manifest"):
            self.candidate()
        self.app.write_bytes(b"other")
        with self.assertRaisesRegex(ValueError, "Invalid release file"):
            self.candidate()
        self.write.assert_not_called()

class DraftUpload(unittest.TestCase):
    @patch.dict(os.environ, GITHUB_REPOSITORY="owner/app", GH_TOKEN="test")
    @patch.object(publication, "HTTPSConnection")
    def test_stream_to_specific_release(self, connection):
        client = connection.return_value
        response = client.getresponse.return_value
        response.status = 201
        with tempfile.TemporaryDirectory() as directory:
            file = Path(directory) / "a+b.zip"
            file.write_bytes(b"test")

            def send(method, url, *, body, headers):
                self.assertEqual((method, url), ("POST", "/repos/owner/app/releases/45/assets?name=a%2Bb.zip"))
                self.assertEqual(headers["Content-Length"], "4")
                self.assertEqual(body.read(), b"test")

            client.request.side_effect = send
            publication.upload(45, file)
            self.assertEqual(connection.call_args.args[0], "uploads.github.com")
            client.request.assert_called_once()
            client.close.assert_called_once()
            response.status = 422
            with self.assertRaisesRegex(ValueError, "HTTP 422"):
                publication.upload(45, file)


@patch.dict(os.environ, ENV)
class BetaRelease(unittest.TestCase):
    @patch("release_gate.releases")
    @patch("release_gate.api")
    def test_promote_latest_source_and_keep_cumulative_notes(self, api, releases):
        releases.return_value = [dict(tag_name=t, draft=False, published_at="now")
                                 for t in (BASE, TAG + "-beta.10", TAG + "-beta.2")]
        self.assertEqual(gate.previous_tag(TAG + "-beta.11"), BASE)
        with self.assertRaises(ValueError):
            gate.previous_tag(TAG + "-beta.9")
        api.return_value = {"object": {"sha": COMMIT, "type": "commit"}}
        self.assertEqual(gate.previous_tag(TAG), BASE)
        api.assert_called_once_with("git/ref/tags/" + TAG + "-beta.10")
        api.return_value = {"object": {"sha": OBJECT, "type": "commit"}}
        with self.assertRaisesRegex(ValueError, "main commit"):
            gate.previous_tag(TAG)

    @patch("release_publish.write_release")
    @patch("release_publish.releases", return_value=[])
    def test_channel_locked_on_creation_and_resume(self, releases, write):
        tag = TAG + "-beta.1"
        publication.draft(tag, COMMIT, "notes")
        fields = write.call_args.args[2]
        self.assertIs(fields["prerelease"], True)
        with self.assertRaisesRegex(ValueError, "Release state"):
            publication.verify({**fields, "prerelease": False}, tag, COMMIT, "notes", {})
