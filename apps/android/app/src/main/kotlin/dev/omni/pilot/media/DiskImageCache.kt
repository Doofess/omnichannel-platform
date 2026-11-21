package dev.omni.pilot.media

import java.io.File
import java.io.FileOutputStream
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.nio.file.attribute.BasicFileAttributeView
import java.nio.file.attribute.BasicFileAttributes
import java.nio.file.attribute.FileTime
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
private const val SWEEP_EVERY_MS = 3_600_000L

/** A kept picture is deleted this long (seven days, D434) after it was stored, however often it was read. */
const val IMAGE_CACHE_MAX_AGE_MS = 604_800_000L

/**
 * The downloaded bytes of stored pictures, in the app's private cache folder (D430): one file per picture version,
 * named `<uuid>.s` (small) or `<uuid>.f` (full), at most [maxBytes] in all, the ones read longest ago going first.
 *
 * A file's modified time is when the picture was stored and its access time is when it was last read: [put] sets both,
 * [get] moves only the access time. A picture is deleted [IMAGE_CACHE_MAX_AGE_MS] after it was stored, however often it
 * was read (D434, as on Windows); a file stamped in the future (the device clock was set back) is not expired. [get]
 * never serves an expired picture; the folder is also swept of expired ones at the first [get] after this object is
 * built, then at most once an hour of [get]s (or when the clock went backwards past the last sweep), and at every [put].
 * Only after that does the size limit delete, the least recently read (access time) first.
 *
 * With no owner (null, or the empty id a fresh session has) nothing is read, written, removed or wiped.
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
    private var lastSweep: Long? = null

    /**
     * The bytes kept for this picture, or null (also for one stored [IMAGE_CACHE_MAX_AGE_MS] ago or longer, which is
     * deleted). Reading moves the access time, which orders the size-limit eviction; it never moves the modified time,
     * the moment of storing, so reading does not extend the picture's seven days.
     */
    suspend fun get(owner: String?, mediaId: String, v: ImageVariant): ByteArray? {
        if (owner.isNullOrEmpty()) return null
        val name = fileName(mediaId, v) ?: return null
        return locked(null) {
            if (!dir.isDirectory) return@locked null
            if (!ownedBy(owner)) {
                wipeFiles()
                return@locked null
            }
            val at = clock()
            val last = lastSweep
            if (last == null || at < last || at - last >= SWEEP_EVERY_MS) sweepExpired(at)
            val file = File(dir, name)
            if (!file.isFile) return@locked null
            val modified = Files.readAttributes(file.toPath(), BasicFileAttributes::class.java).lastModifiedTime()
            if (expired(modified, at)) {
                file.delete()
                return@locked null
            }
            val bytes = file.readBytes()
            stamp(file, modified.toMillis(), at)
            bytes
        }
    }

    /**
     * Keeps [bytes]. [isCurrent] is asked inside the lock, after any wipe that was waiting has finished: a download that
     * completes after a sign-out or an owner change writes nothing.
     */
    suspend fun put(owner: String?, mediaId: String, v: ImageVariant, bytes: ByteArray, isCurrent: () -> Boolean) {
        if (owner.isNullOrEmpty()) return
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
            val at = clock()
            stamp(file, at, at)
            sweepExpired(at)
            evict()
        }
    }

    /** Deletes one picture, for example a file that did not decode. */
    suspend fun remove(owner: String?, mediaId: String, v: ImageVariant) {
        if (owner.isNullOrEmpty()) return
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

    /** Stored [IMAGE_CACHE_MAX_AGE_MS] ago or longer; a time in the future is not expired. */
    private fun expired(modified: FileTime, at: Long): Boolean = at - modified.toMillis() >= IMAGE_CACHE_MAX_AGE_MS

    /** Sets the modified time (when stored) and the access time (when last read) in one call; a failure is ignored. */
    private fun stamp(file: File, modified: Long, accessed: Long) {
        try {
            Files.getFileAttributeView(file.toPath(), BasicFileAttributeView::class.java)
                .setTimes(FileTime.fromMillis(modified), FileTime.fromMillis(accessed), null)
        } catch (_: Exception) {
            // Left as the file system has it: the picture is still served and ages by its real modified time.
        }
    }

    /**
     * Deletes the expired pictures. An entry that cannot be read or deleted is skipped, for the next sweep: it never
     * fails the read or the store that ran the sweep, and [get] does not serve an expired picture meanwhile.
     */
    private fun sweepExpired(at: Long) {
        lastSweep = at
        val entries = try {
            dir.listFiles()
        } catch (_: Exception) {
            null
        } ?: return
        for (entry in entries) {
            if (!FILE_NAME.matches(entry.name)) continue
            try {
                val modified = Files.readAttributes(entry.toPath(), BasicFileAttributes::class.java).lastModifiedTime()
                if (expired(modified, at)) entry.delete()
            } catch (_: Exception) {
                continue
            }
        }
    }

    private fun evict() {
        val files = dir.listFiles()?.filter { it.isFile && FILE_NAME.matches(it.name) } ?: return
        // A file whose times cannot be read still counts and goes first, as the one read longest ago.
        val read = files.map { file ->
            val accessed = try {
                Files.readAttributes(file.toPath(), BasicFileAttributes::class.java).lastAccessTime().toMillis()
            } catch (_: Exception) {
                Long.MIN_VALUE
            }
            file to accessed
        }
        var total = read.sumOf { it.first.length() }
        for ((file, _) in read.sortedWith(compareBy<Pair<File, Long>> { it.second }.thenBy { it.first.name })) {
            if (total <= maxBytes) break
            val size = file.length()
            if (file.delete()) total -= size
        }
    }
}
