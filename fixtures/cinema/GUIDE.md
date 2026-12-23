Each screening is an ordered nonempty tuple of (format name, positive whole seconds).
The booth runs the items in order. Switching formats between neighbors takes two extra seconds.
There is no setup at the front or back. A program that exactly fills its slot fits.
Preview reports the same running time as booking. Its optional formats field counts distinct formats.
Preview only assesses length, while booking also requires the slot to be unoccupied.
The calendar maps slot names to programs. All slots have positive time limits, known to callers.
A move to a different slot transfers a booked program if booking there would succeed.
A move to itself succeeds exactly when there is a booking. Any rejected operation leaves the entire calendar intact.
Operations are sequential. No other process edits the calendar.
