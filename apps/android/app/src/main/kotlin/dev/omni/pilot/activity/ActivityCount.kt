package dev.omni.pilot.activity

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.activityCount
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * The number on the Activity tab for one acting role at one branch (S17, D380): the server's count of rows that need
 * attention, capped at 100. A failed read keeps the last value; the next refresh tries again.
 */
class ActivityCount(
    private val api: ApiClient,
    private val branchId: String,
    private val role: ActingRole,
) {
    private val _count = MutableStateFlow(0)
    val count: StateFlow<Int> = _count.asStateFlow()

    suspend fun refresh() {
        try {
            _count.value = api.activityCount(branchId, role).count
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // Keeps the number shown; the badge is a hint, never an error.
        }
    }
}

/** What the badge shows: 1 to 99, `99+` from 100, and nothing (null) at 0. */
fun badgeText(count: Int): String? = when {
    count <= 0 -> null
    count >= 100 -> "99+"
    else -> count.toString()
}
