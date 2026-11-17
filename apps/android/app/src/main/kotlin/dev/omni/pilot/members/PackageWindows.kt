package dev.omni.pilot.members

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import dev.omni.pilot.accounts.RecoveryDialog
import dev.omni.pilot.accounts.SessionsRevokeDialog

/**
 * The add, extend, member-administration or other window that [vm] holds open, shown over the page whatever the page itself shows: a refresh that fails
 * and swaps the page for its error banner leaves the window and its input alone. The extend window closes once a reload
 * no longer has its package.
 */
@Composable
fun PackageWindows(vm: MemberPageViewModel) {
    val window by vm.packageWindow.collectAsState()
    val state by vm.state.collectAsState()
    val close = vm::closePackageWindow
    val work = rememberCoroutineScope()
    when (val w = window) {
        is PackageWindow.Add -> {
            val member = state.member
            if (member != null) AddPackageDialog(w.model, member, onDone = close, onDismiss = close)
        }
        is PackageWindow.Extend -> {
            // Reading state.packages here is what makes this recompose on every reload; the model finds its package by id.
            ClosesWhenGone(state.packages == null || w.model.gone, close) { ExtendExpiryDialog(w.model, onDone = close, onDismiss = close) }
        }
        is PackageWindow.Reassign -> {
            val member = state.member
            if (member != null) ReassignDialog(w.model, member, onDone = close, onDismiss = close)
        }
        is PackageWindow.Consultant -> ConsultantDialog(w.model, onDone = close, onDismiss = close)
        is PackageWindow.Unlink -> {
            val member = state.member
            ClosesWhenGone(member == null || w.model.gone, close) { if (member != null) UnlinkDialog(w.model, member, onDone = close, onDismiss = close) }
        }
        is PackageWindow.Stop -> {
            // The model reads the page's series list, so reading state.standing here recomposes on every reload.
            ClosesWhenGone(state.standing == null || w.model.gone, close) { StopSeriesDialog(w.model, onDone = close, onDismiss = close) }
        }
        is PackageWindow.Free -> {
            val member = state.member
            if (member != null) FreeWorkoutDialog(w.model, member, onDone = close, onDismiss = close)
        }
        is PackageWindow.Activity -> {
            val member = state.member
            ClosesWhenGone(member == null || w.model.gone, close) { if (member != null) ActivityDialog(w.model, member, onDone = close, onDismiss = close) }
        }
        is PackageWindow.MembershipExpiry -> {
            val member = state.member
            ClosesWhenGone(member == null || w.model.gone, close) { if (member != null) MembershipExpiryDialog(w.model, member, onDone = close, onDismiss = close) }
        }
        is PackageWindow.ClientNumber -> {
            val member = state.member
            ClosesWhenGone(member == null || w.model.gone, close) { if (member != null) ClientNumberDialog(w.model, member, onDone = close, onDismiss = close) }
        }
        is PackageWindow.Names -> {
            val member = state.member
            ClosesWhenGone(member == null || w.model.gone, close) { if (member != null) EditNamesDialog(w.model, onDone = close, onDismiss = close) }
        }
        // The write runs in the page's scope, so the read after it outlives the window (live check 2026-11-08).
        is PackageWindow.Revoke -> SessionsRevokeDialog(w.model, work = work, onDone = close, onDismiss = close)
        is PackageWindow.Recover -> RecoveryDialog(w.model, work = work, onDone = close, onDismiss = close)
        null -> {}
    }
}

/** Shows [content] unless [gone], and calls [close] once it is: a window whose subject the page no longer has closes itself. */
@Composable
private fun ClosesWhenGone(gone: Boolean, close: () -> Unit, content: @Composable () -> Unit) {
    LaunchedEffect(gone) { if (gone) close() }
    if (!gone) content()
}
