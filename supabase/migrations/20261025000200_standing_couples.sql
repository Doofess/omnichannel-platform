-- Plan 15, Task 8 (D219, D190, D191): standing weekly times for a couple.
--
-- A couples series is a standing series that names a couple: member_id is the first member (the smaller id),
-- partner_member_id the second (columns from 20261025000100). It books couples sessions: each occurrence debits a
-- couples package of each partner (D205) and is skipped, with the existing reasons, when either partner cannot be
-- booked. Changes here:
--   1. at most one active couples series per (couple, trainer); a personal series of the first member coexists;
--   2. app.save_standing_series accepts a couples type and either partner;
--   3. app.stop_couple_standing_series: the one door through which an unlink stops a couple's series
--      (app.stop_standing_series still refuses couple_unlinked, and a consultant is not a series authority);
--   4. app.lock_standing_occurrence locks both partners (ascending, then the periods, then every package of both
--      in id order, then the series: the order of the manual couples booking) and reports the partner;
--   5. app.book_standing_occurrence funds both partners.

-- 1. one active series per pair -------------------------------------------------------------------------------------

-- A couples series stores the first member as member_id, so the personal key must not count it.
DROP INDEX app.standing_series_active_pair_key;
CREATE UNIQUE INDEX standing_series_active_pair_key
  ON app.standing_series (member_id, trainer_staff_id) WHERE state = 'active' AND couple_id IS NULL;
CREATE UNIQUE INDEX standing_series_active_couple_key
  ON app.standing_series (couple_id, trainer_staff_id) WHERE state = 'active' AND couple_id IS NOT NULL;

-- 2. save_standing_series ----------------------------------------------------------------------------------------------

-- As in 20261021000100, plus the couples type. p_member is either partner of the couple; the series stores the first
-- member and the second. A change names the stored series (its member is the first member). A member without a live
-- couple is COUPLE_REQUIRED; both partners must be the profile's trainer's current trainees.
CREATE OR REPLACE FUNCTION app.save_standing_series(
  p_series uuid, p_profile uuid, p_member uuid, p_type uuid, p_books_from date, p_slots jsonb,
  p_expected_version bigint)
RETURNS TABLE (series_id uuid, version bigint)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_series app.standing_series%ROWTYPE;
  v_profile uuid := p_profile;
  v_member uuid := p_member;
  v_partner uuid;
  v_couple uuid;
  v_type uuid := p_type;
  v_kind text;
  v_staff uuid;
  v_type_kind text;
  v_slot jsonb;
  v_count integer;
  v_id uuid;
  v_version bigint;
