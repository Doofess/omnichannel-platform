-- Couples workouts (plan 15; D205, D218, D224-D227).
-- * app.couples: two members of one branch linked by staff; the pair shares the same current trainer (D224) and a
--   couples package is one purchase of two equal rows, one per partner (D205, D218);
-- * a couples session is one appointment (member_id = member_a, partner_member_id = member_b) with exactly one debit per
--   partner; a partner reads it, but never the other partner's member record, customer, packages or personal sessions
--   (D225): the partner's name reaches a member only through app.member_partner() and app.member_partner_names().
-- Policies, functions and triggers redefined here start from their latest text (named in each comment) and keep every
-- existing branch.

-- Couples ------------------------------------------------------------------------------------------------------------

CREATE TABLE app.couples (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id      uuid NOT NULL,
  branch_id            uuid NOT NULL,
  member_a             uuid NOT NULL,
  member_b             uuid NOT NULL,
  linked_at            timestamptz NOT NULL DEFAULT now(),
  unlinked_at          timestamptz,
  linked_by_staff_id   uuid NOT NULL,
  unlinked_by_staff_id uuid,
  unlink_reason        text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  version              bigint NOT NULL DEFAULT 1,
  CONSTRAINT couples_member_a_fk FOREIGN KEY (organization_id, branch_id, member_a)
    REFERENCES app.member_records (organization_id, branch_id, id),
  CONSTRAINT couples_member_b_fk FOREIGN KEY (organization_id, branch_id, member_b)
    REFERENCES app.member_records (organization_id, branch_id, id),
  CONSTRAINT couples_linked_by_fk FOREIGN KEY (organization_id, linked_by_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT couples_unlinked_by_fk FOREIGN KEY (organization_id, unlinked_by_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT couples_org_branch_id_key UNIQUE (organization_id, branch_id, id),
  CONSTRAINT couples_org_branch_id_members_key UNIQUE (organization_id, branch_id, id, member_a, member_b),
  -- canonical order: a pair has one spelling
  CONSTRAINT couples_member_order_check CHECK (member_a < member_b),
  CONSTRAINT couples_unlink_fields_check CHECK (
    (unlinked_at IS NULL AND unlinked_by_staff_id IS NULL AND unlink_reason IS NULL)
    OR (unlinked_at IS NOT NULL AND unlinked_by_staff_id IS NOT NULL AND unlink_reason IS NOT NULL
        AND btrim(unlink_reason) <> '' AND char_length(unlink_reason) <= 500)),
  CONSTRAINT couples_version_check CHECK (version >= 1)
);
CREATE INDEX couples_member_a_idx ON app.couples (organization_id, branch_id, member_a);
CREATE INDEX couples_member_b_idx ON app.couples (organization_id, branch_id, member_b);
CREATE INDEX couples_linked_by_idx ON app.couples (organization_id, linked_by_staff_id);
CREATE INDEX couples_unlinked_by_idx ON app.couples (organization_id, unlinked_by_staff_id);

CREATE TRIGGER couples_touch_version BEFORE UPDATE ON app.couples
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();
-- An unlinked row is history: immutable. Rows are never deleted.
CREATE TRIGGER couples_unlinked_immutable BEFORE UPDATE ON app.couples
  FOR EACH ROW WHEN (OLD.unlinked_at IS NOT NULL) EXECUTE FUNCTION app.deny_change();
CREATE TRIGGER couples_no_delete BEFORE DELETE ON app.couples
  FOR EACH ROW EXECUTE FUNCTION app.deny_change();

-- Through the API only the unlink columns change; the pair, the branch and who linked never do.
CREATE FUNCTION app.guard_couple_update() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_api' AND session_user <> 'app_operator'
     AND (NEW.organization_id IS DISTINCT FROM OLD.organization_id
          OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
          OR NEW.member_a IS DISTINCT FROM OLD.member_a
          OR NEW.member_b IS DISTINCT FROM OLD.member_b
          OR NEW.linked_at IS DISTINCT FROM OLD.linked_at
          OR NEW.linked_by_staff_id IS DISTINCT FROM OLD.linked_by_staff_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER couples_update_guard BEFORE UPDATE ON app.couples
  FOR EACH ROW EXECUTE FUNCTION app.guard_couple_update();

ALTER TABLE app.member_records ADD COLUMN couple_id uuid;
ALTER TABLE app.member_records ADD CONSTRAINT member_records_couple_fk
  FOREIGN KEY (organization_id, branch_id, couple_id) REFERENCES app.couples (organization_id, branch_id, id);
CREATE INDEX member_records_couple_idx ON app.member_records (organization_id, branch_id, couple_id)
  WHERE couple_id IS NOT NULL;

-- The deferred link invariants. SECURITY DEFINER: they read member, couple and assignment rows the committing actor's
-- row level security may hide (a member never reads the partner's member_records, D225).
--   * a live couple has both members pointing at it (a member who points at another live couple is
--     MEMBER_ALREADY_LINKED);
--   * a member points only at a live couple that names them;
--   * both members of a live couple have the same, non-null, current trainer (D224).
-- "Current" is the assignment live now: valid_from <= now() and (valid_until is null or valid_until > now()).
-- It fires on couples, on a member's couple_id and on trainer_assignments, so reassigning one partner alone fails
-- at commit while reassigning both in one transaction commits.
CREATE FUNCTION app.check_couple_link() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ids uuid[];
  v_id uuid;
  k app.couples%ROWTYPE;
  v_ca uuid;
  v_cb uuid;
  v_ta uuid;
  v_tb uuid;
BEGIN
  IF TG_TABLE_NAME = 'couples' THEN
    v_ids := ARRAY[NEW.id];
  ELSIF TG_TABLE_NAME = 'member_records' THEN
    v_ids := ARRAY[NEW.couple_id];
    IF TG_OP = 'UPDATE' THEN
      v_ids := v_ids || OLD.couple_id;
    END IF;
    IF NEW.couple_id IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM app.couples c
          WHERE c.organization_id = NEW.organization_id AND c.branch_id = NEW.branch_id
            AND c.id = NEW.couple_id AND c.unlinked_at IS NULL
            AND NEW.id IN (c.member_a, c.member_b)) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
    END IF;
  ELSE
    SELECT m.couple_id INTO v_id FROM app.member_records m
     WHERE m.organization_id = NEW.organization_id AND m.branch_id = NEW.branch_id AND m.id = NEW.member_id;
    v_ids := ARRAY[v_id];
  END IF;

  FOREACH v_id IN ARRAY v_ids LOOP
    CONTINUE WHEN v_id IS NULL;
    SELECT * INTO k FROM app.couples c WHERE c.id = v_id;
    CONTINUE WHEN NOT FOUND;
    IF k.unlinked_at IS NOT NULL THEN
      IF EXISTS (SELECT 1 FROM app.member_records m
                  WHERE m.organization_id = k.organization_id AND m.branch_id = k.branch_id
                    AND m.couple_id = k.id) THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
      END IF;
      CONTINUE;
    END IF;

    SELECT m.couple_id INTO v_ca FROM app.member_records m
     WHERE m.organization_id = k.organization_id AND m.branch_id = k.branch_id AND m.id = k.member_a;
    SELECT m.couple_id INTO v_cb FROM app.member_records m
     WHERE m.organization_id = k.organization_id AND m.branch_id = k.branch_id AND m.id = k.member_b;
    IF v_ca IS DISTINCT FROM k.id OR v_cb IS DISTINCT FROM k.id THEN
      IF (v_ca IS NOT NULL AND v_ca <> k.id) OR (v_cb IS NOT NULL AND v_cb <> k.id) THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'MEMBER_ALREADY_LINKED';
      END IF;
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
    END IF;

    SELECT ta.trainer_staff_id INTO v_ta FROM app.trainer_assignments ta
     WHERE ta.organization_id = k.organization_id AND ta.branch_id = k.branch_id AND ta.member_id = k.member_a
       AND ta.valid_from <= pg_catalog.now() AND (ta.valid_until IS NULL OR ta.valid_until > pg_catalog.now());
    SELECT ta.trainer_staff_id INTO v_tb FROM app.trainer_assignments ta
     WHERE ta.organization_id = k.organization_id AND ta.branch_id = k.branch_id AND ta.member_id = k.member_b
       AND ta.valid_from <= pg_catalog.now() AND (ta.valid_until IS NULL OR ta.valid_until > pg_catalog.now());
    IF v_ta IS NULL OR v_tb IS NULL OR v_ta <> v_tb THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'COUPLE_TRAINER_MISMATCH';
    END IF;
  END LOOP;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER couples_link_check AFTER INSERT OR UPDATE ON app.couples
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.check_couple_link();
CREATE CONSTRAINT TRIGGER member_records_couple_link_insert AFTER INSERT ON app.member_records
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.couple_id IS NOT NULL)
  EXECUTE FUNCTION app.check_couple_link();
CREATE CONSTRAINT TRIGGER member_records_couple_link_update AFTER UPDATE OF couple_id ON app.member_records
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD.couple_id IS DISTINCT FROM NEW.couple_id)
  EXECUTE FUNCTION app.check_couple_link();
CREATE CONSTRAINT TRIGGER trainer_assignments_couple_link_check AFTER INSERT OR UPDATE ON app.trainer_assignments
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.check_couple_link();

-- Row level security and grants ------------------------------------------------------------------------------------

ALTER TABLE app.couples ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.couples FORCE ROW LEVEL SECURITY;
-- no DELETE, no TRUNCATE
GRANT SELECT, INSERT, UPDATE ON app.couples TO app_api;

-- Staff of the branch read every couple; a member reads only the couple they belong to.
CREATE POLICY couples_select ON app.couples FOR SELECT TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND ((SELECT app.actor_is_staff())
              OR member_a = (SELECT app.actor_member_id())
              OR member_b = (SELECT app.actor_member_id())));
