package dev.omni.pilot.testing

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import dev.omni.pilot.auth.FakeSecretBox
import dev.omni.pilot.onboarding.DeskTicketStore
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob

/** A stand-in for the app-lifetime scope (`AppServices.scope`): it outlives every composition a test sets up. */
fun appScope(): CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)

/** A desk ticket store over in-memory-style prefs (a fresh file per call) and the fake secret box. Needs a Robolectric runner. */
fun testDeskTickets(): DeskTicketStore = DeskTicketStore(
    ApplicationProvider.getApplicationContext<Context>().getSharedPreferences("desk-${UUID.randomUUID()}", Context.MODE_PRIVATE),
    FakeSecretBox(),
)

/** The installation id test call sites give `AppServices`; the production default was removed. */
val testInstallationId: suspend () -> String = { "00000000-0000-4000-8000-000000000000" }
