from board import book, duration

def preview(items, limit):
    elapsed = duration(items)
    return {"seconds": elapsed, "fits": elapsed <= limit}

def relocate(calendar, limits, origin, target):
    if origin == target:
        return origin in calendar
    if origin not in calendar or target in calendar:
        return False
    if not book(calendar, limits, target, calendar[origin]):
        return False
    del calendar[origin]
    return True
