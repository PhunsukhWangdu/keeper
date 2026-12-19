def handle(job, saved, events, stop):
    if job in saved:
        return
    if stop == 'before':
        raise InterruptedError()
    events.append(job)
    if stop == 'after':
        raise InterruptedError()
    saved.add(job)


def first(rows):
    return list(rows)[0]
