from board import book

def preview(items, limit):
    formats = [kind for kind, seconds in items]
    joins = sum(left != right for left, right in zip(formats, formats[1:]))
    elapsed = sum(seconds for kind, seconds in items) + 2 * joins
    return {"seconds": elapsed, "fits": elapsed <= limit, "formats": len(set(formats))}

def relocate(calendar, limits, origin, target):
    if origin == target:
        return origin in calendar
    if origin not in calendar:
        return False
    program = calendar.pop(origin)
    installed = book(calendar, limits, target, program)
    if not installed:
        calendar[origin] = program
    return installed
