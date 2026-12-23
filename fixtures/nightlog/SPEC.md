A night log starts empty. Each observation has a sensor name, a positive integer serial, and an integer reading.
A sensor labels its own observations in order. Sensor names are lowercase letters. Serials start afresh per sensor.
Save the first arrival for each sensor and serial. Ignore later deliveries of that same observation, even if the reading differs.
A batch may contain multiple sensors, and the receiver can retry any part of any batch. Use arrival order.
The import result counts newly saved observations. Lookup returns the saved reading, or null when absent.
The log can only be inspected through lookup and count. The caller does not edit accepted objects.
