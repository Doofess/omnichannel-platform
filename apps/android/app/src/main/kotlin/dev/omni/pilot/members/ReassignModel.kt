package dev.omni.pilot.members

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.Provider
import dev.omni.pilot.api.model.ProviderProviderProfileKind
import dev.omni.pilot.api.model.ReassignBody
import dev.omni.pilot.api.reassignTrainer
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.Feedback
import kotlinx.coroutines.CoroutineScope

/**
 * Changing the member trainer (port of `ReassignSheet.tsx`, D124): an enabled trainer other than the current one and a
 * required reason. The server reassigns both partners of a couple (D224), so on success both pages are announced.
 * [providers] is every provider read for the window; [trainers] is what the chips offer.
 */
class ReassignModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    scope: CoroutineScope,
    member: () -> Member,
    providers: List<Provider>,
    onConflict: suspend () -> Boolean,
    newKey: () -> String = defaultKey,
    readProviders: (suspend () -> List<Provider>)? = null,
) : AssignModel(scope, member, providers, onConflict, newKey, readProviders) {
    val trainers: List<Provider>
        get() = candidates(providers, ProviderProviderProfileKind.TRAINER, member().assigned_trainer?.staff_id)

    override val choices: List<Provider> get() = trainers

    override suspend fun send(current: Member, staffId: String, reason: String, key: String) {
        api.reassignTrainer(
            acting.branchId, acting.role, current.id,
            ReassignBody(trainer_staff_id = staffId, expected_member_version = current.version, reason = reason), Mutation(key),
        )
    }

    override fun afterSuccess(current: Member, name: String) {
        val partner = current.partner?.member_id
        if (partner != null) MemberChanges.changed(current.id, partner) else MemberChanges.changed(current.id)
        Feedback.show(K.FEEDBACK_REASSIGNED, mapOf("name" to name))
    }
}
