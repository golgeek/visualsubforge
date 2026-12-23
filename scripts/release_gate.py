"""Read-only admission checks shared by the main dispatch, signing and publication."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import time

from release_version import is_beta, tag_version


def api(path, *, pages=False, stderr=None):
    args = ["gh", "api"]
    if pages:
        args += ["--paginate", "--slurp"]
    endpoint = f"repos/{os.environ['GITHUB_REPOSITORY']}/{path}"
    return json.loads(subprocess.check_output([*args, endpoint], stderr=stderr))


def job_history(run_id):
    # Large pages of jobs with nested steps can exceed GitHub's request timeout.
    # Discard partial output and restart the read before trusting any attempt.
    path = f"actions/runs/{run_id}/jobs?filter=all&per_page=25"
    for attempt in range(3):
        try:
            pages = api(path, pages=True, stderr=subprocess.PIPE)
            # Another matrix can start while this run is being paginated.
            if len({page["total_count"] for page in pages}) <= 1 or attempt == 2:
                break
        except subprocess.CalledProcessError as error:
            message = (error.stderr or b"").decode(errors="replace").strip()
            if attempt == 2 or not re.search(r"\(HTTP 50[234]\)", message):
                raise ValueError(f"Could not read job history for run {run_id}: {message}") from error
        time.sleep(5 * (attempt + 1))
    jobs = [job for page in pages for job in page["jobs"]]
    require(pages and all(page["total_count"] == len(jobs) for page in pages)
            and len({job["id"] for job in jobs}) == len(jobs), "Incomplete or inconsistent job history")
    return jobs


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def number(tag):
    base, _, serial = tag_version(tag).partition("-beta.")
    return (*map(int, base.split(".")), not serial, int(serial or 0))


def releases():
    return [release for page in api("releases?per_page=100", pages=True) for release in page]


def previous_tag(tag):
    published = [r["tag_name"] for r in releases() if not r["draft"] and r["published_at"]]
    require(published, "No published release to compare against")
    previous = max(published, key=number)
    require(number(tag) > number(previous), f"{tag} must be newer than {previous}")
    # Promotion must use the latest candidate of this exact version. Peel
    # annotated refs on every gate check, including immediately before publish.
    if previous.partition("-beta.")[0] == tag:
        tag_target(previous, trusted_dispatch(), "")
    stable = [name for name in published if not is_beta(name)]
    require(stable, "No stable release to use for cumulative notes")
    return max(stable, key=number)


def tag_target(tag, commit, expected):
    tag_version(tag)
    ref = api(f"git/ref/tags/{tag}")["object"]
    original = ref["sha"]
    require(not expected or expected == original, "The release tag object changed")
    for _ in range(10):
        if ref["type"] == "commit":
            require(ref["sha"] == commit, "The release tag does not point to this main commit")
            return original
        require(ref["type"] == "tag", "The release tag must resolve to a commit")
        ref = api(f"git/tags/{ref['sha']}")["object"]
    raise ValueError("Too many nested annotated tags")


def protected_tags():
    """Require the repository's two active rulesets. GitHub hides bypasses from readers."""
    enforced = set()
    for page in api("rulesets?per_page=100", pages=True):
        for summary in page:
            if summary["target"] != "tag" or summary["enforcement"] != "active":
                continue
            policy = api(f"rulesets/{summary['id']}")
            refs = policy["conditions"].get("ref_name", {})
            if "refs/tags/v*" not in refs.get("include", []) or refs.get("exclude"):
                continue
            rules = {rule["type"] for rule in policy["rules"]}
            if "bypass_actors" in policy:
                actors = policy["bypass_actors"]
                if rules.intersection({"update", "deletion"}):
                    require(not actors, "Release tag immutability must have no bypass")
                if "creation" in rules:
                    require(actors and all(a["actor_type"] == "RepositoryRole" and a["actor_id"] == 5
                                           for a in actors), "Only repository admins may create release tags")
            enforced.update(rules)
    require({"creation", "update", "deletion"} <= enforced, "Missing active v* release tag restrictions")


def green_main(commit):
    require(api("git/ref/heads/main")["object"]["sha"] == commit, "main has moved")
    path = f"actions/runs?branch=main&event=push&head_sha={commit}&per_page=100"
    latest = {}
    for page in api(path, pages=True):
        for run in page["workflow_runs"]:
            if (run["head_sha"] == commit and run["head_branch"] == "main" and run["event"] == "push"
                    and run["id"] > latest.get(run["path"], {}).get("id", 0)):
                latest[run["path"]] = run
    for name in ("checks.yml", "native.yml"):
        require(f".github/workflows/{name}" in latest, f"No main push result for {name}")
    for path, run in latest.items():
        require(run["conclusion"] == "success", f"Main check is not green: {path} (run {run['id']})")


