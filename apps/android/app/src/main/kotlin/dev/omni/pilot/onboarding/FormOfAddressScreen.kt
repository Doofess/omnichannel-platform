package dev.omni.pilot.onboarding

import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.model.FormOfAddress
import dev.omni.pilot.api.model.SignupProfileBody
import dev.omni.pilot.api.putSignupProfile
import dev.omni.pilot.auth.IdempotentCall
import dev.omni.pilot.gate.GateViewModel
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.Screen
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** [error] is an [errorRef]. */
data class FormOfAddressState(val busy: Boolean = false, val error: String? = null)

/** S-08. The person picks a Hebrew form of address; it is saved against the account version held by [gate]. */
class FormOfAddressViewModel(
    private val api: ApiClient,
    private val calls: IdempotentCall,
    private val gate: GateViewModel,
) {
    private val _state = MutableStateFlow(FormOfAddressState())
    val state: StateFlow<FormOfAddressState> = _state.asStateFlow()
    private val inFlight = AtomicBoolean(false)

    suspend fun save(choice: FormOfAddress) {
        if (!inFlight.compareAndSet(false, true)) return
        _state.update { FormOfAddressState(busy = true) }
        try {
            var version = gate.state.value.me?.account_version ?: return
            for (attempt in 0..1) {
                val expected = version
                try {
                    calls.run("profile:$choice:$expected") { key ->
                        api.putSignupProfile(SignupProfileBody(choice, expected), Mutation(key))
                    }
                    gate.refreshMe()
                    return
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    // Someone changed the account since it was read: read it again and retry once with the new version.
                    if (attempt == 0 && e is ApiProblem && e.code == "VERSION_CONFLICT") {
                        gate.refreshMe()
                        val fresh = gate.state.value.me?.account_version
                        if (fresh != null) {
                            version = fresh
                            continue
                        }
                    }
                    _state.update { it.copy(error = errorRef(e)) }
                    return
                }
            }
        } finally {
            _state.update { it.copy(busy = false) }
            inFlight.set(false)
        }
    }
}

@Composable
fun FormOfAddressScreen(vm: FormOfAddressViewModel, onSignOut: () -> Unit, modifier: Modifier = Modifier) {
    val state by vm.state.collectAsState()
    val ctx = LocalStrings.current
    val scope = rememberCoroutineScope()

    Screen(title = str(K.FORM_OF_ADDRESS_TITLE), modifier = modifier) {
        MutedText(str(K.FORM_OF_ADDRESS_SUBTITLE))
        state.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("error")) }
        val choices = listOf(
            Triple("form-masculine", K.FORM_OF_ADDRESS_MASCULINE, FormOfAddress.masculine),
            Triple("form-feminine", K.FORM_OF_ADDRESS_FEMININE, FormOfAddress.feminine),
            Triple("form-neutral", K.FORM_OF_ADDRESS_PREFER_NOT_TO_SAY, FormOfAddress.prefer_not_to_say),
        )
        for ((tag, key, choice) in choices) {
            OmniButton(
                text = str(key),
                onClick = { scope.launch { vm.save(choice) } },
                variant = ButtonVariant.Secondary,
                enabled = !state.busy,
                modifier = Modifier.testTag(tag),
            )
        }
        OmniButton(str(K.ACCOUNT_SIGN_OUT), onClick = onSignOut, variant = ButtonVariant.Quiet, modifier = Modifier.testTag("sign-out"))
    }
}
