-- Direction of travel the phone reports with a fix (degrees clockwise from north, null when it has none, e.g. standing
-- still). Clients use it to move the map marker smoothly between fixes; the server only stores and relays it.
ALTER TABLE positions ADD COLUMN heading real;
ALTER TABLE devices ADD COLUMN last_heading real;