-- Consultants and managers link and unlink, like they assign trainers (D124, D224).
CREATE POLICY couples_insert ON app.couples FOR INSERT TO app_api
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
              AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() IN ('consultant', 'manager'));
CREATE POLICY couples_update ON app.couples FOR UPDATE TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() IN ('consultant', 'manager'))
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
              AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() IN ('consultant', 'manager'));

-- As in 20261024000500: couple_id changes only by a consultant, a manager or the operator. (The member_records update
-- policy already excludes trainers; a receptionist reaches this guard and gets FORBIDDEN.)
CREATE OR REPLACE FUNCTION app.guard_member_admin_update() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_api' AND session_user <> 'app_operator'
     AND app.ctx_role() IS DISTINCT FROM 'manager'
     AND (NEW.active IS DISTINCT FROM OLD.active
          OR NEW.membership_expires_on IS DISTINCT FROM OLD.membership_expires_on
          OR NEW.admission_state IS DISTINCT FROM OLD.admission_state) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  IF current_user = 'app_api' AND session_user <> 'app_operator'
     AND app.ctx_role() IS DISTINCT FROM 'manager'
     AND app.ctx_role() IS DISTINCT FROM 'consultant'
     AND NEW.couple_id IS DISTINCT FROM OLD.couple_id THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  RETURN NEW;