BEGIN
  IF app.ctx_account() IS NULL OR app.ctx_session() IS NULL OR NOT app.actor_session_ok() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'UNAUTHENTICATED';
  END IF;

  IF p_series IS NOT NULL THEN
    SELECT * INTO v_series FROM app.standing_series s
     WHERE s.id = p_series AND s.organization_id = app.ctx_org() AND s.branch_id = app.ctx_branch();
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
    END IF;
    -- a change names the stored series: the identifiers may be omitted, and a different one is refused after the
    -- authority check below
    v_profile := v_series.provider_profile_id;
    v_member := v_series.member_id;
    v_partner := v_series.partner_member_id;
    v_couple := v_series.couple_id;
    v_type := v_series.appointment_type_id;
  END IF;

  SELECT pp.provider_kind, pp.staff_id INTO v_kind, v_staff
    FROM app.provider_profiles pp
   WHERE pp.id = v_profile AND pp.organization_id = app.ctx_org() AND pp.branch_id = app.ctx_branch();
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
  END IF;

  IF NOT (
    COALESCE(app.ctx_role() = v_kind AND v_staff = app.actor_staff_id() AND app.actor_has_role(v_kind, true), false)
    OR app.actor_has_role('manager', true)
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;

  IF p_series IS NOT NULL AND (
       (p_profile IS NOT NULL AND p_profile <> v_series.provider_profile_id)
       OR (p_member IS NOT NULL AND p_member <> v_series.member_id)
       OR (p_type IS NOT NULL AND p_type <> v_series.appointment_type_id)) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;

  IF v_kind <> 'trainer' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;

  SELECT t.kind INTO v_type_kind FROM app.appointment_types t
   WHERE t.id = v_type AND t.organization_id = app.ctx_org() AND t.branch_id = app.ctx_branch();
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
  END IF;
  IF v_type_kind NOT IN ('trainer_session', 'couples_session') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;

  SELECT m.couple_id INTO v_couple FROM app.member_records m
   WHERE m.id = v_member AND m.organization_id = app.ctx_org() AND m.branch_id = app.ctx_branch();
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
  END IF;

  IF p_series IS NULL THEN
    IF v_type_kind = 'couples_session' THEN
      -- the two members of the named member's live couple, first member first
      SELECT c.id, c.member_a, c.member_b INTO v_couple, v_member, v_partner FROM app.couples c
       WHERE c.id = v_couple AND c.organization_id = app.ctx_org() AND c.branch_id = app.ctx_branch()
         AND c.unlinked_at IS NULL;
      IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'COUPLE_REQUIRED';
      END IF;
    ELSE
      v_couple := NULL;
    END IF;
  END IF;

  IF p_series IS NOT NULL THEN
    -- lock the series, then judge the version and the state on the locked row
    SELECT * INTO v_series FROM app.standing_series s WHERE s.id = p_series FOR UPDATE;
    IF p_expected_version IS DISTINCT FROM v_series.version THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'VERSION_CONFLICT';
    END IF;
    IF v_series.state <> 'active' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
    END IF;
  END IF;

  -- the trainee (both partners of a couple, first member first) is the profile's trainer's right now (locked shared,
  -- so a reassignment waits for this save)
  PERFORM 1 FROM app.trainer_assignments ta
   WHERE ta.organization_id = app.ctx_org() AND ta.branch_id = app.ctx_branch()
     AND ta.member_id = v_member AND ta.trainer_staff_id = v_staff
     AND ta.valid_from <= pg_catalog.now() AND (ta.valid_until IS NULL OR ta.valid_until > pg_catalog.now())
     FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'TRAINER_NOT_ASSIGNED';
  END IF;
  IF v_partner IS NOT NULL THEN
    PERFORM 1 FROM app.trainer_assignments ta
     WHERE ta.organization_id = app.ctx_org() AND ta.branch_id = app.ctx_branch()
       AND ta.member_id = v_partner AND ta.trainer_staff_id = v_staff
       AND ta.valid_from <= pg_catalog.now() AND (ta.valid_until IS NULL OR ta.valid_until > pg_catalog.now())
       FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'TRAINER_NOT_ASSIGNED';
    END IF;
  END IF;

  -- books_from and the slots
  IF p_books_from IS NULL OR p_slots IS NULL OR pg_catalog.jsonb_typeof(p_slots) <> 'array' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;
  v_count := pg_catalog.jsonb_array_length(p_slots);
  IF v_count < 1 OR v_count > 14 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;
  FOR v_slot IN SELECT e.value FROM pg_catalog.jsonb_array_elements(p_slots) e LOOP
    IF pg_catalog.jsonb_typeof(v_slot) <> 'object'
       OR pg_catalog.jsonb_typeof(v_slot -> 'weekday') IS DISTINCT FROM 'number'
       OR pg_catalog.jsonb_typeof(v_slot -> 'duration_minutes') IS DISTINCT FROM 'number'
       OR pg_catalog.jsonb_typeof(v_slot -> 'local_time') IS DISTINCT FROM 'string'
       OR (v_slot ->> 'weekday')::numeric NOT IN (0, 1, 2, 3, 4, 5, 6)
       OR (v_slot ->> 'duration_minutes')::numeric NOT IN (15, 30, 45, 60, 75, 90, 105, 120, 135, 150, 165, 180, 195, 210, 225, 240)
       OR (v_slot ->> 'local_time') !~ '^([01][0-9]|2[0-3]):(00|30)(:00)?$' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
    END IF;
  END LOOP;
  IF EXISTS (
    WITH s AS (
      SELECT (e.value ->> 'weekday')::int AS wd,
             (pg_catalog.substr(e.value ->> 'local_time', 1, 2))::int * 60
               + (pg_catalog.substr(e.value ->> 'local_time', 4, 2))::int AS start_min,
             (e.value ->> 'duration_minutes')::int AS dur,
             e.ordinality AS ord
        FROM pg_catalog.jsonb_array_elements(p_slots) WITH ORDINALITY e)
    SELECT 1 FROM s a JOIN s b ON a.wd = b.wd AND a.ord < b.ord
     WHERE a.start_min < b.start_min + b.dur AND b.start_min < a.start_min + a.dur
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;

  IF p_series IS NULL THEN
    IF EXISTS (
      SELECT 1 FROM app.standing_series s
       WHERE s.trainer_staff_id = v_staff AND s.state = 'active'
         AND ((v_couple IS NOT NULL AND s.couple_id = v_couple)
              OR (v_couple IS NULL AND s.couple_id IS NULL AND s.member_id = v_member))
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'STANDING_SERIES_EXISTS';
    END IF;
    BEGIN
      INSERT INTO app.standing_series
        (organization_id, branch_id, member_id, partner_member_id, couple_id, trainer_staff_id, provider_profile_id,
         appointment_type_id, books_from, created_by_account_id, created_by_staff_id, created_by_role)
      VALUES
        (app.ctx_org(), app.ctx_branch(), v_member, v_partner, v_couple, v_staff, v_profile, v_type,
         p_books_from, app.ctx_account(), app.actor_staff_id(), app.ctx_role())
      RETURNING id INTO v_id;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'STANDING_SERIES_EXISTS';
    END;
  ELSE
    v_id := p_series;
    UPDATE app.standing_series_slots sl SET retired_at = pg_catalog.now()
     WHERE sl.series_id = v_id AND sl.retired_at IS NULL;
  END IF;

  INSERT INTO app.standing_series_slots
    (organization_id, branch_id, series_id, weekday, local_time, duration_minutes)
  SELECT app.ctx_org(), app.ctx_branch(), v_id,
         (e.value ->> 'weekday')::smallint, (e.value ->> 'local_time')::time, (e.value ->> 'duration_minutes')::smallint
    FROM pg_catalog.jsonb_array_elements(p_slots) e;

  IF p_series IS NOT NULL THEN
    UPDATE app.standing_series s SET books_from = p_books_from WHERE s.id = v_id;
  END IF;

  SELECT s.version INTO v_version FROM app.standing_series s WHERE s.id = v_id;
  RETURN QUERY SELECT v_id, v_version;
END
$$;
REVOKE ALL ON FUNCTION app.save_standing_series(uuid, uuid, uuid, uuid, date, jsonb, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.save_standing_series(uuid, uuid, uuid, uuid, date, jsonb, bigint) TO app_api;

-- 3. stop_couple_standing_series -------------------------------------------------------------------------------------

-- The unlink's door to the couple's series. A consultant or manager (with write) who has just unlinked the couple in
-- this very transaction (unlinked_at is the transaction's now(), unlinked_by_staff_id is the caller) stops every
-- active series of that couple with stop reason couple_unlinked. Nothing else: a live couple, a couple unlinked
-- earlier or by someone else, and a series of another couple are all out of reach. Returns the number stopped.
CREATE FUNCTION app.stop_couple_standing_series(p_couple uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_couple app.couples%ROWTYPE;
  v_n integer;
BEGIN
  IF app.ctx_account() IS NULL OR app.ctx_session() IS NULL OR NOT app.actor_session_ok() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'UNAUTHENTICATED';
  END IF;
  IF NOT (app.actor_has_role('consultant', true) OR app.actor_has_role('manager', true)) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  SELECT * INTO v_couple FROM app.couples c
   WHERE c.id = p_couple AND c.organization_id = app.ctx_org() AND c.branch_id = app.ctx_branch();
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
  END IF;
  IF v_couple.unlinked_at IS DISTINCT FROM pg_catalog.now()
     OR v_couple.unlinked_by_staff_id IS DISTINCT FROM app.actor_staff_id() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;
  UPDATE app.standing_series s
     SET state = 'stopped', stopped_at = pg_catalog.now(), stop_reason = 'couple_unlinked'
   WHERE s.couple_id = p_couple AND s.state = 'active';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END
$$;
REVOKE ALL ON FUNCTION app.stop_couple_standing_series(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.stop_couple_standing_series(uuid) TO app_api;

-- 4. lock_standing_occurrence ---------------------------------------------------------------------------------------------

-- As in 20261021000100, plus partner_member_id (null for a personal series). The result type changes, so the function is
-- replaced. A couples series locks, in the order of the manual couples booking (a personal booking of either partner
-- cannot cross it): the branch settings, the first member, its assignment and the trainer settings, the same for the
-- second member; every period of the provider covering the date (ascending id); every package of both members in id
-- order; last the series. It is 'reassigned' when either partner no longer has the series' trainer, and inactive once
-- its couple is no longer live.
DROP FUNCTION app.lock_standing_occurrence(uuid, date);
CREATE FUNCTION app.lock_standing_occurrence(p_slot uuid, p_local_date date)
RETURNS TABLE (
  status text, series_id uuid, member_id uuid, trainer_staff_id uuid, provider_profile_id uuid,
  appointment_type_id uuid, weekday smallint, local_time time, duration_minutes smallint, books_from date,
  period_ids uuid[], partner_member_id uuid
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_series_id uuid;
  v_s app.standing_series%ROWTYPE;
  v_sl app.standing_series_slots%ROWTYPE;
  v_current uuid;
  v_current_partner uuid;
  v_status text;
  v_periods uuid[];
  v_live boolean := true;
BEGIN
  v_series_id := app.standing_authorize(p_slot);
  IF p_local_date IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;
  -- the identity columns of a series and a slot never change, so they are read before the locks
  SELECT * INTO v_s FROM app.standing_series s WHERE s.id = v_series_id;
  SELECT * INTO v_sl FROM app.standing_series_slots sl WHERE sl.id = p_slot;

  -- 1 to 4: settings, member, assignment, trainer settings; a couple's second member (the larger id) after the first
  PERFORM app.lock_booking_scope_core(v_s.organization_id, v_s.branch_id, v_s.member_id, v_s.trainer_staff_id, NULL);
  IF v_s.partner_member_id IS NOT NULL THEN
    PERFORM app.lock_booking_scope_core(v_s.organization_id, v_s.branch_id, v_s.partner_member_id, v_s.trainer_staff_id, NULL);
  END IF;

  -- 5: every period of the provider that covers the date, ascending id
  SELECT COALESCE(pg_catalog.array_agg(q.id ORDER BY q.id), '{}'::uuid[]) INTO v_periods
    FROM (
      SELECT p.id FROM app.availability_periods p
       WHERE p.provider_profile_id = v_s.provider_profile_id
         AND p.organization_id = v_s.organization_id AND p.branch_id = v_s.branch_id
         AND p.starts_on <= p_local_date AND p.ends_on > p_local_date
       ORDER BY p.id
       FOR SHARE
    ) q;

  -- 6: the packages of the member, or of both members of a couple, in one id order
  PERFORM 1 FROM app.workout_packages wp
    WHERE wp.member_id IN (v_s.member_id, COALESCE(v_s.partner_member_id, v_s.member_id))
      AND wp.organization_id = v_s.organization_id AND wp.branch_id = v_s.branch_id
    ORDER BY wp.id
    FOR UPDATE;

  -- 7: the series, after the assignments are read under their locks
  SELECT ta.trainer_staff_id INTO v_current FROM app.trainer_assignments ta
   WHERE ta.organization_id = v_s.organization_id AND ta.branch_id = v_s.branch_id AND ta.member_id = v_s.member_id
     AND ta.valid_from <= pg_catalog.now() AND (ta.valid_until IS NULL OR ta.valid_until > pg_catalog.now());
  IF v_s.partner_member_id IS NOT NULL THEN
    SELECT ta.trainer_staff_id INTO v_current_partner FROM app.trainer_assignments ta
     WHERE ta.organization_id = v_s.organization_id AND ta.branch_id = v_s.branch_id
       AND ta.member_id = v_s.partner_member_id
       AND ta.valid_from <= pg_catalog.now() AND (ta.valid_until IS NULL OR ta.valid_until > pg_catalog.now());
    SELECT c.unlinked_at IS NULL INTO v_live FROM app.couples c WHERE c.id = v_s.couple_id;
  END IF;
  IF v_current IS DISTINCT FROM v_s.trainer_staff_id
     OR (v_s.partner_member_id IS NOT NULL AND v_current_partner IS DISTINCT FROM v_s.trainer_staff_id) THEN
    SELECT * INTO v_s FROM app.standing_series s WHERE s.id = v_series_id FOR UPDATE;
    IF v_s.state = 'active' THEN
      UPDATE app.standing_series s
         SET state = 'stopped', stopped_at = pg_catalog.now(), stop_reason = 'trainee_reassigned'
       WHERE s.id = v_series_id AND s.state = 'active';
      v_status := 'reassigned';
    ELSE
      v_status := 'inactive';
    END IF;
  ELSE
    SELECT * INTO v_s FROM app.standing_series s WHERE s.id = v_series_id FOR SHARE;
  END IF;
  SELECT * INTO v_sl FROM app.standing_series_slots sl WHERE sl.id = p_slot;

  IF v_status IS NULL THEN
    IF v_s.state <> 'active' OR NOT COALESCE(v_live, false) THEN
      v_status := 'inactive';
    ELSIF EXISTS (SELECT 1 FROM app.standing_occurrences o WHERE o.slot_id = p_slot AND o.local_date = p_local_date) THEN
      v_status := 'settled';
    ELSE
      v_status := 'ok';
    END IF;
  END IF;
  -- a retired slot is inactive whatever else holds (a stopped series keeps its status above)
  IF v_sl.retired_at IS NOT NULL AND v_status IN ('ok', 'settled') THEN
    v_status := 'inactive';
  END IF;

  RETURN QUERY SELECT v_status, v_s.id, v_s.member_id, v_s.trainer_staff_id, v_s.provider_profile_id,
                      v_s.appointment_type_id, v_sl.weekday, v_sl.local_time, v_sl.duration_minutes, v_s.books_from,
                      v_periods, v_s.partner_member_id;
END
$$;
REVOKE ALL ON FUNCTION app.lock_standing_occurrence(uuid, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.lock_standing_occurrence(uuid, date) TO app_api, app_worker;

-- 5. book_standing_occurrence ------------------------------------------------------------------------------------------

-- As in 20261021000100, plus the second member's package (p_partner_package, required exactly for a couples series). A
-- couples series books a couples session: either member busy with another provider is MEMBER_OVERLAP; one couples
-- package of each member is debited (a package of another kind, or one that cannot fund, is FUNDING_CHANGED); the
-- ledger has one consume row per member; the event and the payload carry the couple and both sides' funding. The
-- usable counts of the payload count packages of the kind of the series (a personal series ignores couples packages).
DROP FUNCTION app.book_standing_occurrence(uuid, date, timestamptz, timestamptz, uuid, uuid, uuid, boolean);
CREATE FUNCTION app.book_standing_occurrence(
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
        IF v_constraint = 'appointments_provider_no_overlap' THEN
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
