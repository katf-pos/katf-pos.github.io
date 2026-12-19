-- KATF v18: several open accounts per table (already applied live)
-- * unique index tabs_one_open_per_table dropped
-- * tab_open: empty name on a busy table becomes 'زبون N'
-- * tab_move: no busy-table check
drop index if exists public.tabs_one_open_per_table;
