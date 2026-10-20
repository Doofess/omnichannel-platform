-- Booking read helpers (plan 3, Task 4). Three SECURITY DEFINER functions for reads that RLS withholds on purpose.
-- Every one takes the actor from the verified context (never from an argument), re-checks the session, and returns
-- only the narrow columns the API needs: no appointment ids, no member fields, no organization id.

-- app.provider_busy(): the confirmed busy ranges of one provider in the context branch that overlap [p_from, p_to).
-- A member may ask only about its own live assigned trainer (members cannot read other members' appointments, X5);
-- staff need a live branch grant. Anyone else, and a dead session, get no rows.
CREATE FUNCTION app.provider_busy(p_provider_staff_id uuid, p_from timestamptz, p_to timestamptz)
RETURNS TABLE (starts_at timestamptz, ends_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT a.starts_at, a.ends_at
  FROM app.appointments a
  WHERE app.actor_session_ok()
    AND a.organization_id = app.ctx_org()
    AND a.branch_id = app.ctx_branch()
    AND a.provider_staff_id = p_provider_staff_id
    AND a.status = 'confirmed'
    AND a.starts_at < p_to
    AND a.ends_at > p_from
    AND (
      (app.ctx_role() = 'member' AND p_provider_staff_id = app.actor_assigned_trainer())
      OR app.actor_is_staff()
    )
  ORDER BY a.starts_at
$$;

-- app.member_busy(): a member's confirmed appointments overlapping [p_from, p_to), minus p_exclude, for staff who see
-- that member (fix pass 5b, C1). Staff overlap detection (D123) must see every appointment of the member, including
-- the ones the acting role cannot read under the appointments SELECT policy (a receptionist booking a consultant
-- meeting does not read the member's trainer sessions). `visible` says whether the actor may read the row, using the
-- same predicate as that policy, so callers can show times for all conflicts but ids only for readable ones.
-- Members and staff who do not see the member (or lack step-up assurance, or a live session) get no rows.
-- Used by booking now and by move (Task 7) with p_exclude = the appointment being moved.
CREATE FUNCTION app.member_busy(p_member_id uuid, p_from timestamptz, p_to timestamptz, p_exclude uuid)
RETURNS TABLE (id uuid, version int, starts_at timestamptz, ends_at timestamptz, visible boolean)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT a.id, a.version::int, a.starts_at, a.ends_at,
         (
           app.actor_has_role('manager')
           OR (app.actor_has_role('trainer')
               AND (a.provider_staff_id = app.actor_staff_id() OR app.actor_trains_member(a.member_id)))
           OR (app.actor_has_role('consultant')
               AND ((a.kind = 'consultant_meeting' AND a.provider_staff_id = app.actor_staff_id())
                    OR a.created_by_staff_id = app.actor_staff_id()))
           OR (app.actor_has_role('receptionist') AND a.kind = 'consultant_meeting')
         ) AS visible
  FROM app.appointments a
  WHERE app.actor_session_ok()
    AND app.staff_sees_member(p_member_id)
    AND a.organization_id = app.ctx_org()
    AND a.branch_id = app.ctx_branch()
    AND a.member_id = p_member_id
    AND a.status = 'confirmed'
    AND a.starts_at < p_to
    AND a.ends_at > p_from
    AND a.id IS DISTINCT FROM p_exclude
  ORDER BY a.starts_at, a.id
$$;

-- app.member_provider_directory(): for the member role only, the providers the member may be shown: its live
-- assigned trainer (with that trainer's minimum notice) and the providers of the member's own appointments.
-- Members cannot read staff_members, provider_profiles or trainer_settings under RLS.
CREATE FUNCTION app.member_provider_directory()
RETURNS TABLE (staff_id uuid, display_name text, profile_id uuid, provider_kind text, enabled boolean,
               assigned boolean, min_notice_hours integer, eligible boolean)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  WITH me AS (
    SELECT app.actor_member_id() AS member_id, app.actor_assigned_trainer() AS trainer_id
    WHERE app.ctx_role() = 'member' AND app.actor_session_ok()
  ),
  pairs AS (
    SELECT me.trainer_id AS pair_staff_id,
           (SELECT pp.id FROM app.provider_profiles pp
             WHERE pp.organization_id = app.ctx_org() AND pp.branch_id = app.ctx_branch()
               AND pp.staff_id = me.trainer_id AND pp.provider_kind = 'trainer') AS pair_profile_id
    FROM me WHERE me.trainer_id IS NOT NULL
    UNION
    SELECT a.provider_staff_id, a.provider_profile_id
    FROM app.appointments a
    JOIN me ON me.member_id = a.member_id
    WHERE a.organization_id = app.ctx_org() AND a.branch_id = app.ctx_branch()
  )
  SELECT sm.id, sm.display_name, pp.id, pp.provider_kind, pp.enabled,
         COALESCE(sm.id = me.trainer_id, false),
         CASE WHEN sm.id = me.trainer_id THEN ts.min_notice_hours::integer END,
         -- bookable provider: an active staff member with a live role grant of the profile's kind in this branch
         (pp.id IS NOT NULL AND sm.state = 'active' AND EXISTS (
            SELECT 1 FROM app.staff_role_grants g
             WHERE g.organization_id = sm.organization_id AND g.branch_id = app.ctx_branch()
               AND g.staff_id = sm.id AND g.role = pp.provider_kind AND g.revoked_at IS NULL))
  FROM pairs p
  CROSS JOIN me
  JOIN app.staff_members sm ON sm.organization_id = app.ctx_org() AND sm.id = p.pair_staff_id
  LEFT JOIN app.provider_profiles pp ON pp.id = p.pair_profile_id
  LEFT JOIN app.trainer_settings ts ON ts.organization_id = sm.organization_id AND ts.staff_id = sm.id
  ORDER BY sm.display_name, sm.id, pp.provider_kind
$$;

-- app.actor_branches(): the branches of the caller's own account for GET /branches (an account-level route with no
-- context branch, so RLS shows no branch): branches with a live member binding, or with a live staff read grant of
-- an active staff member. Pending and revoked admissions are not listed. Only the Branch projection's columns.
CREATE FUNCTION app.actor_branches()
RETURNS TABLE (id uuid, name_he text, name_en text, timezone text, whatsapp_phone_e164 text)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF app.ctx_account() IS NULL OR app.ctx_session() IS NULL OR NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  RETURN QUERY
  SELECT br.id, br.name_he, br.name_en, br.timezone, br.whatsapp_phone_e164
  FROM app.branches br
  WHERE EXISTS (
          SELECT 1 FROM app.member_auth_bindings b
          WHERE b.account_id = app.ctx_account() AND b.branch_id = br.id AND b.revoked_at IS NULL)
     OR EXISTS (
          SELECT 1
          FROM app.staff_members sm
          JOIN app.staff_role_grants g ON g.organization_id = sm.organization_id AND g.staff_id = sm.id
          WHERE sm.account_id = app.ctx_account() AND sm.state = 'active'
            AND g.branch_id = br.id AND g.revoked_at IS NULL AND g.can_read)
  ORDER BY br.name_he, br.id;
END
$$;

-- app.lock_booking_scope(member, provider, period): the locks one booking transaction takes before it reads or
-- decides anything (plan 3, Task 5). SELECT ... FOR UPDATE / FOR SHARE applies the table's UPDATE policy, which
-- keeps members and trainers away from member_records and availability_periods, so the locks are taken here, with
-- the caller re-verified first: a live session, and either that member or write-capable staff who sees the member.
-- Order (fixed, so two bookings never wait on each other in a cycle): the branch-hours guard row (FOR SHARE, the row
-- the branch-hours trigger and hours writers use), the member (FOR UPDATE), the member's current trainer assignment
-- and the provider's trainer settings (FOR SHARE), the availability period (FOR SHARE). Released at commit/rollback.
CREATE FUNCTION app.lock_booking_scope(p_member_id uuid, p_provider_staff_id uuid, p_period_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF app.ctx_account() IS NULL OR app.ctx_session() IS NULL OR NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  IF app.ctx_role() = 'member' THEN
    IF app.actor_member_id() IS DISTINCT FROM p_member_id THEN
      RAISE EXCEPTION 'FORBIDDEN';
    END IF;
  ELSIF NOT (app.actor_is_staff(true) AND app.staff_sees_member(p_member_id)) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  PERFORM 1 FROM app.branch_pilot_settings s
    WHERE s.organization_id = app.ctx_org() AND s.branch_id = app.ctx_branch()
    FOR SHARE;
  PERFORM 1 FROM app.member_records m
    WHERE m.organization_id = app.ctx_org() AND m.branch_id = app.ctx_branch() AND m.id = p_member_id
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;
  PERFORM 1 FROM app.trainer_assignments ta
    WHERE ta.organization_id = app.ctx_org() AND ta.branch_id = app.ctx_branch()
      AND ta.member_id = p_member_id AND ta.valid_from <= pg_catalog.now()
      AND (ta.valid_until IS NULL OR ta.valid_until > pg_catalog.now())
    FOR SHARE;
  PERFORM 1 FROM app.trainer_settings t
    WHERE t.organization_id = app.ctx_org() AND t.staff_id = p_provider_staff_id
    FOR SHARE;
  IF p_period_id IS NOT NULL THEN
    PERFORM 1 FROM app.availability_periods p
      WHERE p.organization_id = app.ctx_org() AND p.branch_id = app.ctx_branch() AND p.id = p_period_id
      FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND';
    END IF;
  END IF;
END
$$;

REVOKE ALL ON FUNCTION app.provider_busy(uuid, timestamptz, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.member_provider_directory() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.actor_branches() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.provider_busy(uuid, timestamptz, timestamptz) TO app_api;
GRANT EXECUTE ON FUNCTION app.member_provider_directory() TO app_api;
GRANT EXECUTE ON FUNCTION app.actor_branches() TO app_api;
REVOKE ALL ON FUNCTION app.member_busy(uuid, timestamptz, timestamptz, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.member_busy(uuid, timestamptz, timestamptz, uuid) TO app_api;
REVOKE ALL ON FUNCTION app.lock_booking_scope(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.lock_booking_scope(uuid, uuid, uuid) TO app_api;

-- Cancelled appointments are terminal for the API (plan 3, Task 6; security review of Task 1). A cancel is the last
-- write app_api makes to a row: without this a trainer who chose "no return" could flip cancel_return_credit later and
-- then write the return ledger row. BEFORE UPDATE so nothing else on the row (reason, version, range) can change either.
-- Gated like the other guards: API sessions only; the owner (migrations, repair) and operator sessions are not checked.
CREATE FUNCTION app.guard_appointment_terminal() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_api' AND session_user <> 'app_operator' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'APPOINTMENT_CANCELLED';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER appointments_terminal_guard BEFORE UPDATE ON app.appointments
  FOR EACH ROW WHEN (OLD.status = 'cancelled')
  EXECUTE FUNCTION app.guard_appointment_terminal();
REVOKE ALL ON FUNCTION app.guard_appointment_terminal() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_appointment_terminal() TO app_api;
