-- Checks the constraint 20261222092416_ai_usage_held_charges.sql added to ai_usage_events NOT VALID.
-- Every row from before it holds nothing, so this finds nothing. It is a file of its own because a
-- transaction keeps its locks: in that file the scan would run under the exclusive lock its new
-- columns took, and here the table is read and written while it runs.

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.ai_usage_events
  VALIDATE CONSTRAINT ai_usage_events_held_credits_check;

COMMIT;
