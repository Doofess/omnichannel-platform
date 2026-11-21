package dev.omni.pilot.members

import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.memberPhotos
import dev.omni.pilot.api.model.MemberPhotoEntry
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/** A member's signed photo links as the photos call answered them; [smallUrl] is the one a list card loads when it is there. */
data class PhotoRef(val url: String, val smallUrl: String?, val expiresAt: String)

/** The photos call takes at most this many ids. */
internal const val PHOTO_IDS_PER_CALL = 50

/**
 * The photos of the members on the Members list (D471): [ask] is given the ids of a loaded page and asks, in calls of at most
 * [PHOTO_IDS_PER_CALL], for the ones not asked yet; [photos] is the map of what came back (a member without a photo has no
 * entry). An id is never asked again once it was answered. A failed call leaves the cards without photos, shows nothing, and
 * gives its ids back so the next change of the list asks for them again; the list itself is never affected. [reset] forgets
 * everything (an expired link: the rows on screen are asked for again).
 * The map lives as long as its owner, which is made for one branch and one acting role.
 */
class MemberPhotos(private val api: ApiClient, private val branchId: String, private val role: ActingRole) {
    private val _photos = MutableStateFlow<Map<String, PhotoRef>>(emptyMap())
    val photos: StateFlow<Map<String, PhotoRef>> = _photos.asStateFlow()

    private val asked = HashSet<String>()
    private var epoch = 0

    /** Asks for the photos of [ids] that were not asked yet. Returns when the calls are done; it never throws but cancellation. */
    suspend fun ask(ids: List<String>) {
        val (fresh, mine) = synchronized(asked) { ids.distinct().filter { asked.add(it) } to epoch }
        val chunks = fresh.chunked(PHOTO_IDS_PER_CALL)
        for ((index, chunk) in chunks.withIndex()) {
            try {
                val entries = api.memberPhotos(branchId, role, chunk)
                if (mine == synchronized(asked) { epoch }) _photos.update { it + entries.associate { e -> e.member_id to e.ref() } }
            } catch (e: CancellationException) {
                // The chunk in flight and every chunk after it were never answered: all of them are asked again next time.
                synchronized(asked) { if (mine == epoch) asked.removeAll(chunks.drop(index).flatten().toSet()) }
                throw e
            } catch (_: Exception) {
                synchronized(asked) { if (mine == epoch) asked.removeAll(chunk.toSet()) }
            }
        }
    }

    /** Forgets what was asked, so [ask] asks again (the links the screen holds no longer load). The old pictures stay until new links come. */
    fun reset() {
        synchronized(asked) {
            epoch++
            asked.clear()
        }
    }

    private fun MemberPhotoEntry.ref() = PhotoRef(url, small_url, expires_at)
}
