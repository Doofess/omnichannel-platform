package dev.omni.pilot.testing

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob

/** A stand-in for the app-lifetime scope (`AppServices.scope`): it outlives every composition a test sets up. */
fun appScope(): CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)

/** The installation id test call sites give `AppServices`; the production default was removed. */
val testInstallationId: suspend () -> String = { "00000000-0000-4000-8000-000000000000" }
