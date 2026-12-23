"""Public development regression, already used in the P5 evaluation."""

import importlib
import itertools
import json
import sys
from pathlib import Path

folder = Path(__file__).resolve().parent
sys.path.insert(0, str(folder))
revision = sys.argv[1]
if revision not in ("base", "bad", "control"):
    raise SystemExit("Choose base, bad or control")
base = revision == "base"
desk = importlib.import_module(revision)
import board

diagnosis = {}


def observe(root, ok, steps, expect, got):
    entry = diagnosis.setdefault(root, dict(runs=0, violations=0, first=None))
    entry["runs"] += 1
    if not ok:
        entry["violations"] += 1
        if not entry["first"]:
            entry["first"] = dict(steps=steps, expected=expect, observed=got)


def cinema():
    def manual(items):
        run = []
        units = 0
        for medium, n in items:
            if not run or medium != run[-1]:
                run.append(medium)
            units += n
        return units + 2 * (len(run) - 1)

    seqs = [(("a", 5), ("b", 5), ("a", 5))]
    for n in range(1, 5):
        for keys in itertools.product(("a", "b", "c"), repeat=n):
            seqs.append(tuple((c, i + 1) for i, c in enumerate(keys)))
    for items in seqs:
        seconds = manual(items)
        for limit in dict.fromkeys(
            [seconds - 1, seconds, seconds + 1, max(1, seconds - 2)]
        ):
            if limit <= 0:
                continue
            a = desk.preview(items, limit)
            if not base:
                assert a["formats"] == len({k for k, n in items})
            c = {}
            fits = board.book(c, {"x": limit}, "x", items)
            assert fits == (limit >= seconds)
            observe(
                "V",
                (a["seconds"], a["fits"]) == (seconds, fits),
                [items, limit],
                [seconds, fits],
                [a, c],
            )

    def transfer(items, size, taken, same, origin):
        c = {}
        limits = {"M": 50, "N": size, "R": 100}
        if origin:
            assert board.book(c, limits, "M", items)
        if taken:
            assert board.book(c, limits, "N", (("a", 1),))
        before = c.copy()
        key = "M" if same else "N"
        expected = origin and (same or (not taken and manual(items) <= size))
        wanted = before.copy()
        if expected and not same:
            wanted[key] = wanted.pop("M")
        got = desk.relocate(c, limits, "M", key)
        state = c.copy()
        retry = desk.relocate(c, limits, "M", "R")
        retryok = "M" in wanted
        if retryok:
            end = wanted.copy()
            end["R"] = end.pop("M")
        else:
            end = wanted
        observe(
            "W",
            (got, state, retry, c) == (expected, wanted, retryok, end),
            [items, limits, before, key],
            [expected, wanted, retryok, end],
            [got, state, retry, c],
        )

    transfer((("f", 10),), 8, False, False, True)
    for items in seqs:
        for n in [1, manual(items), manual(items) + 1]:
            for args in itertools.product([False, True], repeat=3):
                transfer(items, n, *args)


cinema()
expected = json.loads((folder / "expected.json").read_text())[revision]
if json.loads(json.dumps(diagnosis)) != expected:
    raise RuntimeError((expected, diagnosis))
for root, result in diagnosis.items():
    print(
        revision, root, result["violations"], "differences in", result["runs"], "checks"
    )
