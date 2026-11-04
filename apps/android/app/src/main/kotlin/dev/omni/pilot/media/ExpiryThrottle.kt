package dev.omni.pilot.media

/**
 * Lets a screen re-read its data (to get fresh picture links) at most once per [windowMs]. A file that stays broken
 * therefore cannot make the screen read in a loop. [clock] returns milliseconds.
 */
class ExpiryThrottle(private val clock: () -> Long, private val windowMs: Long = 60_000) {
    private var last: Long? = null

    @Synchronized
    fun tryAcquire(): Boolean {
        val now = clock()
        val before = last
        if (before != null && now - before < windowMs) return false
        last = now
        return true
    }
}