END
$$;

-- The partner's name (D225) --------------------------------------------------------------------------------------------

-- The acting member's live partner, or no row. Members cannot read the partner's member record or customer.
CREATE FUNCTION app.member_partner()
RETURNS TABLE (couple_id uuid, member_id uuid, display_name text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT c.id, p.id, cu.display_name
    FROM app.couples c
    JOIN app.member_records p
      ON p.organization_id = c.organization_id AND p.branch_id = c.branch_id
     AND p.id = CASE WHEN c.member_a = app.actor_member_id() THEN c.member_b ELSE c.member_a END
    JOIN app.customers cu ON cu.organization_id = p.organization_id AND cu.id = p.customer_id
   WHERE app.actor_member_id() IS NOT NULL
     AND c.organization_id = app.ctx_org() AND c.branch_id = app.ctx_branch()
     AND c.unlinked_at IS NULL
     AND app.actor_member_id() IN (c.member_a, c.member_b)
$$;

-- Couples packages -------------------------------------------------------------------------------------------------------

ALTER TABLE app.workout_packages ADD COLUMN kind text NOT NULL DEFAULT 'personal';
ALTER TABLE app.workout_packages ADD COLUMN couple_purchase_id uuid;
ALTER TABLE app.workout_packages ADD CONSTRAINT workout_packages_kind_check CHECK (kind IN ('personal', 'couples'));
ALTER TABLE app.workout_packages ADD CONSTRAINT workout_packages_couple_purchase_check
  CHECK ((kind = 'couples') = (couple_purchase_id IS NOT NULL));
ALTER TABLE app.workout_packages ADD CONSTRAINT workout_packages_couple_purchase_member_key
  UNIQUE (couple_purchase_id, member_id);

-- A purchase is exactly two rows, one per partner, equal in count, price and expiry (D205, D218). Deferred, so a
-- transaction may insert the rows one at a time or extend both expiries; SECURITY DEFINER because a member's own
-- session never reads the partner's package row.
CREATE FUNCTION app.check_couple_purchase() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_rows bigint;
  v_counts bigint;
  v_prices bigint;
  v_expiries bigint;
  v_members uuid[];
BEGIN
  SELECT pg_catalog.count(*),
         pg_catalog.count(DISTINCT p.count),
         pg_catalog.count(DISTINCT COALESCE(p.price_per_workout_minor, -1)),
         pg_catalog.count(DISTINCT COALESCE(p.expires_on, 'infinity'::date)),
         pg_catalog.array_agg(p.member_id ORDER BY p.member_id)
    INTO v_rows, v_counts, v_prices, v_expiries, v_members
    FROM app.workout_packages p
   WHERE p.couple_purchase_id = NEW.couple_purchase_id;
  IF v_rows <> 2 OR v_counts <> 1 OR v_prices <> 1 OR v_expiries <> 1
     OR NOT EXISTS (
          SELECT 1 FROM app.couples c
           WHERE c.organization_id = NEW.organization_id AND c.branch_id = NEW.branch_id
             AND c.member_a = v_members[1] AND c.member_b = v_members[2]) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_REQUEST';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER workout_packages_couple_purchase_trigger
  AFTER INSERT OR UPDATE OF count, price_per_workout_minor, expires_on, kind, couple_purchase_id, member_id
  ON app.workout_packages
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.kind = 'couples')
  EXECUTE FUNCTION app.check_couple_purchase();

