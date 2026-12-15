-- Outlier rejection (see docs/FIX_FILTER.md). Every uploaded fix is stored, but only 'accepted' rows feed the live map,
-- history, trips and geofences. 'held' fixes wait for confirmation; 'rejected' ones carry the reason and are pruned early.
ALTER TABLE positions
  ADD COLUMN status text NOT NULL DEFAULT 'accepted' CHECK (status IN ('accepted', 'held', 'rejected')),
  ADD COLUMN reject_reason text;
CREATE INDEX positions_device_accepted_idx ON positions (device_id, ts DESC) WHERE status = 'accepted';
