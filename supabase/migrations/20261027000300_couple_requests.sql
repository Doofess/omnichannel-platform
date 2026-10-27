-- Couple link requests (plan 21, Task 4; rulings 7-10, D201, D224).
-- A consultant or manager asks to link two members of one branch (the API inserts the row under the actor's policies);
-- each member confirms or declines (in the app, or at the desk through a receptionist or manager); the second
-- confirmation links them with the same writes as apps/api/src/couples/link.ts (linkCouple). Answers go only through
-- app.couple_request_answer, a SECURITY DEFINER function: a member reads only their own request rows and never writes
-- the table, and the link touches rows no member session may (the couple, the partner's member record, audit, outbox).
-- A request that is not open is immutable. An open row past expires_at counts as expired for answers but is still
-- open at the database level until the API marks it expired (ruling 8), so it still blocks a second open request.

-- 1. The table ---------------------------------------------------------------------------------------------------------

CREATE TABLE app.couple_link_requests (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL,
  branch_id             uuid NOT NULL,
  member_a              uuid NOT NULL,
  member_b              uuid NOT NULL,
  requested_by_staff_id uuid NOT NULL,
  requested_at          timestamptz NOT NULL DEFAULT now(),
  expires_at            timestamptz NOT NULL,
  a_answer              text,
  b_answer              text,
  a_answered_at         timestamptz,
  b_answered_at         timestamptz,
  a_via                 text,
  b_via                 text,
  a_desk_staff_id       uuid,
  b_desk_staff_id       uuid,
  state                 text NOT NULL DEFAULT 'open',
  closed_at             timestamptz,
  withdrawn_by_staff_id uuid,
  couple_id             uuid,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  version               int NOT NULL DEFAULT 1,
  CONSTRAINT couple_link_requests_member_a_fk FOREIGN KEY (organization_id, branch_id, member_a)
    REFERENCES app.member_records (organization_id, branch_id, id),
  CONSTRAINT couple_link_requests_member_b_fk FOREIGN KEY (organization_id, branch_id, member_b)
    REFERENCES app.member_records (organization_id, branch_id, id),
  CONSTRAINT couple_link_requests_requested_by_fk FOREIGN KEY (organization_id, requested_by_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT couple_link_requests_withdrawn_by_fk FOREIGN KEY (organization_id, withdrawn_by_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT couple_link_requests_a_desk_fk FOREIGN KEY (organization_id, a_desk_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT couple_link_requests_b_desk_fk FOREIGN KEY (organization_id, b_desk_staff_id)
    REFERENCES app.staff_members (organization_id, id),
  CONSTRAINT couple_link_requests_couple_fk FOREIGN KEY (organization_id, branch_id, couple_id)
    REFERENCES app.couples (organization_id, branch_id, id),
  -- canonical order: a pair has one spelling
  CONSTRAINT couple_link_requests_member_order_check CHECK (member_a < member_b),
  -- seven days from the request (fixed value of plan 21)
  CONSTRAINT couple_link_requests_expiry_check CHECK (expires_at = requested_at + interval '7 days'),
  CONSTRAINT couple_link_requests_state_check CHECK (state IN ('open', 'linked', 'declined', 'withdrawn', 'expired')),
  -- one side's answer is recorded whole: answer, time and route together; a desk answer names the desk staff member
  CONSTRAINT couple_link_requests_a_answer_check CHECK (
    (a_answer IS NULL AND a_answered_at IS NULL AND a_via IS NULL AND a_desk_staff_id IS NULL)
    OR (a_answer IN ('confirmed', 'declined') AND a_answered_at IS NOT NULL
        AND ((a_via = 'app' AND a_desk_staff_id IS NULL) OR (a_via = 'desk' AND a_desk_staff_id IS NOT NULL)))),
  CONSTRAINT couple_link_requests_b_answer_check CHECK (
    (b_answer IS NULL AND b_answered_at IS NULL AND b_via IS NULL AND b_desk_staff_id IS NULL)
    OR (b_answer IN ('confirmed', 'declined') AND b_answered_at IS NOT NULL
        AND ((b_via = 'app' AND b_desk_staff_id IS NULL) OR (b_via = 'desk' AND b_desk_staff_id IS NOT NULL)))),
  CONSTRAINT couple_link_requests_closed_check CHECK ((state = 'open') = (closed_at IS NULL)),
  CONSTRAINT couple_link_requests_withdrawn_check CHECK ((state = 'withdrawn') = (withdrawn_by_staff_id IS NOT NULL)),
  CONSTRAINT couple_link_requests_declined_check CHECK (
    state <> 'declined' OR a_answer = 'declined' OR b_answer = 'declined'),
  CONSTRAINT couple_link_requests_linked_check CHECK (
    (state = 'linked') = (couple_id IS NOT NULL)
    AND (state <> 'linked' OR (a_answer = 'confirmed' AND b_answer = 'confirmed'))),
  CONSTRAINT couple_link_requests_version_check CHECK (version >= 1)
);
CREATE INDEX couple_link_requests_member_a_idx ON app.couple_link_requests (organization_id, branch_id, member_a);
CREATE INDEX couple_link_requests_member_b_idx ON app.couple_link_requests (organization_id, branch_id, member_b);
CREATE INDEX couple_link_requests_open_idx ON app.couple_link_requests (organization_id, branch_id, requested_at, id)
  WHERE state = 'open';
CREATE INDEX couple_link_requests_requested_by_idx ON app.couple_link_requests (organization_id, requested_by_staff_id);
CREATE INDEX couple_link_requests_withdrawn_by_idx ON app.couple_link_requests (organization_id, withdrawn_by_staff_id);
CREATE INDEX couple_link_requests_a_desk_idx ON app.couple_link_requests (organization_id, a_desk_staff_id);
CREATE INDEX couple_link_requests_b_desk_idx ON app.couple_link_requests (organization_id, b_desk_staff_id);
CREATE INDEX couple_link_requests_couple_idx ON app.couple_link_requests (organization_id, branch_id, couple_id);

CREATE TRIGGER couple_link_requests_touch_version BEFORE UPDATE ON app.couple_link_requests
  FOR EACH ROW EXECUTE FUNCTION app.touch_version();
-- A request that is not open is history: immutable. Rows are never deleted.
CREATE TRIGGER couple_link_requests_closed_immutable BEFORE UPDATE ON app.couple_link_requests
  FOR EACH ROW WHEN (OLD.state <> 'open') EXECUTE FUNCTION app.deny_change();
CREATE TRIGGER couple_link_requests_no_delete BEFORE DELETE ON app.couple_link_requests
  FOR EACH ROW EXECUTE FUNCTION app.deny_change();

-- Through the API only three columns change, and only two ways: open -> withdrawn by the acting staff member, or
-- open -> expired once expires_at has passed. Answers and the link are written by app.couple_request_answer (definer,
-- so current_user is not app_api there).
CREATE FUNCTION app.guard_couple_request_update() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'app_api' AND session_user <> 'app_operator' THEN
    IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
       OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
       OR NEW.member_a IS DISTINCT FROM OLD.member_a
       OR NEW.member_b IS DISTINCT FROM OLD.member_b
       OR NEW.requested_by_staff_id IS DISTINCT FROM OLD.requested_by_staff_id
       OR NEW.requested_at IS DISTINCT FROM OLD.requested_at
       OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
       OR NEW.a_answer IS DISTINCT FROM OLD.a_answer
       OR NEW.b_answer IS DISTINCT FROM OLD.b_answer
       OR NEW.a_answered_at IS DISTINCT FROM OLD.a_answered_at
       OR NEW.b_answered_at IS DISTINCT FROM OLD.b_answered_at
       OR NEW.a_via IS DISTINCT FROM OLD.a_via
       OR NEW.b_via IS DISTINCT FROM OLD.b_via
       OR NEW.a_desk_staff_id IS DISTINCT FROM OLD.a_desk_staff_id
       OR NEW.b_desk_staff_id IS DISTINCT FROM OLD.b_desk_staff_id
       OR NEW.couple_id IS DISTINCT FROM OLD.couple_id THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
    IF NEW.state = 'withdrawn' THEN
      IF NEW.withdrawn_by_staff_id IS DISTINCT FROM app.actor_staff_id() THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
      END IF;
    ELSIF NEW.state = 'expired' THEN
      IF OLD.expires_at > pg_catalog.now() OR NEW.withdrawn_by_staff_id IS NOT NULL THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
      END IF;
    ELSE
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER couple_link_requests_update_guard BEFORE UPDATE ON app.couple_link_requests
  FOR EACH ROW EXECUTE FUNCTION app.guard_couple_request_update();

-- At most one open request names a member (ruling 7). Deferred, so a transaction may close one request and open
-- another; definer because a member's session reads only its own rows. The API takes both member locks first, which
-- serialises creators; past-due open rows still count until they are marked expired (ruling 8).
CREATE FUNCTION app.check_couple_request_open() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF EXISTS (
       SELECT 1 FROM app.couple_link_requests o
        WHERE o.organization_id = NEW.organization_id AND o.branch_id = NEW.branch_id
          AND o.id <> NEW.id AND o.state = 'open'
          AND (o.member_a IN (NEW.member_a, NEW.member_b) OR o.member_b IN (NEW.member_a, NEW.member_b))) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'COUPLE_REQUEST_OPEN';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER couple_link_requests_open_check AFTER INSERT OR UPDATE ON app.couple_link_requests
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.state = 'open') EXECUTE FUNCTION app.check_couple_request_open();

-- 2. Row level security and grants -------------------------------------------------------------------------------------

ALTER TABLE app.couple_link_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.couple_link_requests FORCE ROW LEVEL SECURITY;
-- no DELETE, no TRUNCATE
GRANT SELECT, INSERT, UPDATE ON app.couple_link_requests TO app_api;

-- Receptionists (the desk), consultants and managers read the branch's requests; a member reads the rows naming them.
CREATE POLICY couple_link_requests_select ON app.couple_link_requests FOR SELECT TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
         AND (((SELECT app.actor_is_staff()) AND app.ctx_role() IN ('receptionist', 'consultant', 'manager'))
              OR member_a = (SELECT app.actor_member_id())
              OR member_b = (SELECT app.actor_member_id())));
-- Consultants and managers create a request as themselves, open and unanswered (like linking, D124, D224).
CREATE POLICY couple_link_requests_insert ON app.couple_link_requests FOR INSERT TO app_api
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
              AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() IN ('consultant', 'manager')
              AND requested_by_staff_id = (SELECT app.actor_staff_id())
              AND state = 'open' AND closed_at IS NULL AND couple_id IS NULL AND withdrawn_by_staff_id IS NULL
              AND a_answer IS NULL AND b_answer IS NULL);
-- Consultants and managers close an open request (withdraw, or mark it expired); the guard trigger limits how.
CREATE POLICY couple_link_requests_update ON app.couple_link_requests FOR UPDATE TO app_api
  USING (organization_id = app.ctx_org() AND branch_id = app.ctx_branch() AND state = 'open'
         AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() IN ('consultant', 'manager'))
  WITH CHECK (organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
              AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() IN ('consultant', 'manager'));

-- The notification worker reads requests to build notices (Task 7); it writes none.
GRANT SELECT ON app.couple_link_requests TO app_worker;
CREATE POLICY couple_link_requests_worker_select ON app.couple_link_requests FOR SELECT TO app_worker USING (true);

-- 3. Answering ---------------------------------------------------------------------------------------------------------

-- One member's answer (p_member) to an open, unexpired request. A member answers their own side in the app
-- (p_via = 'app'); a receptionist or manager with a write grant records a member's answer at the desk (p_via = 'desk',
-- D201). Anyone else is FORBIDDEN. A decline closes the request and notifies through the outbox. The second
-- confirmation re-checks ruling 7 (both registered, neither linked, one shared current trainer) and, if it passes,
-- links the pair exactly as linkCouple does: the couples row (linked_by = the requesting staff member), both
-- member_records.couple_id, an audit row per member and the couple.linked outbox event; a failed re-check raises with
-- nothing written. Lock order: both member rows ascending, then the request row.
CREATE FUNCTION app.couple_request_answer(
  p_request uuid, p_member uuid, p_answer text, p_via text, p_operation uuid)
RETURNS TABLE (state text, couple_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_role text := app.ctx_role();
  v_org uuid := app.ctx_org();
  v_branch uuid := app.ctx_branch();
  v_desk_staff uuid;
  v_req app.couple_link_requests%ROWTYPE;
  v_is_a boolean;
  v_other text;
  v_other_member uuid;
  v_ta uuid;
  v_tb uuid;
  v_couple uuid;
  v_version int;
  v_closed boolean;
  v_new_state text;
BEGIN
  IF v_role IS NULL OR v_org IS NULL OR v_branch IS NULL OR app.ctx_account() IS NULL OR app.ctx_session() IS NULL
     OR NOT app.actor_session_ok() THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  IF p_request IS NULL OR p_member IS NULL OR p_answer IS NULL OR p_answer NOT IN ('confirmed', 'declined')
     OR p_via IS NULL OR p_via NOT IN ('app', 'desk') THEN
    RAISE EXCEPTION 'INVALID_REQUEST';
  END IF;
  IF v_role = 'member' THEN
    IF p_via <> 'app' OR app.actor_member_id() IS DISTINCT FROM p_member THEN
      RAISE EXCEPTION 'FORBIDDEN';
    END IF;
  ELSIF v_role IN ('receptionist', 'manager') THEN
    IF p_via <> 'desk' OR NOT app.actor_has_role(v_role, true) THEN
      RAISE EXCEPTION 'FORBIDDEN';
    END IF;
    v_desk_staff := app.actor_staff_id();
  ELSE
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  -- The request's two members first (they are fixed for the row), then lock them ascending, then the request.
  SELECT r.* INTO v_req FROM app.couple_link_requests r
   WHERE r.id = p_request AND r.organization_id = v_org AND r.branch_id = v_branch;
  IF NOT FOUND OR p_member NOT IN (v_req.member_a, v_req.member_b) THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;
  PERFORM 1 FROM app.member_records m
   WHERE m.organization_id = v_org AND m.branch_id = v_branch AND m.id = v_req.member_a FOR UPDATE;
  PERFORM 1 FROM app.member_records m
   WHERE m.organization_id = v_org AND m.branch_id = v_branch AND m.id = v_req.member_b FOR UPDATE;
  SELECT r.* INTO v_req FROM app.couple_link_requests r WHERE r.id = p_request FOR UPDATE;

  -- Re-check everything after the locks: an earlier answer may have closed or answered the request meanwhile.
  IF v_req.state <> 'open' OR v_req.expires_at <= pg_catalog.now() THEN
    RAISE EXCEPTION 'COUPLE_REQUEST_CLOSED';
  END IF;
  v_is_a := p_member = v_req.member_a;
  IF (v_is_a AND v_req.a_answer IS NOT NULL) OR (NOT v_is_a AND v_req.b_answer IS NOT NULL) THEN
    RAISE EXCEPTION 'COUPLE_REQUEST_ANSWERED';
  END IF;
  v_other := CASE WHEN v_is_a THEN v_req.b_answer ELSE v_req.a_answer END;
  v_other_member := CASE WHEN v_is_a THEN v_req.member_b ELSE v_req.member_a END;

  IF p_answer = 'confirmed' AND v_other = 'confirmed' THEN
    -- Ruling 7 again, with nothing written yet.
    IF EXISTS (SELECT 1 FROM app.member_records m
                WHERE m.organization_id = v_org AND m.branch_id = v_branch
                  AND m.id IN (v_req.member_a, v_req.member_b) AND m.admission_state <> 'registered') THEN
      RAISE EXCEPTION 'INVALID_REQUEST';
    END IF;
    IF EXISTS (SELECT 1 FROM app.member_records m
                WHERE m.organization_id = v_org AND m.branch_id = v_branch
                  AND m.id IN (v_req.member_a, v_req.member_b) AND m.couple_id IS NOT NULL) THEN
      RAISE EXCEPTION 'MEMBER_ALREADY_LINKED';
    END IF;
    SELECT ta.trainer_staff_id INTO v_ta FROM app.trainer_assignments ta
     WHERE ta.organization_id = v_org AND ta.branch_id = v_branch AND ta.member_id = v_req.member_a
       AND ta.valid_from <= pg_catalog.now() AND (ta.valid_until IS NULL OR ta.valid_until > pg_catalog.now());
    SELECT ta.trainer_staff_id INTO v_tb FROM app.trainer_assignments ta
     WHERE ta.organization_id = v_org AND ta.branch_id = v_branch AND ta.member_id = v_req.member_b
       AND ta.valid_from <= pg_catalog.now() AND (ta.valid_until IS NULL OR ta.valid_until > pg_catalog.now());
    IF v_ta IS NULL OR v_tb IS NULL OR v_ta <> v_tb THEN
      RAISE EXCEPTION 'COUPLE_TRAINER_MISMATCH';
    END IF;

    v_couple := pg_catalog.gen_random_uuid();
    INSERT INTO app.couples (id, organization_id, branch_id, member_a, member_b, linked_by_staff_id)
    VALUES (v_couple, v_org, v_branch, v_req.member_a, v_req.member_b, v_req.requested_by_staff_id);
    UPDATE app.member_records m SET couple_id = v_couple
     WHERE m.organization_id = v_org AND m.branch_id = v_branch AND m.id IN (v_req.member_a, v_req.member_b);

    INSERT INTO app.outbox_events
      (id, organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version,
       payload, dedup_key, occurred_at, available_at)
    VALUES (pg_catalog.gen_random_uuid(), v_org, v_branch, 'couple', v_couple, 1, 'couple.linked', 1,
            pg_catalog.jsonb_build_object(
              'couple_id', v_couple, 'member_a', v_req.member_a, 'member_b', v_req.member_b,
              'trainer_staff_id', v_ta, 'request_id', v_req.id,
              'requested_by_staff_id', v_req.requested_by_staff_id),
            'couple.linked:' || v_couple::text, pg_catalog.now(), pg_catalog.now());
    INSERT INTO app.audit_log
      (organization_id, branch_id, subject_kind, subject_id, action, actor_user_id, actor_staff_id, actor_role,
       actor_session_id, operation_id, before_redacted, after_redacted, reason)
    SELECT v_org, v_branch, 'member', pair.me, 'couple.link', app.ctx_account(), v_desk_staff, v_role,
           app.ctx_session(), p_operation,
           pg_catalog.jsonb_build_object('couple_id', NULL),
           pg_catalog.jsonb_build_object(
             'couple_id', v_couple, 'partner_member_id', pair.partner, 'request_id', v_req.id,
             'requested_by_staff_id', v_req.requested_by_staff_id),
           NULL
      FROM (VALUES (v_req.member_a, v_req.member_b), (v_req.member_b, v_req.member_a)) AS pair (me, partner);
    v_new_state := 'linked';
  ELSIF p_answer = 'declined' THEN
    v_new_state := 'declined';
  ELSE
    v_new_state := 'open';
  END IF;
  v_closed := v_new_state <> 'open';

  UPDATE app.couple_link_requests r SET
    a_answer = CASE WHEN v_is_a THEN p_answer ELSE r.a_answer END,
    a_answered_at = CASE WHEN v_is_a THEN pg_catalog.now() ELSE r.a_answered_at END,
    a_via = CASE WHEN v_is_a THEN p_via ELSE r.a_via END,
    a_desk_staff_id = CASE WHEN v_is_a THEN v_desk_staff ELSE r.a_desk_staff_id END,
    b_answer = CASE WHEN v_is_a THEN r.b_answer ELSE p_answer END,
    b_answered_at = CASE WHEN v_is_a THEN r.b_answered_at ELSE pg_catalog.now() END,
    b_via = CASE WHEN v_is_a THEN r.b_via ELSE p_via END,
    b_desk_staff_id = CASE WHEN v_is_a THEN r.b_desk_staff_id ELSE v_desk_staff END,
    state = v_new_state,
    closed_at = CASE WHEN v_closed THEN pg_catalog.now() ELSE NULL END,
    couple_id = v_couple
   WHERE r.id = p_request
  RETURNING r.version INTO v_version;

  IF v_new_state = 'declined' THEN
    INSERT INTO app.outbox_events
      (id, organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version,
       payload, dedup_key, occurred_at, available_at)
    VALUES (pg_catalog.gen_random_uuid(), v_org, v_branch, 'couple_request', p_request, v_version,
            'couple_request.declined', 1,
            pg_catalog.jsonb_build_object(
              'request_id', p_request, 'declined_by_member_id', p_member, 'other_member_id', v_other_member,
              'requested_by_staff_id', v_req.requested_by_staff_id),
            'couple_request.declined:' || p_request::text, pg_catalog.now(), pg_catalog.now());
  END IF;

  RETURN QUERY SELECT v_new_state, v_couple;
END
$$;
REVOKE ALL ON FUNCTION app.couple_request_answer(uuid, uuid, text, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.couple_request_answer(uuid, uuid, text, text, uuid) TO app_api;

-- Trigger functions: executable by app_api like the other guards (the table's triggers run as the invoking role).
REVOKE ALL ON FUNCTION app.guard_couple_request_update() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_couple_request_update() TO app_api;
REVOKE ALL ON FUNCTION app.check_couple_request_open() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.check_couple_request_open() TO app_api;
