-- D183: consultant periods are 'weekly_ahead' (one week long, locked a week earlier than a trainer week) and the
-- two-week cycle anchor is gone. Nothing has launched, so no two_weekly row should exist; if one does, converting it
-- is a person's decision, not this migration's.

-- 1. Guard: no silent data conversion ----------------------------------------------------------------

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM app.availability_periods WHERE period_kind = 'two_weekly')
     OR EXISTS (SELECT 1 FROM app.availability_templates WHERE period_kind = 'two_weekly') THEN
    RAISE EXCEPTION 'two_weekly rows exist';
  END IF;
END
$$;

-- 2. The cycle anchor ---------------------------------------------------------------------------------

DROP TRIGGER availability_periods_anchor ON app.availability_periods;
DROP TRIGGER availability_periods_anchor_update ON app.availability_periods;
DROP FUNCTION app.check_period_anchor();
ALTER TABLE app.branch_pilot_settings DROP CONSTRAINT IF EXISTS branch_pilot_settings_consultant_anchor_sunday_check;
ALTER TABLE app.branch_pilot_settings DROP COLUMN consultant_anchor_sunday;

-- 3. Kinds --------------------------------------------------------------------------------------------

ALTER TABLE app.availability_templates DROP CONSTRAINT availability_templates_kind_check;
ALTER TABLE app.availability_templates
  ADD CONSTRAINT availability_templates_kind_check CHECK (period_kind IN ('weekly', 'weekly_ahead'));
ALTER TABLE app.availability_periods DROP CONSTRAINT availability_periods_kind_check;
ALTER TABLE app.availability_periods
  ADD CONSTRAINT availability_periods_kind_check CHECK (period_kind IN ('weekly', 'weekly_ahead'));

-- 4-6. Every period is one week; the lock is Friday 12:00 and the reminder Wednesday 18:00 local time, ---
-- two days (weekly) or nine days (weekly_ahead) before the start, the reminder two days earlier still. --

ALTER TABLE app.availability_periods DROP CONSTRAINT availability_periods_ends_on_check;
ALTER TABLE app.availability_periods
  ADD CONSTRAINT availability_periods_ends_on_check CHECK (ends_on = starts_on + 7);

ALTER TABLE app.availability_periods DROP CONSTRAINT availability_periods_locks_at_check;
ALTER TABLE app.availability_periods
  ADD CONSTRAINT availability_periods_locks_at_check
  CHECK (locks_at = ((starts_on - CASE period_kind WHEN 'weekly_ahead' THEN 9 ELSE 2 END) + time '12:00')
                    AT TIME ZONE 'Asia/Jerusalem');

ALTER TABLE app.availability_periods DROP CONSTRAINT availability_periods_lock_reminder_at_check;
ALTER TABLE app.availability_periods
  ADD CONSTRAINT availability_periods_lock_reminder_at_check
  CHECK (lock_reminder_at = ((starts_on - CASE period_kind WHEN 'weekly_ahead' THEN 11 ELSE 4 END) + time '18:00')
                            AT TIME ZONE 'Asia/Jerusalem');

-- 7. Day offsets: 0..6 for both kinds, so the column CHECKs replace the kind-dependent triggers ----------

DROP TRIGGER availability_template_windows_offset ON app.availability_template_windows;
DROP TRIGGER availability_override_windows_offset ON app.availability_override_windows;
DROP FUNCTION app.check_window_offset();
DROP TRIGGER availability_periods_kind_offsets ON app.availability_periods;
DROP TRIGGER availability_templates_kind_offsets ON app.availability_templates;
DROP FUNCTION app.check_kind_change_offsets();

ALTER TABLE app.availability_template_windows DROP CONSTRAINT availability_template_windows_day_offset_check;
ALTER TABLE app.availability_template_windows
  ADD CONSTRAINT availability_template_windows_day_offset_check CHECK (day_offset BETWEEN 0 AND 6);
ALTER TABLE app.availability_override_windows DROP CONSTRAINT availability_override_windows_day_offset_check;
ALTER TABLE app.availability_override_windows
  ADD CONSTRAINT availability_override_windows_day_offset_check CHECK (day_offset BETWEEN 0 AND 6);

-- 8. The kind follows the provider. SECURITY DEFINER and search_path are restated: CREATE OR REPLACE ------
-- resets attributes that are not (see 20261020000200_period_publication.sql, which made it SECURITY DEFINER).

CREATE OR REPLACE FUNCTION app.check_period_kind() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_kind text;
BEGIN
  SELECT pp.provider_kind INTO v_kind FROM app.provider_profiles pp
    WHERE pp.organization_id = NEW.organization_id AND pp.branch_id = NEW.branch_id
      AND pp.id = NEW.provider_profile_id
    FOR SHARE OF pp;
  IF NOT FOUND THEN
    RETURN NEW;  -- the FK reports the missing provider
  END IF;
  IF NEW.period_kind IS DISTINCT FROM (CASE v_kind WHEN 'trainer' THEN 'weekly' ELSE 'weekly_ahead' END) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;
  RETURN NEW;
END
$$;
