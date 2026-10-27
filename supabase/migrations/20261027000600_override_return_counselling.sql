-- Plan 21 final review (I1): cancelling a consultant meeting that a manager booked with zero credit (override-funded)
-- writes an override_return entry (D142/D148). The policy let only a manager or the provider trainer write it, so a
-- receptionist or the meeting's consultant could not cancel such a meeting. Both may reverse it, for consultant
-- meetings only, whenever they may write the appointment at all. Nothing is returned to any package.

-- As in 20261027000100, plus one branch for override_return on a consultant meeting.
DROP POLICY IF EXISTS credit_ledger_insert ON app.credit_ledger;
CREATE POLICY credit_ledger_insert ON app.credit_ledger FOR INSERT TO app_api
  WITH CHECK (
    organization_id = app.ctx_org() AND branch_id = app.ctx_branch()
    AND (
      ((SELECT app.actor_has_role('manager', true)))
      OR (entry_kind = 'opening' AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() = 'consultant')
      OR (entry_kind = 'opening' AND (SELECT app.actor_is_staff(true)) AND app.ctx_role() = 'receptionist'
          AND (SELECT app.package_is_counselling(package_id)))
      OR (entry_kind IN ('consume', 'return')
          AND appointment_id IS NOT NULL
          AND (SELECT app.actor_may_write_appointment(appointment_id))
          AND (app.ctx_role() <> 'member' OR (entry_kind = 'consume' AND member_id = (SELECT app.actor_member_id())))
          -- a trainer consumes for a current trainee, but takes a credit back only as the session's provider
          -- (the same rule as the trainer USING of appointments_update)
          AND (app.ctx_role() <> 'trainer'
               OR ((SELECT app.actor_trains_member(member_id))
                   AND (entry_kind = 'consume'
                        OR EXISTS (SELECT 1 FROM app.appointments a
                                   WHERE a.id = credit_ledger.appointment_id
                                     AND a.provider_staff_id = (SELECT app.actor_staff_id()))))))
      -- cancelling an override-funded session reverses the override (D142); the session's provider trainer may do it
      -- for a current trainee exactly as they may take a package credit back. Every other override_* entry stays
      -- manager only.
      OR (entry_kind = 'override_return'
          AND appointment_id IS NOT NULL
          AND app.ctx_role() = 'trainer'
          AND (SELECT app.actor_may_write_appointment(appointment_id))
          AND (SELECT app.actor_trains_member(member_id))
          AND EXISTS (SELECT 1 FROM app.appointments a
                      WHERE a.id = credit_ledger.appointment_id
                        AND a.provider_staff_id = (SELECT app.actor_staff_id())))
      -- the same reversal for a counselling meeting: a receptionist, or the consultant who may write the meeting
      -- (its provider or booker), exactly as they may cancel it.
      OR (entry_kind = 'override_return'
          AND appointment_id IS NOT NULL
          AND app.ctx_role() IN ('receptionist', 'consultant')
          AND (SELECT app.actor_may_write_appointment(appointment_id))
          AND EXISTS (SELECT 1 FROM app.appointments a
                      WHERE a.id = credit_ledger.appointment_id
                        AND a.member_id = credit_ledger.member_id
                        AND a.kind = 'consultant_meeting'))
    ));