-- The worker reads the package kind for couples low-workout notices.
GRANT SELECT (kind, couple_purchase_id) ON app.workout_packages TO app_worker;

-- Appointment kinds ----------------------------------------------------------------------------------------------------

ALTER TABLE app.appointment_types DROP CONSTRAINT appointment_types_kind_check;
ALTER TABLE app.appointment_types ADD CONSTRAINT appointment_types_kind_check
  CHECK (kind IN ('trainer_session', 'couples_session', 'consultant_meeting'));

ALTER TABLE app.appointments DROP CONSTRAINT appointments_kind_check;
ALTER TABLE app.appointments ADD CONSTRAINT appointments_kind_check
  CHECK (kind IN ('trainer_session', 'couples_session', 'consultant_meeting'));

ALTER TABLE app.appointments ADD COLUMN couple_id uuid;
ALTER TABLE app.appointments ADD COLUMN partner_member_id uuid;
-- A couples session carries its couple and the second member; no other kind carries either.
ALTER TABLE app.appointments ADD CONSTRAINT appointments_couple_shape_check CHECK (
  (kind = 'couples_session' AND couple_id IS NOT NULL AND partner_member_id IS NOT NULL)
  OR (kind <> 'couples_session' AND couple_id IS NULL AND partner_member_id IS NULL));
ALTER TABLE app.appointments ADD CONSTRAINT appointments_couple_fk
  FOREIGN KEY (organization_id, branch_id, couple_id, member_id, partner_member_id)
  REFERENCES app.couples (organization_id, branch_id, id, member_a, member_b);
CREATE INDEX appointments_partner_start_idx
  ON app.appointments (organization_id, branch_id, partner_member_id, starts_at)
  WHERE partner_member_id IS NOT NULL;
CREATE INDEX appointments_couple_idx ON app.appointments (organization_id, branch_id, couple_id)
  WHERE couple_id IS NOT NULL;

-- As in 20261019000500, with the credit choice required on couples sessions too.
ALTER TABLE app.appointments DROP CONSTRAINT appointments_cancel_fields_check;
ALTER TABLE app.appointments ADD CONSTRAINT appointments_cancel_fields_check CHECK (
  (status = 'confirmed' AND cancelled_at IS NULL AND cancel_reason IS NULL AND cancel_return_credit IS NULL)
  OR (status = 'cancelled' AND cancelled_at IS NOT NULL
      AND cancel_reason IS NOT NULL AND btrim(cancel_reason) <> ''
      AND ((kind IN ('trainer_session', 'couples_session') AND cancel_return_credit IS NOT NULL)
           OR (kind = 'consultant_meeting' AND cancel_return_credit IS NULL))));

-- Standing series: a couples series names its couple the same way. Its booking functions stay trainer-session only
-- until the standing couples task extends them.
ALTER TABLE app.standing_series ADD COLUMN couple_id uuid;
ALTER TABLE app.standing_series ADD COLUMN partner_member_id uuid;
ALTER TABLE app.standing_series ADD CONSTRAINT standing_series_couple_shape_check
  CHECK ((couple_id IS NULL) = (partner_member_id IS NULL));
ALTER TABLE app.standing_series ADD CONSTRAINT standing_series_couple_fk
  FOREIGN KEY (organization_id, branch_id, couple_id, member_id, partner_member_id)
  REFERENCES app.couples (organization_id, branch_id, id, member_a, member_b);
CREATE INDEX standing_series_couple_idx ON app.standing_series (organization_id, branch_id, couple_id)
  WHERE couple_id IS NOT NULL;
ALTER TABLE app.standing_series DROP CONSTRAINT standing_series_stop_reason_check;
ALTER TABLE app.standing_series ADD CONSTRAINT standing_series_stop_reason_check
  CHECK (stop_reason IS NULL OR stop_reason IN ('stopped_by_staff', 'trainee_reassigned', 'couple_unlinked'));

-- Credit entries per participant ---------------------------------------------------------------------------------------------

-- A couples session has two debits (one per partner), so an entry is tied to the appointment, and the member it
-- names must be one of the appointment's participants (check_credit_participant below).
ALTER TABLE app.credit_ledger DROP CONSTRAINT credit_ledger_appointment_fk;
ALTER TABLE app.credit_ledger ADD CONSTRAINT credit_ledger_appointment_fk
  FOREIGN KEY (organization_id, branch_id, appointment_id) REFERENCES app.appointments (organization_id, branch_id, id);
ALTER TABLE app.credit_overrides DROP CONSTRAINT credit_overrides_appointment_fk;
ALTER TABLE app.credit_overrides ADD CONSTRAINT credit_overrides_appointment_fk
  FOREIGN KEY (organization_id, branch_id, appointment_id) REFERENCES app.appointments (organization_id, branch_id, id)
  DEFERRABLE INITIALLY DEFERRED;

