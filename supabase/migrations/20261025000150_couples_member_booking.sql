-- Couples workouts, member self-booking (plan 15, Task 5; D205, D225).
-- A member booking a couples session works on the partner's rows: it must lock the partner (lock_booking_scope refuses a
-- member locking anyone else), read and lock the partner's couples packages, debit one of them with its consume entry,
-- and ask whether the partner is busy. Row level security hides all of that from a member on purpose (D225: a partner
-- never reads the other's member record, packages or personal sessions), and widening the policies would expose it to
-- every statement the member can run. So each need is one narrow SECURITY DEFINER function that re-checks the live
-- couple, the acting member and the session, and returns no more than the booking needs. Every function has
-- search_path = '' and EXECUTE for app_api only.

-- 1. partner_active_on, scoped -----------------------------------------------------------------------------------------
-- As in 20261025000100, plus the session's own branch: the definer reads member_records past row level security, so the
-- ids it is given must lie in the organization and branch the caller acts in; anywhere else it answers false. A caller
-- with no session context (the table owner, the worker, the operator: trusted roles that set no actor) is not scoped.
-- Definer because a member cannot read the partner's member record (D225); only a boolean leaves it.
CREATE OR REPLACE FUNCTION app.partner_active_on(p_org uuid, p_branch uuid, p_member uuid, p_local_date date) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (SELECT m.active AND (m.membership_expires_on IS NULL OR m.membership_expires_on >= p_local_date)
       FROM app.member_records m
      WHERE (app.ctx_org() IS NULL OR (p_org = app.ctx_org() AND p_branch = app.ctx_branch()))
        AND m.organization_id = p_org AND m.branch_id = p_branch AND m.id = p_member),
    false)
$$;

