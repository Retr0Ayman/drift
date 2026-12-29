-- Appid lookups (discographySweep.ts's unseen(), db.ts's existingAppidOwners)
-- had no index, so each one scanned the whole games table. The sweep can do up
-- to 8 per tick, 4 ticks an hour.
CREATE INDEX IF NOT EXISTS idx_games_appid ON games(appid);