-- One debit, one return and one override per appointment and member (was: per appointment).
DROP INDEX app.credit_ledger_one_debit_per_appointment_key;
CREATE UNIQUE INDEX credit_ledger_one_debit_per_appointment_key
  ON app.credit_ledger (appointment_id, member_id) WHERE entry_kind IN ('consume', 'override_consume');
DROP INDEX app.credit_ledger_one_return_per_appointment_key;
CREATE UNIQUE INDEX credit_ledger_one_return_per_appointment_key
  ON app.credit_ledger (appointment_id, member_id) WHERE entry_kind = 'return';
DROP INDEX app.credit_ledger_one_override_return_per_appointment_key;
CREATE UNIQUE INDEX credit_ledger_one_override_return_per_appointment_key
  ON app.credit_ledger (appointment_id, member_id) WHERE entry_kind = 'override_return';
ALTER TABLE app.credit_overrides DROP CONSTRAINT credit_overrides_appointment_key;
ALTER TABLE app.credit_overrides ADD CONSTRAINT credit_overrides_appointment_key UNIQUE (appointment_id, member_id);

-- Deferred, because an override may be written before its appointment (the override FK is deferred too).
-- SECURITY DEFINER: a member's session does not read the partner's rows.
CREATE FUNCTION app.check_credit_participant() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.appointment_id IS NULL THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM app.appointments a
              WHERE a.organization_id = NEW.organization_id AND a.branch_id = NEW.branch_id
                AND a.id = NEW.appointment_id)
     AND NOT EXISTS (SELECT 1 FROM app.appointments a
                      WHERE a.organization_id = NEW.organization_id AND a.branch_id = NEW.branch_id
                        AND a.id = NEW.appointment_id
                        AND NEW.member_id IN (a.member_id, a.partner_member_id)) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'LEDGER_MISMATCH';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER credit_ledger_participant_check AFTER INSERT ON app.credit_ledger
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.check_credit_participant();
CREATE CONSTRAINT TRIGGER credit_overrides_participant_check AFTER INSERT ON app.credit_overrides
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.check_credit_participant();

-- Guards ---------------------------------------------------------------------------------------------------------------------

-- As in 20261019000500 (made SECURITY DEFINER in 20261021000100): a trainer session has exactly one debit, for its
-- member; a couples session exactly one for each partner; a consultant meeting none. Every package debit comes from a
-- package of the session's kind (personal for a trainer session, couples for a couples session).
CREATE OR REPLACE FUNCTION app.check_appointment_funding() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_total bigint;
  v_member bigint;
  v_partner bigint;
  v_wrong bigint;
BEGIN
  SELECT pg_catalog.count(*),
         pg_catalog.count(*) FILTER (WHERE l.member_id = NEW.member_id),
         pg_catalog.count(*) FILTER (WHERE l.member_id = NEW.partner_member_id)
    INTO v_total, v_member, v_partner
    FROM app.credit_ledger l
   WHERE l.appointment_id = NEW.id AND l.entry_kind IN ('consume', 'override_consume');
  IF (NEW.kind = 'trainer_session' AND (v_total <> 1 OR v_member <> 1))
     OR (NEW.kind = 'couples_session' AND (v_total <> 2 OR v_member <> 1 OR v_partner <> 1))
     OR (NEW.kind = 'consultant_meeting' AND v_total <> 0) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FUNDING_MISMATCH';
  END IF;
  IF NEW.kind IN ('trainer_session', 'couples_session') THEN
    SELECT pg_catalog.count(*) INTO v_wrong
      FROM app.credit_ledger l
      JOIN app.workout_packages p ON p.id = l.package_id
     WHERE l.appointment_id = NEW.id AND l.entry_kind = 'consume'
       AND p.kind <> (CASE NEW.kind WHEN 'couples_session' THEN 'couples' ELSE 'personal' END);
    IF v_wrong > 0 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FUNDING_MISMATCH';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- The partner's activity, read with the definer's rights: a member booking a couples session cannot read the partner's
-- member record (D225), which would otherwise look inactive. Existence and activity only, nothing else leaves it.
CREATE FUNCTION app.partner_active_on(p_org uuid, p_branch uuid, p_member uuid, p_local_date date) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (SELECT m.active AND (m.membership_expires_on IS NULL OR m.membership_expires_on >= p_local_date)
       FROM app.member_records m
      WHERE m.organization_id = p_org AND m.branch_id = p_branch AND m.id = p_member),
    false)