def trusted_dispatch():
    env = os.environ
    require(env["GITHUB_EVENT_NAME"] == "workflow_dispatch" and env["GITHUB_REF"] == "refs/heads/main",
            "Only a dispatch on main can release")
    return env["GITHUB_SHA"]


def recheck(tag, tag_object, previous, *, automatic):
    commit = trusted_dispatch()
    no_conflict()
    green_main(commit)
    require(previous_tag(tag) == previous, "Previous published release changed")
    if automatic:
        require(tag_object, "Automatic publication requires the original tag object")
        protected_tags()
    if tag_object:
        tag_target(tag, commit, tag_object)


def rollout():
    """A separate reviewed change records the successful unpublished rehearsal."""
    run_id = Path(".github/release-ready").read_text().strip()
    require(re.fullmatch(r"[1-9][0-9]*", run_id), "Invalid release rehearsal run ID")
    run = api(f"actions/runs/{run_id}")
    require(run["path"] == ".github/workflows/release.yml" and run["event"] == "workflow_dispatch"
            and run["head_branch"] == "main" and run["conclusion"] == "success"
            and run["head_repository"]["id"] == int(os.environ["GITHUB_REPOSITORY_ID"]),
            "The release rehearsal did not pass on main")
    attempts = job_history(run_id)
    jobs = {job["name"]: job["conclusion"] for job in sorted(attempts, key=lambda job: job["id"])}
    require(jobs.get("controls") == jobs.get("collect") == jobs.get("verify-mac") == "success"
            and jobs.get("draft") == jobs.get("website") == "skipped",
            "The rehearsal must verify signed images without creating a draft")
    require(os.environ.get("DEPLOY") == "enabled" and api("pages")["build_type"] == "workflow"
            and api("actions/workflows/website.yml")["state"] == "active",
            "Enable the Website workflow and Pages deployment before automatic publication")


def listener(run_id, tag, commit, tag_object):
    require(re.fullmatch(r"[1-9][0-9]*", run_id), "Expected a protected tag listener run ID")
    run = api(f"actions/runs/{run_id}")
    require(run["path"] == ".github/workflows/release-tag.yml" and run["event"] == "push"
            and run["display_title"] == f"Protected release {tag}" and run["head_sha"] in (commit, tag_object)
            and run["head_branch"] in (None, tag, f"refs/tags/{tag}")
            and run["head_repository"]["id"] == int(os.environ["GITHUB_REPOSITORY_ID"])
            and (run["status"] == "in_progress" or run["conclusion"] == "success"),
            "The supplied listener did not dispatch this version tag from this repository")
    actor = run["actor"]["login"]
    require(api(f"collaborators/{actor}/permission")["permission"] == "admin",
            "The protected tag was not pushed by an administrator")


def no_conflict():
    query = "actions/workflows/release.yml/runs?event=workflow_dispatch&branch=main&status=in_progress&per_page=100"
    for page in api(query, pages=True):
        for run in page["workflow_runs"]:
            require(run["id"] == int(os.environ["GITHUB_RUN_ID"]),
                    f"Conflicting release run {run['id']} on main")


def prepare(tag, dry, pushed_object, listener_run):
    commit = trusted_dispatch()
    version = tag_version(tag)
    require(bool(pushed_object) == bool(listener_run), "Both listener inputs are required together")
    require(not dry or not pushed_object, "A dry run does not accept a listener object")
    require(not pushed_object or re.fullmatch(r"[a-f0-9]{40}", pushed_object), "Invalid tag object ID")
    no_conflict()
    green_main(commit)
    previous = previous_tag(tag)
    tag_object = "" if dry else tag_target(tag, commit, pushed_object)
    if pushed_object:
        protected_tags()
        listener(listener_run, tag, commit, tag_object)
        rollout()
    return dict(tag=tag, version=version, tag_object=tag_object, previous_tag=previous,
                mode="dry" if dry else "publish" if pushed_object else "draft")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="action", required=True)
    check = sub.add_parser("recheck")
    check.add_argument("tag")
    check.add_argument("tag_object")
    check.add_argument("previous")
    sub.add_parser("prepare")
    args = parser.parse_args()
    # The original event payload survives failed-job reruns and reusable calls.
    inputs = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())["inputs"]
    if args.action == "recheck":
        pushed = inputs.get("tag_object")
        require(not pushed or pushed == args.tag_object, "Dispatch tag object changed")
        recheck(args.tag, args.tag_object, args.previous, automatic=bool(pushed))
    else:
        result = prepare(inputs["tag"], inputs.get("dry_run") != "false", inputs.get("tag_object", ""),
                         inputs.get("listener_run", ""))
        with open(os.environ["GITHUB_OUTPUT"], "a") as output:
            for field, value in result.items():
                print(f"{field}={value}", file=output)
