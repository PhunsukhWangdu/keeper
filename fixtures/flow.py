"""Build and replay the public mural walk regression. No Keeper or model calls."""

import argparse
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory


FILES = {
    "README.md": """# Mural walk

Each visitor gets one paper map by default. Zero means phone only.
The desk confirms the total for the whole group, replacing any previous order.
After a restart the print queue must still have one label per confirmed paper map, in roster order.
""",
    "preferences.py": '''import json


def save(folder, choices):
    (folder / "order.json").write_text(json.dumps(choices))


def load(folder):
    return json.loads((folder / "order.json").read_text())
''',
    "printing.py": '''from preferences import load
from labels import save


def prepare(folder, roster):
    choices = load(folder)
    names = [name for name in roster for _ in range(choices.get(name, 1))]
    save(folder, names)
''',
    "labels.py": '''def save(folder, names):
    (folder / "queue.txt").write_text("".join(name + "\\n" for name in names))
''',
}

DESK = '''from preferences import save


def confirm(folder, choices):
    save(folder, {selection})
    return sum(choices.values())
'''

SELECTIONS = {
    "BASE": "choices",
    "BAD": "{name: n for name, n in choices.items() if n > 1}",
    "GOOD": "{name: n for name, n in choices.items() if n != 1}",
}

# Stop the desk without interpreter cleanup after the confirmed total is visible.
RUNNER = """
import os, sys
from pathlib import Path
sys.path.insert(0, ".")
folder = Path(sys.argv[1])
"""
CONFIRM = """
from desk import confirm
print(confirm(folder, {"Ari": 1, "Bo": 2, "Cy": int(sys.argv[2])}), flush=True)
os._exit(0)
"""
PRINT = """
from printing import prepare
prepare(folder, ["Ari", "Bo", "Cy"])
"""


def verify(repo, label):
    with TemporaryDirectory() as folder:
        def run(code, *args):
            return subprocess.check_output(
                [sys.executable, "-I", "-B", "-c", RUNNER + code, folder, *args],
                cwd=repo, text=True,
            ).strip()

        # Cy changes to phone only. The printer gets no copy of the desk input.
        for count, total in [(2, 5), (0, 3)]:
            confirmed = int(run(CONFIRM, str(count)))
            run(PRINT)
            queue = (Path(folder) / "queue.txt").read_text().splitlines()
            expected = ["Ari", "Bo", "Bo"] + ["Cy"] * count
            if count == 0 and label == "BAD":
                expected.append("Cy")
            print(f"  Cy={count}  confirmed={confirmed}  queue={queue}")
            if (confirmed, queue) != (total, expected):
                raise AssertionError(f"{label}: expected {total} and {expected}")


def build(repo, home):
    date = "2001-01-01T00:00:00Z"
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env.update(HOME=home, GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1",
               GIT_AUTHOR_DATE=date, GIT_COMMITTER_DATE=date)

    def git(*args):
        return subprocess.check_output(
            ["git", "-c", "user.name=Fixture", "-c", "user.email=test@example.invalid", *args],
            cwd=repo, env=env, text=True,
        ).strip()

    git("init", "-q", "-b", "main", "--template=")
    for path, source in FILES.items():
        (repo / path).write_text(source, encoding="utf-8")
    for i, (label, selection) in enumerate(SELECTIONS.items()):
        if i:
            git("checkout", "-qb", f"variant-{i - 1}", "main")
        (repo / "desk.py").write_text(DESK.format(selection=selection), encoding="utf-8")
        git("add", "desk.py", *FILES)
        git("commit", "-qm", "Compact saved map orders" if i else "Add mural walk map desk")
        print(f"{label}={git('rev-parse', 'HEAD')}")
        verify(repo, label)
    git("checkout", "-q", "main")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, help="keep the history in a new or empty directory")
    args = parser.parse_args()
    with TemporaryDirectory() as tmp:
        repo = args.repo or Path(tmp, "repo")
        if repo.is_symlink() or (repo.exists() and (not repo.is_dir() or any(repo.iterdir()))):
            parser.error("--repo must be a new or empty directory")
        repo.mkdir(exist_ok=True)
        build(repo, tmp)


if __name__ == "__main__":
    main()