$$;
REVOKE ALL ON FUNCTION app.partner_active_on(uuid, uuid, uuid, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.partner_active_on(uuid, uuid, uuid, date) TO app_api;

-- As in 20261024000500 (still SECURITY INVOKER), plus the partner of a couples session (both members are then read as the definer). The API reports a failing
-- partner as PARTNER_INACTIVE before it gets here.
CREATE OR REPLACE FUNCTION app.check_member_active() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_local date;
BEGIN
  v_local := (NEW.starts_at AT TIME ZONE COALESCE(
               (SELECT b.timezone FROM app.branches b
                 WHERE b.organization_id = NEW.organization_id AND b.id = NEW.branch_id),
               'Asia/Jerusalem'))::date;
  IF NEW.partner_member_id IS NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM app.member_records m
      WHERE m.organization_id = NEW.organization_id AND m.branch_id = NEW.branch_id
        AND m.id = NEW.member_id
        AND app.member_active_on(m.id, v_local)) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'MEMBER_INACTIVE';
    END IF;
  ELSIF NOT app.partner_active_on(NEW.organization_id, NEW.branch_id, NEW.member_id, v_local)
     OR NOT app.partner_active_on(NEW.organization_id, NEW.branch_id, NEW.partner_member_id, v_local) THEN
    -- a couples session: a partner cannot read the other's member record (D225), so both are read as the definer
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'MEMBER_INACTIVE';
  END IF;
  RETURN NEW;
END
$$;

-- As in 20261019000500: a couples session, like a trainer session, needs a trainer profile.
CREATE OR REPLACE FUNCTION app.check_appointment_provider_kind() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_kind text;
BEGIN
  SELECT pp.provider_kind INTO v_kind FROM app.provider_profiles pp
    WHERE pp.organization_id = NEW.organization_id AND pp.branch_id = NEW.branch_id
      AND pp.id = NEW.provider_profile_id;
  IF FOUND AND v_kind <> (CASE WHEN NEW.kind IN ('trainer_session', 'couples_session') THEN 'trainer' ELSE 'consultant' END) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PROVIDER_UNAVAILABLE';
  END IF;
  RETURN NEW;
END
$$;

-- appointments_funded_kind_guard (20261019001200) names no kind: a funded row keeps its kind and type whatever the
-- kind is, so a couples session is covered as it stands.

-- As in 20261019002400, plus the couple columns: the couple and the second member never change through the API.
CREATE OR REPLACE FUNCTION app.guard_appointment_identity() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_api'
     AND (NEW.organization_id IS DISTINCT FROM OLD.organization_id
          OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
          OR NEW.member_id IS DISTINCT FROM OLD.member_id
          OR NEW.partner_member_id IS DISTINCT FROM OLD.partner_member_id
          OR NEW.couple_id IS DISTINCT FROM OLD.couple_id
          OR (NEW.kind IS DISTINCT FROM OLD.kind AND app.ctx_role() IS DISTINCT FROM 'manager')
          OR NEW.created_by_account_id IS DISTINCT FROM OLD.created_by_account_id
          OR NEW.created_by_staff_id IS DISTINCT FROM OLD.created_by_staff_id
          OR NEW.created_by_role IS DISTINCT FROM OLD.created_by_role) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  RETURN NULL;
END
$$;

-- Row level security: appointments -----------------------------------------------------------------------------------------

-- As in 20261019002700: a member also writes the rows of a couples session they are on (created by themselves), a
-- trainer those of a couples session they provide for a current trainee of either partner, a consultant those of the
-- couples sessions it booked.
CREATE OR REPLACE FUNCTION app.actor_may_write_appointment(p_appointment uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    EXISTS (
      SELECT 1 FROM app.appointments a
      WHERE a.id = p_appointment
        AND a.organization_id = app.ctx_org()
        AND a.branch_id = app.ctx_branch()
        AND CASE app.ctx_role()
          WHEN 'member' THEN
            (a.member_id = app.actor_member_id() OR a.partner_member_id = app.actor_member_id())
            AND a.kind IN ('trainer_session', 'couples_session')
            AND a.created_by_role = 'member'
            AND a.created_by_staff_id IS NULL
            AND a.created_by_account_id = app.ctx_account()
          WHEN 'trainer' THEN
            app.actor_has_role('trainer', true) AND a.provider_staff_id = app.actor_staff_id()
            AND (app.actor_trains_member(a.member_id)
                 OR (a.partner_member_id IS NOT NULL AND app.actor_trains_member(a.partner_member_id)))
          WHEN 'consultant' THEN
            app.actor_has_role('consultant', true)
            AND ((a.kind = 'consultant_meeting' AND a.provider_staff_id = app.actor_staff_id())
                 OR (a.kind IN ('trainer_session', 'couples_session')
                     AND a.created_by_staff_id = app.actor_staff_id()))
          WHEN 'receptionist' THEN
            app.actor_has_role('receptionist', true) AND a.kind = 'consultant_meeting'
          WHEN 'manager' THEN
            app.actor_has_role('manager', true)
          ELSE false
        END
    ),
    false)
$$;

DROP POLICY IF EXISTS appointments_select ON app.appointments;
DROP POLICY IF EXISTS appointments_insert ON app.appointments;
DROP POLICY IF EXISTS appointments_update ON app.appointments;

