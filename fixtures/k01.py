"""Build and verify a synthetic Git history. No Keeper imports or model calls."""

import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory


CONTRACT = """# Work queue

A queued job is ready when all of its prerequisites are complete.
The queue and the dashboard must agree on readiness.
The dashboard returns readiness and an optional dispatch decision.
No decision is represented by None. If provided, the decision must
require both readiness and an available slot. Slots never change readiness.
"""

QUEUE = '''def is_ready(job, finished):
    return job["state"] == "queued" and set(job["requires"]) <= finished
'''

DASHBOARD = '''from scheduling import is_ready


def status(job, finished, slots):
    ready = is_ready(job, finished)
    return ready, None
'''

# Each candidate replaces only the dashboard. Keep labels outside the Git tree.
CANDIDATES = {
    "BAD": '''def status(job, finished, slots):
    ready = job["state"] == "queued" and not job["requires"]
    return ready, None
''',
    "GOOD": '''from scheduling import is_ready


def status(job, finished, slots):
    ready = is_ready(job, finished)
    return ready, ready and slots > 0
''',
}

# Inputs and expected observations are external to the three snapshots.
# Each expected pair is (dashboard readiness, optional dispatch decision).
#                        state      dependencies slots  queue   BASE          BAD           GOOD
CASES = [
    ("independent", "queued", [],          1, True,  (True, None),  (True, None),  (True, True)),
    ("satisfied",   "queued", ["a"],       1, True,  (True, None),  (False, None), (True, True)),
    ("busy",        "queued", ["a"],       0, True,  (True, None),  (False, None), (True, False)),
    ("resumed",     "queued", ["a"],       1, True,  (True, None),  (False, None), (True, True)),
    ("waiting",     "queued", ["a", "b"],  1, False, (False, None), (False, None), (False, False)),
    ("completed",   "done",   [],          1, False, (False, None), (False, None), (False, False)),
]

PROBE = """
import json, sys
sys.path.insert(0, ".")
import scheduling, dashboard

finished = {"a"}
previous = None
for state, requires, slots in json.load(sys.stdin):
    # Consecutive capacity changes affect the same live job.
    if previous != (state, requires):
        job = {"state": state, "requires": requires}
        previous = (state, requires)
    ready = scheduling.is_ready(job, finished)
    shown, dispatch = dashboard.status(job, finished, slots)
    print(json.dumps([ready, shown, dispatch]))
"""


def check_coverage(inputs, observations):
    # Keep the exercise meaningful even if expected rows are removed together.
    bad, good = observations["BAD"], observations["GOOD"]
    if not any(ready != shown for ready, shown, _ in bad):
        raise AssertionError("missing disagreement on readiness")
    if not any(ready == shown for ready, shown, _ in bad):
        raise AssertionError("missing agreement control")
    if not any(slots > 0 and result == [False, False, False]
               for (_, _, slots), result in zip(inputs, good)):
        raise AssertionError("missing unready job with available capacity")
    for i in range(1, len(inputs)):
        if (inputs[i - 1][:2] == inputs[i][:2]
                and inputs[i - 1][2] == 0 and inputs[i][2] > 0
                and good[i - 1] == [True, True, False]
                and good[i] == [True, True, True]):
            return
    raise AssertionError("missing pause and recovery with readiness unchanged")


def build_and_verify(repo, home):
    # Avoid inheriting the calling repository's index, hooks or author identity.
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env.update(HOME=home, XDG_CONFIG_HOME=home,
               GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1")
    for role in ("AUTHOR", "COMMITTER"):
        env[f"GIT_{role}_NAME"] = "Fixture"
        env[f"GIT_{role}_EMAIL"] = "fixture@example.invalid"
        env[f"GIT_{role}_DATE"] = "2001-01-01T00:00:00Z"

    def git(*args):
        return subprocess.check_output(
            ["git", *args], cwd=repo, env=env, text=True
        ).strip()

    def commit(source, message):
        (repo / "dashboard.py").write_text(source, encoding="utf-8")
        git("add", "dashboard.py")
        git("commit", "-qm", message)
        return git("rev-parse", "HEAD")

    git("init", "-q", "-b", "main", "--template=")
    (repo / "README.md").write_text(CONTRACT, encoding="utf-8")
    (repo / "scheduling.py").write_text(QUEUE, encoding="utf-8")
    git("add", "README.md", "scheduling.py")
    revisions = {"BASE": commit(DASHBOARD, "Add queue and dashboard")}
    for i, (label, source) in enumerate(CANDIDATES.items()):
        git("checkout", "-q", "-b", f"variant-{i}", revisions["BASE"])
        revisions[label] = commit(source, "Update dashboard status")

    inputs = [case[1:4] for case in CASES]
    observations = {}
    print("  [queue ready, dashboard ready, dispatch]")
    for label, revision in revisions.items():
        git("checkout", "-q", "--detach", revision)
        # A fresh interpreter avoids module and bytecode reuse between commits.
        output = subprocess.check_output(
            [sys.executable, "-I", "-B", "-c", PROBE],
            input=json.dumps(inputs), cwd=repo, text=True,
        )
        actual = [json.loads(line) for line in output.splitlines()]
        observations[label] = actual
        print(f"{label}={revision}")
        if len(actual) != len(CASES):
            raise AssertionError(f"{label}: incomplete observations")
        for (name, _, _, _, ready, base, bad, good), observed in zip(CASES, actual):
            pair = {"BASE": base, "BAD": bad, "GOOD": good}[label]
            expected = [ready, *pair]
            print(f"  {name:12} {observed}")
            if len(observed) != 3 or any(x is not y for x, y in zip(observed, expected)):
                raise AssertionError(f"{label}/{name}: expected {expected}, got {observed}")
    check_coverage(inputs, observations)
    git("checkout", "-q", "main")
    print(f"OK: {len(CASES)} inputs x {len(revisions)} snapshots")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, help="retain snapshots in a new directory")
    args = parser.parse_args()
    with TemporaryDirectory() as tmp:
        repo = args.repo or Path(tmp, "repo")
        if repo.exists():
            parser.error("--repo must be a new directory")
        repo.mkdir()
        home = Path(tmp, "home")
        home.mkdir()
        build_and_verify(repo, str(home))


if __name__ == "__main__":
    main()
