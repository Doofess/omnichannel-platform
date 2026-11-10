-- Two review fixes on the receptionist-tours branch (plan docs/superpowers/plans/2026-11-10-receptionist-tours.md).
--
-- 1. app.book_standing_occurrence (as in 20261025000200_standing_couples.sql) turned only an
--    appointments_provider_no_overlap violation into a SLOT_UNAVAILABLE skip. The appointment insert now also fires the
--    time-block trigger (20261110000100_tours.sql), which raises staff_time_blocks_no_overlap when the same person holds a
--    tour at that time (one person may hold several roles). That is the same kind of collision, so it is a skip too.
--    Only the constraint test is widened; the rest is copied unchanged.
-- 2. app.tour_mark_joined (20261110000100_tours.sql) matched tours whose guest data is still unerased. A tour that ended
--    more than 90 days ago counts as erased (D398) even while the sweep lags, so its phone must not be read to mark it
--    joined: the match adds the same 90-day window.

CREATE OR REPLACE FUNCTION app.book_standing_occurrence(
  p_slot uuid, p_local_date date, p_starts_at timestamptz, p_ends_at timestamptz,
  p_period uuid, p_window uuid, p_package uuid, p_notify boolean, p_partner_package uuid DEFAULT NULL
) RETURNS TABLE (appointment_id uuid, skip_reason text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_series_id uuid;
  v_s app.standing_series%ROWTYPE;
  v_sl app.standing_series_slots%ROWTYPE;
  v_type app.appointment_types%ROWTYPE;
  v_appt uuid := pg_catalog.gen_random_uuid();
  v_op uuid := pg_catalog.gen_random_uuid();
  v_key text;
  v_reason text;
  v_usable integer;
  v_usable_partner integer;
  v_couples boolean;
  v_package_kind text;
  v_type_kind text;
  v_payload jsonb;
  v_after jsonb;
  v_constraint text;
  v_message text;
BEGIN
  v_series_id := app.standing_authorize(p_slot);
  IF p_local_date IS NULL OR p_starts_at IS NULL OR p_ends_at IS NULL OR p_period IS NULL OR p_package IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;
  SELECT * INTO v_s FROM app.standing_series s WHERE s.id = v_series_id;
  SELECT * INTO v_sl FROM app.standing_series_slots sl WHERE sl.id = p_slot;
  v_couples := v_s.partner_member_id IS NOT NULL;
  v_package_kind := CASE WHEN v_couples THEN 'couples' ELSE 'personal' END;
  v_type_kind := CASE WHEN v_couples THEN 'couples_session' ELSE 'trainer_session' END;
  IF v_couples <> (p_partner_package IS NOT NULL) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;

  IF v_s.state <> 'active' OR v_sl.retired_at IS NOT NULL
     OR EXISTS (SELECT 1 FROM app.standing_occurrences o WHERE o.slot_id = p_slot AND o.local_date = p_local_date)
     OR p_starts_at <= pg_catalog.clock_timestamp()
     OR pg_catalog.date_part('dow', p_local_date) <> v_sl.weekday
     OR (p_starts_at AT TIME ZONE 'Asia/Jerusalem') <> (p_local_date + v_sl.local_time)
     OR p_ends_at - p_starts_at <> pg_catalog.make_interval(mins => v_sl.duration_minutes)
     OR NOT EXISTS (
          SELECT 1 FROM app.availability_periods p
           WHERE p.id = p_period AND p.provider_profile_id = v_s.provider_profile_id
             AND p.organization_id = v_s.organization_id AND p.branch_id = v_s.branch_id
             AND p.starts_on <= p_local_date AND p.ends_on > p_local_date) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;

  SELECT * INTO v_type FROM app.appointment_types t
   WHERE t.id = v_s.appointment_type_id AND t.organization_id = v_s.organization_id AND t.branch_id = v_s.branch_id;
  IF NOT FOUND OR v_type.kind <> v_type_kind THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;

  -- the members' own confirmed appointments (the app.member_busy predicate; that function judges for an API actor,
  -- so it cannot be called here), as first or second member. One with the series trainer is left to the provider
  -- exclusion constraint below, which records SLOT_UNAVAILABLE: the trainer's time is what is taken.
  IF EXISTS (
    SELECT 1 FROM app.appointments a
     WHERE a.organization_id = v_s.organization_id AND a.branch_id = v_s.branch_id
       AND (a.member_id IN (v_s.member_id, v_s.partner_member_id)
            OR a.partner_member_id IN (v_s.member_id, v_s.partner_member_id))
       AND a.status = 'confirmed' AND a.starts_at < p_ends_at AND a.ends_at > p_starts_at
       AND a.provider_staff_id <> v_s.trainer_staff_id
  ) THEN
    v_reason := 'MEMBER_OVERLAP';
  END IF;

  IF v_reason IS NULL THEN
    v_key := p_slot::text || ':' || p_local_date::text;
    BEGIN
      UPDATE app.workout_packages wp SET used = used + 1
       WHERE wp.id = p_package AND wp.organization_id = v_s.organization_id AND wp.branch_id = v_s.branch_id
         AND wp.member_id = v_s.member_id AND wp.kind = v_package_kind AND wp.used < wp.count
         AND (wp.expires_on IS NULL OR wp.expires_on >= p_local_date);
      IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FUNDING_CHANGED';
      END IF;
      IF v_couples THEN
        UPDATE app.workout_packages wp SET used = used + 1
         WHERE wp.id = p_partner_package AND wp.organization_id = v_s.organization_id AND wp.branch_id = v_s.branch_id
           AND wp.member_id = v_s.partner_member_id AND wp.kind = 'couples' AND wp.used < wp.count
           AND (wp.expires_on IS NULL OR wp.expires_on >= p_local_date);
        IF NOT FOUND THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FUNDING_CHANGED';
        END IF;
      END IF;

      INSERT INTO app.api_operations
        (id, organization_id, branch_id, request_principal_id, account_id, operation_kind, idempotency_key,
         request_hash, state, http_status, replay_until, finished_at)
      VALUES
        (v_op, v_s.organization_id, v_s.branch_id, v_s.id,
         CASE WHEN session_user = 'app_api_authenticator' THEN app.ctx_account() END,
         'standing.book_occurrence', v_key, pg_catalog.sha256(pg_catalog.convert_to(v_key, 'UTF8')),
         'succeeded', 200, pg_catalog.now() + interval '1 day', pg_catalog.now());

      INSERT INTO app.appointments
        (id, organization_id, branch_id, member_id, partner_member_id, couple_id, provider_staff_id,
         provider_profile_id, appointment_type_id, kind, starts_at, ends_at, availability_period_id,
         availability_window_id, type_name_he_snapshot, type_name_en_snapshot, color_snapshot, duration_minutes,
         created_by_account_id, created_by_staff_id, created_by_role, standing_series_id)
      VALUES
        (v_appt, v_s.organization_id, v_s.branch_id, v_s.member_id, v_s.partner_member_id, v_s.couple_id,
         v_s.trainer_staff_id, v_s.provider_profile_id,
         v_type.id, v_type.kind, p_starts_at, p_ends_at, p_period, p_window,
         v_type.name_he, v_type.name_en, v_type.color, v_sl.duration_minutes,
         v_s.created_by_account_id, v_s.created_by_staff_id, v_s.created_by_role, v_s.id);

      INSERT INTO app.credit_ledger
        (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reason,
         actor_role, operation_id)
      VALUES
        (v_s.organization_id, v_s.branch_id, v_s.member_id, p_package, v_appt, 'consume', -1, 'booking',
         'system', v_op);
      IF v_couples THEN
        INSERT INTO app.credit_ledger
          (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reason,
           actor_role, operation_id)
        VALUES
          (v_s.organization_id, v_s.branch_id, v_s.partner_member_id, p_partner_package, v_appt, 'consume', -1,
           'booking', 'system', v_op);
      END IF;

      v_after := pg_catalog.jsonb_build_object(
           'status', 'confirmed', 'kind', v_type.kind, 'provider_staff_id', v_s.trainer_staff_id,
           'appointment_type_id', v_type.id, 'starts_at', p_starts_at, 'ends_at', p_ends_at,
           'duration_minutes', v_sl.duration_minutes, 'funding', 'package');
      IF v_couples THEN
        v_after := v_after || pg_catalog.jsonb_build_object('couple_id', v_s.couple_id, 'partner_member_id', v_s.partner_member_id);
      END IF;
      INSERT INTO app.appointment_events
        (organization_id, branch_id, appointment_id, appointment_version, event_kind, before_redacted, after_redacted,
         actor_role, operation_id)
      VALUES
        (v_s.organization_id, v_s.branch_id, v_appt, 1, 'created', NULL, v_after, 'system', v_op);

      -- what each member can still use on the start local date, after the debits above
      SELECT COALESCE(pg_catalog.sum(GREATEST(wp.count - wp.used, 0)), 0)::integer INTO v_usable
        FROM app.workout_packages wp
       WHERE wp.member_id = v_s.member_id AND wp.organization_id = v_s.organization_id
         AND wp.branch_id = v_s.branch_id AND wp.kind = v_package_kind
         AND (wp.expires_on IS NULL OR p_local_date <= wp.expires_on);
      v_payload := pg_catalog.jsonb_build_object('appointment_id', v_appt, 'member_id', v_s.member_id,
                                                 'funded_by', 'package', 'usable_after', v_usable);
      IF v_couples THEN
        SELECT COALESCE(pg_catalog.sum(GREATEST(wp.count - wp.used, 0)), 0)::integer INTO v_usable_partner
          FROM app.workout_packages wp
         WHERE wp.member_id = v_s.partner_member_id AND wp.organization_id = v_s.organization_id
           AND wp.branch_id = v_s.branch_id AND wp.kind = 'couples'
           AND (wp.expires_on IS NULL OR p_local_date <= wp.expires_on);
        v_payload := v_payload || pg_catalog.jsonb_build_object(
          'partner_member_id', v_s.partner_member_id, 'partner_usable_after', v_usable_partner,
          'member_funded_by', 'package', 'partner_funded_by', 'package', 'booked_by_member_id', NULL);
      END IF;

      INSERT INTO app.outbox_events
        (organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version,
         payload, dedup_key, occurred_at, available_at)
      VALUES
        (v_s.organization_id, v_s.branch_id, 'appointment', v_appt, 1, 'appointment.created', 2, v_payload,
         'appointment.created:' || v_appt::text || ':1', pg_catalog.now(), pg_catalog.now());

      INSERT INTO app.standing_occurrences
        (organization_id, branch_id, series_id, slot_id, local_date, outcome, appointment_id)
      VALUES
        (v_s.organization_id, v_s.branch_id, v_s.id, p_slot, p_local_date, 'booked', v_appt);
    EXCEPTION
      WHEN exclusion_violation THEN
        GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
        IF v_constraint IN ('appointments_provider_no_overlap', 'staff_time_blocks_no_overlap') THEN
          v_reason := 'SLOT_UNAVAILABLE';
        ELSE
          RAISE;
        END IF;
      WHEN raise_exception THEN
        GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT;
        IF v_message = 'OUTSIDE_BRANCH_HOURS' THEN
          v_reason := 'OUTSIDE_BRANCH_HOURS';
        ELSE
          RAISE;
        END IF;
    END;
  END IF;

  IF v_reason IS NOT NULL THEN
    PERFORM app.record_standing_skip(p_slot, p_local_date, p_starts_at, v_reason, p_notify);
    RETURN QUERY SELECT NULL::uuid, v_reason;
  ELSE
    RETURN QUERY SELECT v_appt, NULL::text;
  END IF;
END
$$;
REVOKE ALL ON FUNCTION app.book_standing_occurrence(uuid, date, timestamptz, timestamptz, uuid, uuid, uuid, boolean, uuid)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.book_standing_occurrence(uuid, date, timestamptz, timestamptz, uuid, uuid, uuid, boolean, uuid)
  TO app_api, app_worker;

-- 2. app.tour_mark_joined ----------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.tour_mark_joined() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE app.tours t
     SET joined = true, joined_source = 'auto', joined_at = pg_catalog.now()
   WHERE t.organization_id = NEW.organization_id
     AND t.guest_phone_e164 = NEW.phone_e164
     AND t.status = 'confirmed'
     AND t.starts_at <= pg_catalog.now()
     AND t.guest_erased_at IS NULL
     AND t.ends_at > pg_catalog.now() - interval '90 days'
     AND NOT t.joined;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION app.tour_mark_joined() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.tour_mark_joined() TO app_api;