-- 2. lock_booking_scope, a member may also lock its live partner --------------------------------------------------------
-- As in 20261021000100 with every check kept; the member branch also accepts the other member of the actor's live couple
-- (a live app.couples row of this organization and branch naming both the acting member and p_member_id). Definer, as
-- before: the locks it takes are on rows a member's policies cannot lock.
CREATE OR REPLACE FUNCTION app.lock_booking_scope(p_member_id uuid, p_provider_staff_id uuid, p_period_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF app.ctx_account() IS NULL OR app.ctx_session() IS NULL OR NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;
  IF app.ctx_role() = 'member' THEN
    IF app.actor_member_id() IS DISTINCT FROM p_member_id
       AND NOT EXISTS (
         SELECT 1 FROM app.couples c
          WHERE c.organization_id = app.ctx_org() AND c.branch_id = app.ctx_branch()
            AND c.unlinked_at IS NULL
            AND app.actor_member_id() IN (c.member_a, c.member_b)
            AND p_member_id IN (c.member_a, c.member_b)) THEN
      RAISE EXCEPTION 'FORBIDDEN';
    END IF;
  ELSIF NOT (app.actor_is_staff(true) AND app.staff_sees_member(p_member_id)) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  PERFORM app.lock_booking_scope_core(app.ctx_org(), app.ctx_branch(), p_member_id, p_provider_staff_id, p_period_id);
END
$$;

-- 3. lock_couple_packages -------------------------------------------------------------------------------------------------
-- A member-only door. Locks every workout_packages row of the acting member and of the live partner in ONE ascending-id
-- FOR UPDATE (the single global package lock order, so a personal booking, a couples booking and a package entry never
-- wait on each other in a cycle), then returns only the partner's couples packages (the funding choice and the debit
-- need those). The partner's personal packages are locked but never returned. VOLATILE: the read after the lock must see
-- what the lock waited for. Definer because the member's own policies show neither the partner's packages nor a lock on
-- them. Anyone who is not a member with a live partner is FORBIDDEN.
CREATE FUNCTION app.lock_couple_packages()
RETURNS TABLE (id uuid, count int, used int, expires_on date, purchased_at timestamptz, kind text, couple_purchase_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_me uuid;
  v_partner uuid;
BEGIN
  IF app.ctx_role() IS DISTINCT FROM 'member' OR app.ctx_account() IS NULL OR app.ctx_session() IS NULL
     OR NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  v_me := app.actor_member_id();
  SELECT CASE WHEN c.member_a = v_me THEN c.member_b ELSE c.member_a END INTO v_partner
    FROM app.couples c
   WHERE v_me IS NOT NULL
     AND c.organization_id = app.ctx_org() AND c.branch_id = app.ctx_branch()
     AND c.unlinked_at IS NULL
     AND v_me IN (c.member_a, c.member_b);
  IF v_partner IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  PERFORM 1 FROM app.workout_packages p
   WHERE p.organization_id = app.ctx_org() AND p.branch_id = app.ctx_branch()
     AND p.member_id IN (v_me, v_partner)
   ORDER BY p.id
     FOR UPDATE;

  RETURN QUERY
  SELECT p.id, p.count, p.used, p.expires_on, p.purchased_at, p.kind, p.couple_purchase_id
    FROM app.workout_packages p
   WHERE p.organization_id = app.ctx_org() AND p.branch_id = app.ctx_branch()
     AND p.member_id = v_partner AND p.kind = 'couples'
   ORDER BY p.id;
END
$$;

-- 4. member_debit_partner -------------------------------------------------------------------------------------------------
-- The partner's half of a member-booked couples session: bumps used on one of the partner's couples packages and writes
-- the partner's consume entry. A definer because a member's policies neither update the partner's package nor insert a
-- ledger row for the partner. It does so only for a confirmed couples_session in this branch that the acting member
-- created (app.actor_may_write_appointment) and is on, for the OTHER participant, who must be the actor's live partner;
-- the package must be that participant's own couples package, not expired on the session's local date and with credit
-- left. Called after the appointment insert (the ledger's appointment foreign key is immediate). One debit per
-- participant and appointment stays enforced by credit_ledger_one_debit_per_appointment_key, so a second call fails on
-- that index. The actor columns come from the verified context, never from a parameter.
CREATE FUNCTION app.member_debit_partner(p_appointment_id uuid, p_package_id uuid, p_operation_id uuid)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_me uuid;
  v_a app.appointments%ROWTYPE;
  v_target uuid;
  v_pkg app.workout_packages%ROWTYPE;
  v_local date;
BEGIN
  IF app.ctx_role() IS DISTINCT FROM 'member' OR app.ctx_account() IS NULL OR app.ctx_session() IS NULL
     OR NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  v_me := app.actor_member_id();
  IF v_me IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT a.* INTO v_a FROM app.appointments a
   WHERE a.id = p_appointment_id
     AND a.organization_id = app.ctx_org() AND a.branch_id = app.ctx_branch()
     AND a.kind = 'couples_session' AND a.status = 'confirmed'
     AND v_me IN (a.member_id, a.partner_member_id)
     AND app.actor_may_write_appointment(a.id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  v_target := CASE WHEN v_a.member_id = v_me THEN v_a.partner_member_id ELSE v_a.member_id END;
  IF NOT EXISTS (
       SELECT 1 FROM app.couples c
        WHERE c.organization_id = v_a.organization_id AND c.branch_id = v_a.branch_id
          AND c.id = v_a.couple_id AND c.unlinked_at IS NULL
          AND v_me IN (c.member_a, c.member_b) AND v_target IN (c.member_a, c.member_b)) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT p.* INTO v_pkg FROM app.workout_packages p
   WHERE p.id = p_package_id
     AND p.organization_id = v_a.organization_id AND p.branch_id = v_a.branch_id
     AND p.member_id = v_target AND p.kind = 'couples'
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  v_local := (v_a.starts_at AT TIME ZONE COALESCE(
               (SELECT b.timezone FROM app.branches b
                 WHERE b.organization_id = v_a.organization_id AND b.id = v_a.branch_id),
               'Asia/Jerusalem'))::date;
  IF v_pkg.expires_on IS NOT NULL AND v_pkg.expires_on < v_local THEN
    RAISE EXCEPTION 'PARTNER_PACKAGE_EXPIRED';
  END IF;
  IF v_pkg.used >= v_pkg.count THEN
    RAISE EXCEPTION 'PARTNER_NO_CREDIT';
  END IF;

  UPDATE app.workout_packages SET used = used + 1 WHERE id = v_pkg.id;
  INSERT INTO app.credit_ledger
    (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reason,
     actor_user_id, actor_staff_id, actor_role, actor_session_id, operation_id)
  VALUES (v_a.organization_id, v_a.branch_id, v_target, v_pkg.id, v_a.id, 'consume', -1, 'booking',
          app.ctx_account(), NULL, app.ctx_role(), app.ctx_session(), p_operation_id);
END
$$;

-- 5. partner_has_overlap --------------------------------------------------------------------------------------------------
-- Whether the acting member's live partner has a confirmed appointment overlapping [p_from, p_to) in this branch, as the
-- first or the second member of a couples session, excluding p_exclude. A definer because a member reads only its own
-- appointments; only the boolean leaves it (no id, no time, no kind), so the partner's schedule stays private (D225).
-- False for anyone who is not a member with a live partner.
CREATE FUNCTION app.partner_has_overlap(p_from timestamptz, p_to timestamptz, p_exclude uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (SELECT EXISTS (
       SELECT 1
         FROM app.couples c
         JOIN app.appointments a
           ON a.organization_id = c.organization_id AND a.branch_id = c.branch_id
          AND (a.member_id = CASE WHEN c.member_a = app.actor_member_id() THEN c.member_b ELSE c.member_a END
               OR a.partner_member_id = CASE WHEN c.member_a = app.actor_member_id() THEN c.member_b ELSE c.member_a END)
        WHERE app.ctx_role() = 'member' AND app.actor_session_ok()
          AND app.actor_member_id() IS NOT NULL
          AND c.organization_id = app.ctx_org() AND c.branch_id = app.ctx_branch()
          AND c.unlinked_at IS NULL
          AND app.actor_member_id() IN (c.member_a, c.member_b)
          AND a.status = 'confirmed'
          AND a.starts_at < p_to AND a.ends_at > p_from
          AND a.id IS DISTINCT FROM p_exclude)),
    false)
$$;

-- Privileges ------------------------------------------------------------------------------------------------------------------

REVOKE ALL ON FUNCTION app.lock_couple_packages() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.lock_couple_packages() TO app_api;
REVOKE ALL ON FUNCTION app.member_debit_partner(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.member_debit_partner(uuid, uuid, uuid) TO app_api;
REVOKE ALL ON FUNCTION app.partner_has_overlap(timestamptz, timestamptz, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.partner_has_overlap(timestamptz, timestamptz, uuid) TO app_api;
-- CREATE OR REPLACE keeps the grants of partner_active_on and lock_booking_scope; stated again so the file is complete.
REVOKE ALL ON FUNCTION app.partner_active_on(uuid, uuid, uuid, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.partner_active_on(uuid, uuid, uuid, date) TO app_api;
REVOKE ALL ON FUNCTION app.lock_booking_scope(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.lock_booking_scope(uuid, uuid, uuid) TO app_api;
