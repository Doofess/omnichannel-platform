package dev.omni.pilot.api

import dev.omni.pilot.api.model.AdmissionCheckBody
import dev.omni.pilot.api.model.AdmissionResult
import dev.omni.pilot.api.model.AuthConfiguration
import dev.omni.pilot.api.model.DeskRequestBody
import dev.omni.pilot.api.model.DeskRequestOpened
import dev.omni.pilot.api.model.DeskRequestWithdrawn
import dev.omni.pilot.api.model.Device
import dev.omni.pilot.api.model.DeviceRegistered
import dev.omni.pilot.api.model.DeviceRevoked
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.api.model.Notification
import dev.omni.pilot.api.model.NotificationRead
import dev.omni.pilot.api.model.Operation
import dev.omni.pilot.api.model.PhoneChallengeBody
import dev.omni.pilot.api.model.PhoneChallengeIssued
import dev.omni.pilot.api.model.PhoneVerified
import dev.omni.pilot.api.model.PhoneVerifyBody
import dev.omni.pilot.api.model.Preferences
import dev.omni.pilot.api.model.PreferencesBody
import dev.omni.pilot.api.model.RegisterDeviceBody
import dev.omni.pilot.api.model.RevokeDeviceBody
import dev.omni.pilot.api.model.SignoutBody
import dev.omni.pilot.api.model.SignupProfileBody
import java.net.URLEncoder
import kotlinx.serialization.json.JsonObject

/** The inbox filters; absent values are not sent. */
data class InboxQuery(
    val unreadOnly: Boolean? = null,
    val since: String? = null,
    val cursor: String? = null,
    val limit: Int? = null,
) {
    internal fun toMap(): Map<String, String> = buildMap {
        unreadOnly?.let { put("unread_only", it.toString()) }
        since?.let { put("since", it) }
        cursor?.let { put("cursor", it) }
        limit?.let { put("limit", it.toString()) }
    }
}

private fun enc(segment: String): String = URLEncoder.encode(segment, "UTF-8").replace("+", "%20")

private fun inbox(branchId: String, rest: String = "") = "/branches/${enc(branchId)}/me/notifications$rest"

// One function per manifest route of the foundation, named and shaped like the TypeScript client's.

suspend fun ApiClient.authConfiguration(): AuthConfiguration = one("GET", "/auth/configuration", AuthConfiguration.serializer())

suspend fun ApiClient.me(): Me = one("GET", "/me", Me.serializer())

suspend fun ApiClient.putSignupProfile(body: SignupProfileBody, m: Mutation): Preferences =
    one("PUT", "/me/signup-profile", Preferences.serializer(), body, SignupProfileBody.serializer(), mutation = m)

suspend fun ApiClient.patchPreferences(body: PreferencesBody, m: Mutation): Preferences =
    one("PATCH", "/me/preferences", Preferences.serializer(), body, PreferencesBody.serializer(), mutation = m)

suspend fun ApiClient.signOut(body: SignoutBody, m: Mutation) {
    unit("POST", "/auth/signout", body, SignoutBody.serializer(), mutation = m)
}

suspend fun ApiClient.startPhoneChallenge(body: PhoneChallengeBody, m: Mutation): PhoneChallengeIssued =
    one("POST", "/auth/phone-challenges", PhoneChallengeIssued.serializer(), body, PhoneChallengeBody.serializer(), mutation = m)

suspend fun ApiClient.verifyPhoneChallenge(id: String, body: PhoneVerifyBody, m: Mutation): PhoneVerified =
    one("POST", "/auth/phone-challenges/${enc(id)}/verify", PhoneVerified.serializer(), body, PhoneVerifyBody.serializer(), mutation = m)

suspend fun ApiClient.openDeskRequest(body: DeskRequestBody, m: Mutation): DeskRequestOpened =
    one("POST", "/auth/desk-verification", DeskRequestOpened.serializer(), body, DeskRequestBody.serializer(), mutation = m)

suspend fun ApiClient.withdrawDeskRequest(m: Mutation): DeskRequestWithdrawn =
    one("POST", "/auth/desk-verification/withdraw", DeskRequestWithdrawn.serializer(), JsonObject(emptyMap()), JsonObject.serializer(), mutation = m)

suspend fun ApiClient.checkAdmission(body: AdmissionCheckBody, m: Mutation): AdmissionResult =
    one("POST", "/me/admission-checks", AdmissionResult.serializer(), body, AdmissionCheckBody.serializer(), mutation = m)

suspend fun ApiClient.registerDevice(installationId: String, body: RegisterDeviceBody, m: Mutation): DeviceRegistered =
    one("PUT", "/me/devices/${enc(installationId)}/push-token", DeviceRegistered.serializer(), body, RegisterDeviceBody.serializer(), mutation = m)

suspend fun ApiClient.devices(): List<Device> = list("GET", "/me/devices", Device.serializer()).data

suspend fun ApiClient.revokeDevice(id: String, body: RevokeDeviceBody, m: Mutation): DeviceRevoked =
    one("POST", "/me/devices/${enc(id)}/revoke", DeviceRevoked.serializer(), body, RevokeDeviceBody.serializer(), mutation = m)

suspend fun ApiClient.notifications(branchId: String, role: ActingRole, query: InboxQuery = InboxQuery()): Paged<Notification> =
    list("GET", inbox(branchId), Notification.serializer(), role = role, query = query.toMap())

suspend fun ApiClient.notification(branchId: String, role: ActingRole, id: String): Notification =
    one("GET", inbox(branchId, "/${enc(id)}"), Notification.serializer(), role = role)

suspend fun ApiClient.markNotificationRead(branchId: String, role: ActingRole, id: String, m: Mutation): NotificationRead =
    one("POST", inbox(branchId, "/${enc(id)}/read"), NotificationRead.serializer(), role = role, mutation = m)

suspend fun ApiClient.operation(id: String): Operation = one("GET", "/operations/${enc(id)}", Operation.serializer())
