package dev.omni.pilot.onboarding

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.publicBranch
import dev.omni.pilot.auth.BranchName
import kotlinx.coroutines.CancellationException

/** What the public branch page says about the branch's names: both of them, or no answer (keep what is stored). */
sealed interface BranchAnswer {
    data class Found(val name: BranchName) : BranchAnswer

    data object Failed : BranchAnswer
}

fun interface RememberedBranchSource {
    suspend fun fetch(branchId: String): BranchAnswer
}

/**
 * Reads the public branch page (no sign-in needed) and keeps its two names, trimmed as Windows keeps them; anything that
 * goes wrong, cancellation aside, is [BranchAnswer.Failed].
 */
class ApiRememberedBranchSource(private val api: ApiClient) : RememberedBranchSource {
    override suspend fun fetch(branchId: String): BranchAnswer = try {
        val branch = api.publicBranch(branchId)
        BranchAnswer.Found(BranchName(branch.name_he.trim(), branch.name_en.trim()))
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        BranchAnswer.Failed
    }
}
