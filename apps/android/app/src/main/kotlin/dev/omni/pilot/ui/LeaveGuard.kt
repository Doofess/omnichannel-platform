package dev.omni.pilot.ui

import androidx.activity.compose.BackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import java.util.concurrent.atomic.AtomicInteger

/** How many pages are mid-write right now; the shell's tab taps read it before they leave a page. */
object LeaveGuard {
    private val holding = AtomicInteger()

    /** True while some page must not be left (a tap on the shown tab would pop it, which Back cannot do either). */
    val active: Boolean get() = holding.get() > 0

    fun hold() { holding.incrementAndGet() }

    fun release() { holding.decrementAndGet() }
}

/** While [busy], Back does nothing and the shown tab does not pop to its root. */
@Composable
fun BlockLeaving(busy: Boolean) {
    BackHandler(enabled = busy) {}
    DisposableEffect(busy) {
        if (busy) LeaveGuard.hold()
        onDispose { if (busy) LeaveGuard.release() }
    }
}
