-- Household unit system. Positions, speeds and radii stay in metres and m/s everywhere; this only says how clients
-- show them (km and km/h, or miles and mph).
ALTER TABLE circles ADD COLUMN units text NOT NULL DEFAULT 'metric' CHECK (units IN ('metric', 'imperial'));
