package dev.omni.pilot.media

import java.io.File
import java.io.FileOutputStream
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

private val UUID_NAME = Regex("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
private val FILE_NAME = Regex(UUID_NAME.pattern + "\\.[sf]")
private const val OWNER_FILE = "owner"
private const val TEMP_SUFFIX = ".tmp"

/**
 * The downloaded bytes of stored pictures, in the app's private cache folder (D430): one file per picture version,
 * named `<uuid>.s` (small) or `<uuid>.f` (full), at most [maxBytes] in all, the ones read longest ago going first.
 *
 * A file `owner` holds the SHA-256 of the signed-in user id (never the id): a read or write for any other owner wipes the
 * whole folder first, so one person's pictures are never shown to the next. Every operation takes one lock, and runs on
 * [io]. A file system error never reaches the caller: the picture is then simply not served from, or kept on, disk, and
 * nothing is logged (a path or a name could identify a person).
 */
class DiskImageCache(
    private val dir: File,
    private val maxBytes: Long = 52_428_800L,
    private val io: CoroutineDispatcher = Dispatchers.IO,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    private val lock = Mutex()

    /** The bytes kept for this picture, or null. Reading counts as use for the least-recently-read order. */
    suspend fun get(owner: String, mediaId: String, v: ImageVariant): ByteArray? {
        val name = fileName(mediaId, v) ?: return null
        return locked(null) {
            if (!dir.isDirectory) return@locked null
            if (!ownedBy(owner)) {
                wipeFiles()
                return@locked null
            }
            val file = File(dir, name)
            if (!file.isFile) return@locked null
            val bytes = file.readBytes()
            file.setLastModified(clock())
            bytes
        }
    }

    /**
     * Keeps [bytes]. [isCurrent] is asked inside the lock, after any wipe that was waiting has finished: a download that
     * completes after a sign-out or an owner change writes nothing.
     */
    suspend fun put(owner: String, mediaId: String, v: ImageVariant, bytes: ByteArray, isCurrent: () -> Boolean) {
        val name = fileName(mediaId, v) ?: return
        if (bytes.size > maxBytes) return
        locked(Unit) {
            if (!isCurrent()) return@locked
            if (!dir.isDirectory && !dir.mkdirs() && !dir.isDirectory) return@locked
            sweepTemps()
            if (!ownedBy(owner)) {
                wipeFiles()
                writeAtomic(OWNER_FILE, ownerHash(owner).toByteArray(Charsets.UTF_8))
            }
            val file = writeAtomic(name, bytes)
            file.setLastModified(clock())
            evict()
        }
    }

    /** Deletes one picture, for example a file that did not decode. */
    suspend fun remove(owner: String, mediaId: String, v: ImageVariant) {
        val name = fileName(mediaId, v) ?: return
        locked(Unit) {
            if (!dir.isDirectory) return@locked
            if (!ownedBy(owner)) {
                wipeFiles()
                return@locked
            }
            File(dir, name).delete()
        }
    }

    /** Erases every file, the owner file and any temp file included. */
    suspend fun wipe() {
        locked(Unit) { wipeFiles() }
    }

    private suspend fun <T> locked(fallback: T, block: () -> T): T = withContext(io) {
        lock.withLock {
            try {
                block()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                fallback
            }
        }
    }

    /** Null for an id that is not a lowercase UUID: such an id is never turned into a path. */
    private fun fileName(mediaId: String, v: ImageVariant): String? =
        if (UUID_NAME.matches(mediaId)) mediaId + if (v == ImageVariant.Small) ".s" else ".f" else null

    private fun ownerHash(owner: String): String =
        MessageDigest.getInstance("SHA-256").digest(owner.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }

    private fun ownedBy(owner: String): Boolean {
        val marker = File(dir, OWNER_FILE)
        return marker.isFile && marker.readText(Charsets.UTF_8) == ownerHash(owner)
    }

    /** The owner file goes first, so a wipe cut short leaves files that no one owns, which are never served. */
    private fun wipeFiles() {
        File(dir, OWNER_FILE).delete()
        dir.listFiles()?.forEach { it.deleteRecursively() }
    }

    private fun sweepTemps() {
        dir.listFiles()?.forEach { if (it.name.endsWith(TEMP_SUFFIX)) it.delete() }
    }

    /** Written to a temp file in the same folder, then renamed over the name, so a read never sees half a file. */
    private fun writeAtomic(name: String, bytes: ByteArray): File {
        val temp = File(dir, UUID.randomUUID().toString() + TEMP_SUFFIX)
        val target = File(dir, name)
        try {
            FileOutputStream(temp).use { it.write(bytes) }
            try {
                Files.move(temp.toPath(), target.toPath(), StandardCopyOption.ATOMIC_MOVE)
            } catch (_: AtomicMoveNotSupportedException) {
                Files.move(temp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING)
            }
        } finally {
            temp.delete()
        }
        return target
    }

    private fun evict() {
        val files = dir.listFiles()?.filter { it.isFile && FILE_NAME.matches(it.name) } ?: return
        var total = files.sumOf { it.length() }
        for (file in files.sortedWith(compareBy<File> { it.lastModified() }.thenBy { it.name })) {
            if (total <= maxBytes) break
            val size = file.length()
            if (file.delete()) total -= size
        }
    }
}
