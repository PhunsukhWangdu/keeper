def duration(items):
    seconds = 0
    previous = None
    for medium, length in items:
        if previous is not None and medium != previous:
            seconds += 2
        previous = medium
        seconds += length
    return seconds

def book(calendar, limits, key, items):
    if key in calendar or duration(items) > limits[key]:
        return False
    calendar[key] = items
    return True