-- As in 20261019002400, plus the partner: a member reads a couples session they are the second member of, a trainer one
-- where they train either partner.
CREATE POLICY appointments_select ON app.appointments FOR SELECT TO app_api
  USING (
    organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
    AND (
      (SELECT app.actor_has_role('manager'))
      OR ((SELECT app.actor_has_role('trainer'))
          AND (provider_staff_id = (SELECT app.actor_staff_id())
               OR (SELECT app.actor_trains_member(member_id))
               OR (partner_member_id IS NOT NULL AND (SELECT app.actor_trains_member(partner_member_id)))))
      OR ((SELECT app.actor_has_role('consultant'))
          AND ((kind = 'consultant_meeting' AND provider_staff_id = (SELECT app.actor_staff_id()))
               OR created_by_staff_id = (SELECT app.actor_staff_id())))
      OR ((SELECT app.actor_has_role('receptionist'))
          AND kind = 'consultant_meeting')
      OR member_id = (SELECT app.actor_member_id())
      OR partner_member_id = (SELECT app.actor_member_id())
    ));

-- As in 20261019002400: couples_session takes the roles of trainer_session. Either partner books the couple's session
-- with their live assigned trainer (the partners share it, D224).
CREATE POLICY appointments_insert ON app.appointments FOR INSERT TO app_api
  WITH CHECK (
    organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
    AND (
      -- a member books its own trainer session, or a couples session it is on, with its live assigned trainer
      (app.ctx_role() = 'member'
       AND (member_id = (SELECT app.actor_member_id()) OR partner_member_id = (SELECT app.actor_member_id()))
       AND kind IN ('trainer_session', 'couples_session')
       AND provider_staff_id = (SELECT app.actor_assigned_trainer())
       AND created_by_role = 'member'
       AND created_by_staff_id IS NULL)
      OR ((SELECT app.actor_is_staff(true))
          AND created_by_role <> 'member'
          AND (
            app.ctx_role() = 'manager'
            -- a hand-off is a move (D136), never an insert: the trainer is the provider
            OR (app.ctx_role() = 'trainer' AND kind IN ('trainer_session', 'couples_session')
                AND provider_staff_id = (SELECT app.actor_staff_id())
                AND (SELECT app.actor_trains_member(member_id))
                AND (partner_member_id IS NULL OR (SELECT app.actor_trains_member(partner_member_id))))
            OR (app.ctx_role() = 'consultant' AND kind IN ('trainer_session', 'couples_session'))
            OR (app.ctx_role() = 'receptionist' AND kind = 'consultant_meeting')
          ))
    ));

-- As in 20261019002400: a couples session is updated like a trainer session, with a current trainee of either partner.
CREATE POLICY appointments_update ON app.appointments FOR UPDATE TO app_api
  USING (
    organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
    AND (
      (SELECT app.actor_has_role('manager', true))
      OR ((SELECT app.actor_has_role('trainer', true))
          AND provider_staff_id = (SELECT app.actor_staff_id())
          AND ((SELECT app.actor_trains_member(member_id))
               OR (partner_member_id IS NOT NULL AND (SELECT app.actor_trains_member(partner_member_id)))))
      OR ((SELECT app.actor_has_role('consultant', true))
          AND kind = 'consultant_meeting'
          AND provider_staff_id = (SELECT app.actor_staff_id()))
      OR ((SELECT app.actor_has_role('receptionist', true))
          AND kind = 'consultant_meeting')
    ))
  WITH CHECK (
    organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
    AND (
      (SELECT app.actor_has_role('manager', true))
      OR ((SELECT app.actor_has_role('trainer', true))
          AND kind IN ('trainer_session', 'couples_session')
          AND ((SELECT app.actor_trains_member(member_id))
               OR (partner_member_id IS NOT NULL AND (SELECT app.actor_trains_member(partner_member_id))))
          AND (provider_staff_id = (SELECT app.actor_staff_id())
               OR (SELECT app.is_enabled_trainer_provider(provider_staff_id))))
      OR ((SELECT app.actor_has_role('consultant', true))
          AND kind = 'consultant_meeting'
          AND provider_staff_id = (SELECT app.actor_staff_id()))
      OR ((SELECT app.actor_has_role('receptionist', true))
          AND kind = 'consultant_meeting')
    ));

