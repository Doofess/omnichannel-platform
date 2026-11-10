-- Receptionist tours (D382 as revised by D396-D404; plan docs/superpowers/plans/2026-11-10-receptionist-tours.md, Task 3).
-- A tour is a 10-minute visit a receptionist gives to a guest recorded by name and phone only. It has its own table
-- because an appointment needs a member, a provider profile, an availability period and a package. What the two share is
-- the person: one staff member is in one place at a time (D106, D123). The per-person time blocks below enforce that
-- across both tables; appointments_provider_no_overlap and tours_giver_no_overlap stay as they are.
--
--   1. app.tours and its guards (giver grant, branch hours, update guard)
--   2. app.staff_time_blocks: one block per confirmed appointment or tour, and the triggers that keep it
--   3. app.provider_busy also returns the person's tours
--   4. the automatic "joined" mark when a guest's phone becomes an active member (D401)
--   5. the 90-day guest erase (D398), run by the worker
--   6. row level security, grants and the three permissions

-- 1. app.tours ---------------------------------------------------------------------------------------------------------

CREATE TABLE app.tours (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL,
  branch_id             uuid NOT NULL,
  giver_staff_id        uuid NOT NULL,
  starts_at             timestamptz NOT NULL,
  ends_at               timestamptz NOT NULL,
  slot                  tstzrange GENERATED ALWAYS AS (tstzrange(starts_at, ends_at, '[)')) STORED,
  status                text NOT NULL DEFAULT 'confirmed',
  guest_name            text,
  guest_phone_e164      text,
  guest_erased_at       timestamptz,
  attended              boolean,
  joined                boolean NOT NULL DEFAULT false,
  joined_source         text,
  joined_at             timestamptz,
  created_by_account_id uuid NOT NULL REFERENCES app.app_accounts (id),
  created_by_staff_id   uuid NOT NULL,
  created_by_role       text NOT NULL,
  cancelled_at          timestamptz,
  cancelled_by_staff_id uuid,
  cancel_reason         text,
  cancel_note           text,
  version               bigint NOT NULL DEFAULT 1,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tours_branch_fk FOREIGN KEY (organization_id, branch_id)
    REFERENCES app.branches (organization_id, id),
  CONSTRAINT tours_giver_fk FOREIGN KEY (organization_id, giver_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT tours_created_by_staff_fk FOREIGN KEY (organization_id, created_by_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT tours_cancelled_by_staff_fk FOREIGN KEY (organization_id, cancelled_by_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT tours_status_check CHECK (status IN ('confirmed', 'cancelled')),
  CONSTRAINT tours_created_by_role_check CHECK (created_by_role IN (
    'trainer', 'consultant', 'receptionist', 'manager', 'vice_manager', 'fitness_manager', 'area_manager', 'chain_admin')),
  CONSTRAINT tours_range_valid CHECK (isfinite(starts_at) AND isfinite(ends_at)),
  CONSTRAINT tours_duration_check CHECK (ends_at = starts_at + interval '10 minutes'),
  -- both guest columns are set and the guest is not erased, or both are null and the guest is erased (D398)
  CONSTRAINT tours_guest_check CHECK (
    (guest_name IS NOT NULL AND guest_phone_e164 IS NOT NULL AND guest_erased_at IS NULL)
    OR (guest_name IS NULL AND guest_phone_e164 IS NULL AND guest_erased_at IS NOT NULL)),
  CONSTRAINT tours_guest_name_check CHECK (
    guest_name IS NULL OR (char_length(guest_name) BETWEEN 1 AND 80 AND guest_name = btrim(guest_name))),
  CONSTRAINT tours_guest_phone_check CHECK (guest_phone_e164 IS NULL OR guest_phone_e164 ~ '^\+[1-9][0-9]{1,14}$'),
  -- a no-show is attended = false, never a cancellation (D401); the cancel reasons are fixed (D402)
  CONSTRAINT tours_cancel_check CHECK (
    (status = 'confirmed' AND cancelled_at IS NULL AND cancel_reason IS NULL)
    OR (status = 'cancelled' AND cancelled_at IS NOT NULL
        AND cancel_reason IS NOT NULL AND cancel_reason IN ('guest_cancelled', 'guest_no_answer', 'other'))),
  CONSTRAINT tours_cancel_note_check CHECK (
    cancel_note IS NULL
    OR (cancel_reason = 'other' AND char_length(cancel_note) BETWEEN 1 AND 500 AND cancel_note = btrim(cancel_note))),
  CONSTRAINT tours_joined_check CHECK (
    (joined AND joined_source IS NOT NULL AND joined_source IN ('auto', 'staff') AND joined_at IS NOT NULL)
    OR (NOT joined AND joined_source IS NULL AND joined_at IS NULL)),
  CONSTRAINT tours_version_check CHECK (version >= 1),
  -- one confirmed tour at a time per giver; the time blocks add the person's appointments
  CONSTRAINT tours_giver_no_overlap EXCLUDE USING gist (giver_staff_id WITH =, slot WITH &&)
    WHERE (status = 'confirmed')
);
CREATE INDEX tours_branch_start_idx ON app.tours (organization_id, branch_id, starts_at, id);
CREATE INDEX tours_erase_due_idx ON app.tours (ends_at) WHERE guest_erased_at IS NULL;
CREATE INDEX tours_guest_phone_idx ON app.tours (organization_id, guest_phone_e164)
  WHERE guest_erased_at IS NULL AND status = 'confirmed' AND NOT joined;
CREATE INDEX tours_giver_idx ON app.tours (organization_id, giver_staff_id);
CREATE INDEX tours_created_by_account_idx ON app.tours (created_by_account_id);
CREATE INDEX tours_created_by_staff_idx ON app.tours (organization_id, created_by_staff_id);
CREATE INDEX tours_cancelled_by_staff_idx ON app.tours (organization_id, cancelled_by_staff_id)
  WHERE cancelled_by_staff_id IS NOT NULL;

CREATE TRIGGER tours_touch_version BEFORE UPDATE ON app.tours
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();
CREATE TRIGGER tours_no_delete BEFORE DELETE ON app.tours
  FOR EACH ROW EXECUTE FUNCTION app.deny_change();

-- The giver must be an active staff member with a live, writable receptionist grant at the branch (D396). Checked on insert and when the giver changes, so
-- a grant revoked later never blocks a cancel or a mark. DEFINER: a receptionist's session cannot read other staff
-- members' grants. The share lock keeps a concurrent revoke from slipping between the check and the commit.
CREATE FUNCTION app.check_tour_giver() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM 1
     FROM app.staff_role_grants g
     JOIN app.staff_members sm ON sm.organization_id = g.organization_id AND sm.id = g.staff_id
    WHERE g.organization_id = NEW.organization_id AND g.branch_id = NEW.branch_id
      AND g.staff_id = NEW.giver_staff_id AND g.role = 'receptionist'
      AND g.can_write AND g.revoked_at IS NULL AND sm.state = 'active'
    FOR SHARE OF g, sm;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'TOUR_GIVER_INVALID';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER tours_giver_insert BEFORE INSERT ON app.tours
  FOR EACH ROW EXECUTE FUNCTION app.check_tour_giver();
CREATE TRIGGER tours_giver_update BEFORE UPDATE OF giver_staff_id ON app.tours
  FOR EACH ROW WHEN (OLD.giver_staff_id IS DISTINCT FROM NEW.giver_staff_id)
  EXECUTE FUNCTION app.check_tour_giver();

-- D153: the whole tour fits one effective branch-hours window, as for appointments (20261019000600): checked on insert
-- and when the start, the end or the giver changes, so cancelling or marking after hours shrank is never blocked (D154).
CREATE TRIGGER tours_hours_insert BEFORE INSERT ON app.tours
  FOR EACH ROW WHEN (NEW.status = 'confirmed') EXECUTE FUNCTION app.check_branch_hours();
CREATE TRIGGER tours_hours_update BEFORE UPDATE OF starts_at, ends_at, giver_staff_id ON app.tours
  FOR EACH ROW WHEN (
    NEW.status = 'confirmed'
    AND (OLD.starts_at, OLD.ends_at, OLD.giver_staff_id) IS DISTINCT FROM (NEW.starts_at, NEW.ends_at, NEW.giver_staff_id))
  EXECUTE FUNCTION app.check_branch_hours();

-- Through the API a tour keeps its identity, the erase is the worker's alone, and only the backend marks a guest joined
-- on its own (source auto, set by app.tour_mark_joined, whose definer role is not app_api).
CREATE FUNCTION app.guard_tour_update() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_api' AND session_user <> 'app_operator' THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
       OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
       OR NEW.created_by_account_id IS DISTINCT FROM OLD.created_by_account_id
       OR NEW.created_by_staff_id IS DISTINCT FROM OLD.created_by_staff_id
       OR NEW.created_by_role IS DISTINCT FROM OLD.created_by_role
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.guest_erased_at IS DISTINCT FROM OLD.guest_erased_at
       OR (NEW.joined_source = 'auto' AND OLD.joined_source IS DISTINCT FROM 'auto')
       OR (NEW.cancelled_by_staff_id IS DISTINCT FROM OLD.cancelled_by_staff_id
           AND NEW.cancelled_by_staff_id IS DISTINCT FROM app.actor_staff_id()) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER tours_update_guard BEFORE UPDATE ON app.tours
  FOR EACH ROW EXECUTE FUNCTION app.guard_tour_update();

-- A cancelled tour is final for the API, as appointments are (20261019002600): no revival past the hours and giver
-- checks, no marks, no corrections. The erase sweep and the joined triggers run as definer, so they are not checked.
CREATE FUNCTION app.guard_tour_terminal() RETURNS trigger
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
CREATE TRIGGER tours_terminal_guard BEFORE UPDATE ON app.tours
  FOR EACH ROW WHEN (OLD.status = 'cancelled')
  EXECUTE FUNCTION app.guard_tour_terminal();

-- An API insert names the acting account, role and staff member as its creator (as guard_appointment_creator does) and
-- starts as a plain booking: confirmed, not cancelled, unmarked, not joined and not erased.
CREATE FUNCTION app.guard_tour_creator() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_api' AND session_user <> 'app_operator'
     AND (NEW.created_by_account_id IS DISTINCT FROM app.ctx_account()
          OR NEW.created_by_role IS DISTINCT FROM app.ctx_role()
          OR NEW.created_by_staff_id IS DISTINCT FROM app.actor_staff_id()
          OR NEW.status <> 'confirmed'
          OR NEW.cancelled_by_staff_id IS NOT NULL
          OR NEW.attended IS NOT NULL
          OR NEW.joined
          OR NEW.guest_erased_at IS NOT NULL) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER tours_creator_guard AFTER INSERT ON app.tours
  FOR EACH ROW EXECUTE FUNCTION app.guard_tour_creator();

-- 2. Time blocks: one thing at a time per person -----------------------------------------------------------------------

-- A person's confirmed appointments (as provider) and tours (as giver), in any branch of the organization. The exclusion
-- is what refuses a tour over the same person's meeting, and a meeting over their tour, including two at once: the second
-- insert waits on the first's uncommitted block and then fails with 23P01, which the API maps to SLOT_UNAVAILABLE.
CREATE TABLE app.staff_time_blocks (
  organization_id uuid NOT NULL,
  staff_id        uuid NOT NULL,
  source_kind     text NOT NULL,
  source_id       uuid NOT NULL,
  slot            tstzrange NOT NULL,
  PRIMARY KEY (source_kind, source_id),
  CONSTRAINT staff_time_blocks_staff_fk FOREIGN KEY (organization_id, staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT staff_time_blocks_kind_check CHECK (source_kind IN ('appointment', 'tour')),
  CONSTRAINT staff_time_blocks_no_overlap EXCLUDE USING gist (staff_id WITH =, slot WITH &&)
);
CREATE INDEX staff_time_blocks_staff_idx ON app.staff_time_blocks (organization_id, staff_id);

-- One block per confirmed appointment that exists today. The appointments exclusion already keeps a provider's
-- confirmed rows apart, so the exclusion above cannot fail here.
INSERT INTO app.staff_time_blocks (organization_id, staff_id, source_kind, source_id, slot)
SELECT a.organization_id, a.provider_staff_id, 'appointment', a.id, a.slot
  FROM app.appointments a
 WHERE a.status = 'confirmed';

-- The triggers keep the block while the row is confirmed and drop it once it is cancelled. They fire only when the slot,
-- the person or the status changes, so a guest correction or a mark leaves the block alone. DEFINER: app_api has no access
-- to the table.
CREATE FUNCTION app.sync_appointment_time_block() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.status = 'confirmed' THEN
    INSERT INTO app.staff_time_blocks (organization_id, staff_id, source_kind, source_id, slot)
    VALUES (NEW.organization_id, NEW.provider_staff_id, 'appointment', NEW.id, NEW.slot)
    ON CONFLICT (source_kind, source_id) DO UPDATE
      SET staff_id = EXCLUDED.staff_id, slot = EXCLUDED.slot;
  ELSE
    DELETE FROM app.staff_time_blocks WHERE source_kind = 'appointment' AND source_id = NEW.id;
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER appointments_time_block_insert AFTER INSERT ON app.appointments
  FOR EACH ROW WHEN (NEW.status = 'confirmed') EXECUTE FUNCTION app.sync_appointment_time_block();
CREATE TRIGGER appointments_time_block_update AFTER UPDATE ON app.appointments
  FOR EACH ROW WHEN (
    (OLD.starts_at, OLD.ends_at, OLD.provider_staff_id, OLD.status)
    IS DISTINCT FROM (NEW.starts_at, NEW.ends_at, NEW.provider_staff_id, NEW.status))
  EXECUTE FUNCTION app.sync_appointment_time_block();

-- Only the owner can delete an appointment (app_api has no delete policy), but a deleted row must not leave its block
-- holding the person's time. Tours can't be deleted at all (tours_no_delete).
CREATE FUNCTION app.drop_appointment_time_block() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM app.staff_time_blocks WHERE source_kind = 'appointment' AND source_id = OLD.id;
  RETURN NULL;
END
$$;
CREATE TRIGGER appointments_time_block_delete AFTER DELETE ON app.appointments
  FOR EACH ROW EXECUTE FUNCTION app.drop_appointment_time_block();

CREATE FUNCTION app.sync_tour_time_block() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.status = 'confirmed' THEN
    INSERT INTO app.staff_time_blocks (organization_id, staff_id, source_kind, source_id, slot)
    VALUES (NEW.organization_id, NEW.giver_staff_id, 'tour', NEW.id, NEW.slot)
    ON CONFLICT (source_kind, source_id) DO UPDATE
      SET staff_id = EXCLUDED.staff_id, slot = EXCLUDED.slot;
  ELSE
    DELETE FROM app.staff_time_blocks WHERE source_kind = 'tour' AND source_id = NEW.id;
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER tours_time_block_insert AFTER INSERT ON app.tours
  FOR EACH ROW WHEN (NEW.status = 'confirmed') EXECUTE FUNCTION app.sync_tour_time_block();
CREATE TRIGGER tours_time_block_update AFTER UPDATE ON app.tours
  FOR EACH ROW WHEN (
    (OLD.starts_at, OLD.ends_at, OLD.giver_staff_id, OLD.status)
    IS DISTINCT FROM (NEW.starts_at, NEW.ends_at, NEW.giver_staff_id, NEW.status))
  EXECUTE FUNCTION app.sync_tour_time_block();

-- 3. provider_busy also returns the person's tours ---------------------------------------------------------------------

-- As in 20261019002600, plus a UNION ALL of the person's confirmed tours in the context branch under the same session
-- condition. A member never sees a tour: the member arm of the original function reads appointments only, and the tour
-- arm is for staff. Same signature, so CREATE OR REPLACE; the REVOKE and GRANT are re-issued from that migration.
CREATE OR REPLACE FUNCTION app.provider_busy(p_provider_staff_id uuid, p_from timestamptz, p_to timestamptz)
RETURNS TABLE (starts_at timestamptz, ends_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT busy.starts_at, busy.ends_at
  FROM (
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
    UNION ALL
    SELECT t.starts_at, t.ends_at
    FROM app.tours t
    WHERE app.actor_session_ok()
      AND t.organization_id = app.ctx_org()
      AND t.branch_id = app.ctx_branch()
      AND t.giver_staff_id = p_provider_staff_id
      AND t.status = 'confirmed'
      AND t.starts_at < p_to
      AND t.ends_at > p_from
      AND app.actor_is_staff()
  ) busy
  ORDER BY busy.starts_at
$$;
REVOKE ALL ON FUNCTION app.provider_busy(uuid, timestamptz, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.provider_busy(uuid, timestamptz, timestamptz) TO app_api;

-- 4. Automatic joined (D401) -------------------------------------------------------------------------------------------

-- When a member record of the organization is inserted active, becomes active, or gets a new phone while active, every
-- confirmed, started, unerased tour of that organization with that guest phone that is not yet joined is marked joined
-- by the backend. A guest who was already an active member before the tour is never marked: nothing fires at booking
-- time. Cancelled, future and erased tours never match. DEFINER, so that current_user is not app_api and the tours update
-- guard lets the source 'auto' through.
CREATE FUNCTION app.tour_mark_joined() RETURNS trigger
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
     AND NOT t.joined;
  RETURN NULL;
END
$$;
CREATE TRIGGER member_records_tour_joined_ins AFTER INSERT ON app.member_records
  FOR EACH ROW WHEN (NEW.active) EXECUTE FUNCTION app.tour_mark_joined();
CREATE TRIGGER member_records_tour_joined_upd AFTER UPDATE OF active, phone_e164 ON app.member_records
  FOR EACH ROW WHEN (
    NEW.active AND (OLD.active IS DISTINCT FROM NEW.active OR OLD.phone_e164 IS DISTINCT FROM NEW.phone_e164))
  EXECUTE FUNCTION app.tour_mark_joined();

-- 5. The 90-day erase (D398) -------------------------------------------------------------------------------------------

-- Sets the guest's name and phone to null, clears the cancel note and stamps guest_erased_at on up to p_limit tours that
-- ended at least 90 days ago. The reason, the marks and the time stay. Returns the number erased. The worker calls it;
-- nobody else may.
CREATE FUNCTION app.tour_guest_erase_sweep(p_limit integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_erased integer;
BEGIN
  WITH due AS (
    SELECT t.id
      FROM app.tours t
     WHERE t.guest_erased_at IS NULL
       AND t.ends_at <= pg_catalog.now() - interval '90 days'
     ORDER BY t.ends_at, t.id
     LIMIT p_limit
       FOR UPDATE SKIP LOCKED)
  UPDATE app.tours t
     SET guest_name = NULL, guest_phone_e164 = NULL, cancel_note = NULL, guest_erased_at = pg_catalog.now()
    FROM due
   WHERE t.id = due.id;
  GET DIAGNOSTICS v_erased = ROW_COUNT;
  RETURN v_erased;
END
$$;
REVOKE ALL ON FUNCTION app.tour_guest_erase_sweep(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.tour_guest_erase_sweep(integer) FROM app_api;
GRANT EXECUTE ON FUNCTION app.tour_guest_erase_sweep(integer) TO app_worker;

-- 6. Row level security, grants and permissions ------------------------------------------------------------------------

-- Trigger and guard functions follow the schema rule: PUBLIC loses EXECUTE, app_api keeps it.
REVOKE ALL ON FUNCTION app.check_tour_giver() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.check_tour_giver() TO app_api;
REVOKE ALL ON FUNCTION app.guard_tour_update() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_tour_update() TO app_api;
REVOKE ALL ON FUNCTION app.guard_tour_terminal() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_tour_terminal() TO app_api;
REVOKE ALL ON FUNCTION app.guard_tour_creator() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_tour_creator() TO app_api;
REVOKE ALL ON FUNCTION app.sync_appointment_time_block() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.sync_appointment_time_block() TO app_api;
REVOKE ALL ON FUNCTION app.drop_appointment_time_block() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.drop_appointment_time_block() TO app_api;
REVOKE ALL ON FUNCTION app.sync_tour_time_block() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.sync_tour_time_block() TO app_api;
REVOKE ALL ON FUNCTION app.tour_mark_joined() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.tour_mark_joined() TO app_api;

-- The time blocks are reached only by the triggers above: forced row level security, no policy, no grant.
ALTER TABLE app.staff_time_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.staff_time_blocks FORCE ROW LEVEL SECURITY;

ALTER TABLE app.tours ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.tours FORCE ROW LEVEL SECURITY;
-- no DELETE, no TRUNCATE
GRANT SELECT, INSERT, UPDATE ON app.tours TO app_api;

INSERT INTO app.role_permissions (role, permission) VALUES
  ('receptionist', 'tours.read'),
  ('receptionist', 'tours.manage_own'),
  ('manager', 'tours.read'),
  ('manager', 'tours.manage'),
  ('vice_manager', 'tours.read'),
  ('vice_manager', 'tours.manage'),
  ('fitness_manager', 'tours.read'),
  ('area_manager', 'tours.read'),
  ('area_manager', 'tours.manage'),
  ('chain_admin', 'tours.read'),
  ('chain_admin', 'tours.manage');

-- Visibility follows the acting role (D380): a live grant for the acting role in the branch, and tours.read for it.
-- Trainers, consultants and members hold no tours.read and see nothing.
CREATE POLICY tours_select ON app.tours FOR SELECT TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND (SELECT app.actor_has_role(app.ctx_role()))
         AND EXISTS (SELECT 1 FROM app.role_permissions rp
                      WHERE rp.role = app.ctx_role() AND rp.permission = 'tours.read'));
-- A tours.manage holder books for any receptionist of the branch; a tours.manage_own holder only for themself (D397).
-- Area managers and the chain admin act only in branches where they hold a grant, through app.actor_can.
CREATE POLICY tours_insert ON app.tours FOR INSERT TO app_api
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
              AND ((SELECT app.actor_can('tours.manage'))
                   OR ((SELECT app.actor_can('tours.manage_own')) AND giver_staff_id = (SELECT app.actor_staff_id()))));
-- The giver (tours.manage_own) changes only their own tours and never the giver; tours.manage changes any.
CREATE POLICY tours_update ON app.tours FOR UPDATE TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND ((SELECT app.actor_can('tours.manage'))
              OR ((SELECT app.actor_can('tours.manage_own')) AND giver_staff_id = (SELECT app.actor_staff_id()))))
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
              AND ((SELECT app.actor_can('tours.manage'))
                   OR ((SELECT app.actor_can('tours.manage_own')) AND giver_staff_id = (SELECT app.actor_staff_id()))));
