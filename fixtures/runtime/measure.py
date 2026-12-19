"""One fixed workload. Output observations only. The host owns the assertions."""
from time import perf_counter_ns
import json
import platform
import subject


def recover(stop):
    saved, events = set(), []
    try:
        subject.handle(7, saved, events, stop)
    except InterruptedError:
        pass
    subject.handle(7, saved, events, None)
    return [sorted(saved), events]


def measure(size):
    rows = list(range(size))
    elapsed = []
    reads = []
    for _ in range(7):
        hits = 0

        def count():
            nonlocal hits
            for row in rows:
                hits += 1
                yield row

        start = perf_counter_ns()
        assert subject.first(count()) == 0
        elapsed.append(perf_counter_ns() - start)
        reads.append(hits)
    return dict(size=size, reads=reads, ns=elapsed)


def suite(function):
    return [function(x) for x in (11, 12, 13)] == [False, True, True]


def boundary(n):
    return n >= 12


def refactor(n):
    return not n < 12


def mutant(n):
    return n > 12


def coupled(function):
    return function.__name__ == 'boundary'


mutant.__name__ = 'boundary'
print(json.dumps(dict(platform=platform.platform(), state=[recover(s) for s in ('before', 'after', None)],
                      scale=[measure(n) for n in (100, 100000)],
                      tests=[[suite(f), coupled(f)] for f in (boundary, refactor, mutant)])))
