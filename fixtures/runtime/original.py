def handle(job, saved, events, stop):
    if job in saved:
        return
    if stop == 'before':
        raise InterruptedError()
    events.append(job)
    saved.add(job)
    if stop == 'after':
        raise InterruptedError()


def first(rows):
    return next(rows)
