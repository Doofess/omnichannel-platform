package dev.omni.pilot.onboarding

import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import dev.omni.pilot.auth.AuthRepository
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.Screen
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** [error] is an [errorRef]; [done] stays set after the password is saved, until the person leaves the screen. */
data class NewPasswordState(val busy: Boolean = false, val error: String? = null, val done: Boolean = false)

/**
 * The reset-password link flow. The host shows [NewPasswordScreen] while [visible] is true: from a recovery link until
 * the person leaves, which includes the "saved" notice that outlives `recoveryPending`.
 */
class NewPasswordViewModel(private val auth: AuthRepository) {
    private val _state = MutableStateFlow(NewPasswordState())
    val state: StateFlow<NewPasswordState> = _state.asStateFlow()

    /** The error code of the link that could not be used, or null. */
    val linkError: StateFlow<String?> = auth.lastLinkError

    val visible: Flow<Boolean> = combine(auth.recoveryPending, _state) { pending, s -> pending || s.done || s.busy }

    private val inFlight = AtomicBoolean(false)

    suspend fun save(password: String) {
        if (password.isEmpty() || !inFlight.compareAndSet(false, true)) return
        _state.update { it.copy(busy = true, error = null) }
        try {
            auth.setNewPassword(password)
                .onSuccess { _state.update { it.copy(done = true) } }
                .onFailure { e -> if (e is CancellationException) throw e else _state.update { it.copy(error = signInErrorRef(e)) } }
        } finally {
            _state.update { it.copy(busy = false) }
            inFlight.set(false)
        }
    }

    /** Leaves the screen: after "saved", after an invalid link, or on back. */
    fun leave() {
        _state.update { NewPasswordState() }
        auth.dismissRecovery()
    }
}

/** Choose a new password after a reset link, or say that the link is no longer valid. */
@Composable
fun NewPasswordScreen(vm: NewPasswordViewModel, modifier: Modifier = Modifier) {
    val state by vm.state.collectAsState()
    val linkError by vm.linkError.collectAsState()
    val ctx = LocalStrings.current
    val scope = rememberCoroutineScope()
    var password by rememberSaveable { mutableStateOf("") }

    Screen(title = str(K.RESET_PASSWORD_TITLE), modifier = modifier) {
        when {
            state.done -> {
                Banner(str(K.RESET_PASSWORD_DONE), tone = BannerTone.Success, modifier = Modifier.testTag("done"))
                OmniButton(str(K.COMMON_CONTINUE), onClick = vm::leave, modifier = Modifier.testTag("leave"))
            }
            linkError != null -> {
                Banner(str(K.RESET_PASSWORD_LINK_INVALID), tone = BannerTone.Danger, modifier = Modifier.testTag("link-invalid"))
                OmniButton(str(K.COMMON_BACK), onClick = vm::leave, modifier = Modifier.testTag("leave"))
            }
            else -> {
                OmniTextField(password, { password = it }, str(K.RESET_PASSWORD_FIELD), Modifier.testTag("new-password"), secure = true, ltr = true)
                state.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("error")) }
                OmniButton(
                    str(K.RESET_PASSWORD_SUBMIT),
                    onClick = { scope.launch { vm.save(password) } },
                    busy = state.busy,
                    enabled = password.isNotEmpty(),
                    modifier = Modifier.testTag("save"),
                )
                OmniButton(str(K.COMMON_BACK), onClick = vm::leave, variant = ButtonVariant.Quiet, modifier = Modifier.testTag("leave"))
            }
        }
    }
}