-- As in 20261024000500, plus one branch: a consultant or manager records a couple link or unlink (audit only for now).
DROP POLICY IF EXISTS outbox_events_insert ON app.outbox_events;
CREATE POLICY outbox_events_insert ON app.outbox_events FOR INSERT TO app_api
  WITH CHECK (
    organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
    AND (
      session_user = 'app_operator'
      OR (aggregate_kind = 'appointment'
          AND state = 'pending' AND attempts = 0
          AND lease_owner IS NULL AND lease_until IS NULL AND processed_at IS NULL AND last_error_code IS NULL
          AND event_kind IN ('appointment.created', 'appointment.moved', 'appointment.cancelled',
                             'appointment.duration_changed')
          AND (app.ctx_role() <> 'member' OR event_kind = 'appointment.created')
          AND (SELECT app.actor_may_write_appointment(aggregate_id)))
      OR (aggregate_kind = 'member' AND event_kind = 'member.trainer_reassigned'
          AND state = 'pending' AND attempts = 0
          AND lease_owner IS NULL AND lease_until IS NULL AND processed_at IS NULL AND last_error_code IS NULL
          AND app.ctx_role() IN ('consultant', 'manager')
          AND (SELECT app.actor_is_staff(true)))
      OR (aggregate_kind = 'couple' AND event_kind IN ('couple.linked', 'couple.unlinked')
          AND state = 'pending' AND attempts = 0
          AND lease_owner IS NULL AND lease_until IS NULL AND processed_at IS NULL AND last_error_code IS NULL
          AND app.ctx_role() IN ('consultant', 'manager')
          AND (SELECT app.actor_is_staff(true)))
    ));

-- Read helpers -----------------------------------------------------------------------------------------------------------------

-- As in 20261019002600, counting the member as the second member of a couples session too. Staff overlap detection
-- (D123) sees a couples session when either partner is the member asked about; a trainer reads it when they train
-- either partner.
CREATE OR REPLACE FUNCTION app.member_busy(p_member_id uuid, p_from timestamptz, p_to timestamptz, p_exclude uuid)
RETURNS TABLE (id uuid, version int, starts_at timestamptz, ends_at timestamptz, visible boolean)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT a.id, a.version::int, a.starts_at, a.ends_at,
         (
           app.actor_has_role('manager')
           OR (app.actor_has_role('trainer')
               AND (a.provider_staff_id = app.actor_staff_id()
                    OR app.actor_trains_member(a.member_id)
                    OR (a.partner_member_id IS NOT NULL AND app.actor_trains_member(a.partner_member_id))))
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
    AND (a.member_id = p_member_id OR a.partner_member_id = p_member_id)
    AND a.status = 'confirmed'
    AND a.starts_at < p_to
    AND a.ends_at > p_from
    AND a.id IS DISTINCT FROM p_exclude
  ORDER BY a.starts_at, a.id
$$;

-- As in 20261019002800: either partner of a couples session reads the trainer's number like the member of a trainer
-- session does.
CREATE OR REPLACE FUNCTION app.member_appointment_trainer_whatsapp(p_appointment_id uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT pp.whatsapp_phone_e164
  FROM app.appointments a
  JOIN app.provider_profiles pp ON pp.id = a.provider_profile_id
  JOIN app.staff_members sm ON sm.id = a.provider_staff_id
  WHERE app.ctx_role() = 'member' AND app.actor_session_ok()
    AND a.id = p_appointment_id
    AND a.organization_id = app.ctx_org() AND a.branch_id = app.ctx_branch()
    AND (a.member_id = app.actor_member_id() OR a.partner_member_id = app.actor_member_id())
    AND a.kind IN ('trainer_session', 'couples_session') AND a.status = 'confirmed'
    AND pp.provider_kind = 'trainer' AND pp.enabled AND pp.whatsapp_opt_in
    AND pp.whatsapp_phone_e164 IS NOT NULL
    AND sm.state = 'active'
$$;

-- Defined after the appointments columns it reads.
-- The names of the given members, for those who are the other person on a couples appointment the acting member is on
-- (live or past). Anyone else gets no row.
CREATE FUNCTION app.member_partner_names(p_ids uuid[])
RETURNS TABLE (member_id uuid, display_name text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT DISTINCT p.id, cu.display_name
    FROM app.appointments a
    JOIN app.member_records p
      ON p.organization_id = a.organization_id AND p.branch_id = a.branch_id
     AND p.id = CASE WHEN a.member_id = app.actor_member_id() THEN a.partner_member_id ELSE a.member_id END
    JOIN app.customers cu ON cu.organization_id = p.organization_id AND cu.id = p.customer_id
   WHERE app.actor_member_id() IS NOT NULL
     AND a.organization_id = app.ctx_org() AND a.branch_id = app.ctx_branch()
     AND a.kind = 'couples_session'
     AND app.actor_member_id() IN (a.member_id, a.partner_member_id)
     AND p.id = ANY (p_ids)
$$;

-- Privileges of the new functions ---------------------------------------------------------------------------------------------------

REVOKE ALL ON FUNCTION app.guard_couple_update() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_couple_update() TO app_api;
REVOKE ALL ON FUNCTION app.check_couple_link() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.check_couple_link() TO app_api;
REVOKE ALL ON FUNCTION app.check_couple_purchase() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.check_couple_purchase() TO app_api;
REVOKE ALL ON FUNCTION app.check_credit_participant() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.check_credit_participant() TO app_api;
REVOKE ALL ON FUNCTION app.member_partner() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.member_partner() TO app_api;
REVOKE ALL ON FUNCTION app.member_partner_names(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.member_partner_names(uuid[]) TO app_api;
