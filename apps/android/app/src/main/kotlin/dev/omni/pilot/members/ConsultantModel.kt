package dev.omni.pilot.members

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.Provider
import dev.omni.pilot.api.model.ProviderProviderProfileKind
import dev.omni.pilot.api.model.ReassignConsultantBody
import dev.omni.pilot.api.reassignConsultant
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.Feedback
import kotlinx.coroutines.CoroutineScope

/**
 * Changing the member assigned consultant (port of `ConsultantSheet.tsx`, D245): an enabled consultant other than the
 * current one and a required reason. Only this member changes.
 */
class ConsultantModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    scope: CoroutineScope,
    member: () -> Member,
    providers: List<Provider>,
    onConflict: suspend () -> Boolean,
    newKey: () -> String = defaultKey,
    readProviders: (suspend () -> List<Provider>)? = null,
) : AssignModel(scope, member, providers, onConflict, newKey, readProviders) {
    val consultants: List<Provider>
        get() = candidates(providers, ProviderProviderProfileKind.CONSULTANT, member().assigned_consultant?.staff_id)

    override val choices: List<Provider> get() = consultants

    /** A first assignment is a choice; with one assigned it is a change (Expo's sheet always says change, `ConsultantSheet.tsx:83`). */
    val titleKey: String get() = if (member().assigned_consultant == null) K.CONSULTANT_CHOOSE_TITLE else K.CONSULTANT_CHANGE_TITLE

    override suspend fun send(current: Member, staffId: String, reason: String, key: String) {
        api.reassignConsultant(
            acting.branchId, acting.role, current.id,
            ReassignConsultantBody(consultant_staff_id = staffId, expected_member_version = current.version, reason = reason), Mutation(key),
        )
    }

    override fun afterSuccess(current: Member, name: String) {
        MemberChanges.changed(current.id)
        Feedback.show(K.FEEDBACK_CONSULTANT_CHANGED, mapOf("name" to name))
    }
}
