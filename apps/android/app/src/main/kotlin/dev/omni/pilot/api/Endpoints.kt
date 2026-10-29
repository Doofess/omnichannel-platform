package dev.omni.pilot.api

import dev.omni.pilot.api.model.AdmissionCheckBody
import dev.omni.pilot.api.model.AdmissionResult
import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.api.model.AppointmentContact
import dev.omni.pilot.api.model.AppointmentType
import dev.omni.pilot.api.model.AuthConfiguration
import dev.omni.pilot.api.model.Availability
import dev.omni.pilot.api.model.BookBody
import dev.omni.pilot.api.model.BranchEnvelope
import dev.omni.pilot.api.model.BranchInfo
import dev.omni.pilot.api.model.CancelBody
import dev.omni.pilot.api.model.CardEnvelope
import dev.omni.pilot.api.model.DeskRequestBody
import dev.omni.pilot.api.model.DeskRequestOpened
import dev.omni.pilot.api.model.DeskRequestWithdrawn
import dev.omni.pilot.api.model.Device
import dev.omni.pilot.api.model.DeviceRegistered
import dev.omni.pilot.api.model.DeviceRevoked
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.MoveBody
import dev.omni.pilot.api.model.Notification
import dev.omni.pilot.api.model.NotificationRead
import dev.omni.pilot.api.model.Operation
import dev.omni.pilot.api.model.PhoneChallengeBody
import dev.omni.pilot.api.model.PhoneChallengeIssued
import dev.omni.pilot.api.model.PhoneVerified
import dev.omni.pilot.api.model.PhoneVerifyBody
import dev.omni.pilot.api.model.Preferences
import dev.omni.pilot.api.model.PreferencesBody
import dev.omni.pilot.api.model.PreparedReminder
import dev.omni.pilot.api.model.Provider
import dev.omni.pilot.api.model.RegisterDeviceBody
import dev.omni.pilot.api.model.RevokeDeviceBody
import dev.omni.pilot.api.model.SignoutBody
import dev.omni.pilot.api.model.SignupProfileBody
import dev.omni.pilot.api.model.StaffCard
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

/** The appointment list filters; absent values are not sent. */
data class AppointmentQuery(
    val view: String? = null,
    val providerStaffId: String? = null,
    val memberId: String? = null,
    val limit: Int? = null,
    val cursor: String? = null,
    val from: String? = null,
    val to: String? = null,
    val status: String? = null,
) {
    internal fun toMap(): Map<String, String> = buildMap {
        view?.let { put("view", it) }
        status?.let { put("status", it) }
        providerStaffId?.let { put("provider_staff_id", it) }
        memberId?.let { put("member_id", it) }
        from?.let { put("from", it) }
        to?.let { put("to", it) }
        limit?.let { put("limit", it.toString()) }
        cursor?.let { put("cursor", it) }
    }
}

/** What the availability call asks for; absent values are not sent. */
data class AvailabilityQuery(
    val providerStaffId: String,
    val appointmentTypeId: String,
    val from: String,
    val to: String,
    val memberId: String? = null,
    val durationMinutes: Int? = null,
    val excludeAppointmentId: String? = null,
) {
    internal fun toMap(): Map<String, String> = buildMap {
        put("provider_staff_id", providerStaffId)
        put("appointment_type_id", appointmentTypeId)
        put("from", from)
        put("to", to)
        memberId?.let { put("member_id", it) }
        durationMinutes?.let { put("duration_minutes", it.toString()) }
        excludeAppointmentId?.let { put("exclude_appointment_id", it) }
    }
}

private const val ALL_PAGES_LIMIT = "100"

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

// Appointments, types, providers, availability and members (plan 27), shaped like the TypeScript client's.

private fun branchPath(branchId: String, rest: String) = "/branches/${enc(branchId)}$rest"

private fun appointmentPath(branchId: String, id: String, rest: String = "") = branchPath(branchId, "/appointments/${enc(id)}$rest")

/** Follows `page.next_cursor` to the end; a cursor that comes back unchanged stops the walk. */
private suspend fun <T> allPages(fetch: suspend (cursor: String?) -> Paged<T>): List<T> {
    val out = mutableListOf<T>()
    var cursor: String? = null
    while (true) {
        val page = fetch(cursor)
        out += page.data
        val next = page.page?.next_cursor
        if (page.page?.has_more != true || next == null || next == cursor) return out
        cursor = next
    }
}

suspend fun ApiClient.appointments(branchId: String, role: ActingRole, q: AppointmentQuery = AppointmentQuery()): Paged<Appointment> =
    list("GET", branchPath(branchId, "/appointments"), Appointment.serializer(), role = role, query = q.toMap())

/** The confirmed appointments that start in [from, to), all pages: how a member reads a day, week or month. */
suspend fun ApiClient.appointmentsInRange(branchId: String, role: ActingRole, from: String, to: String): List<Appointment> =
    allPages { cursor ->
        appointments(branchId, role, AppointmentQuery(view = "all", status = "confirmed", from = from, to = to, limit = ALL_PAGES_LIMIT.toInt(), cursor = cursor))
    }

suspend fun ApiClient.calendar(branchId: String, role: ActingRole, from: String, to: String, providerStaffId: String?): List<Appointment> =
    allPages { cursor ->
        list(
            "GET",
            branchPath(branchId, "/calendar"),
            Appointment.serializer(),
            role = role,
            query = buildMap {
                put("from", from)
                put("to", to)
                providerStaffId?.let { put("provider_staff_id", it) }
                put("limit", ALL_PAGES_LIMIT)
                cursor?.let { put("cursor", it) }
            },
        )
    }

suspend fun ApiClient.appointment(branchId: String, role: ActingRole, id: String): Appointment =
    one("GET", appointmentPath(branchId, id), Appointment.serializer(), role = role)

suspend fun ApiClient.book(branchId: String, role: ActingRole, body: BookBody, m: Mutation): Appointment =
    one("POST", branchPath(branchId, "/appointments"), Appointment.serializer(), body, BookBody.serializer(), role = role, mutation = m)

suspend fun ApiClient.moveAppointment(branchId: String, role: ActingRole, id: String, body: MoveBody, m: Mutation): Appointment =
    one("POST", appointmentPath(branchId, id, "/move"), Appointment.serializer(), body, MoveBody.serializer(), role = role, mutation = m)

suspend fun ApiClient.cancelAppointment(branchId: String, role: ActingRole, id: String, body: CancelBody, m: Mutation): Appointment =
    one("POST", appointmentPath(branchId, id, "/cancel"), Appointment.serializer(), body, CancelBody.serializer(), role = role, mutation = m)

suspend fun ApiClient.appointmentContact(branchId: String, role: ActingRole, id: String): AppointmentContact =
    one("GET", appointmentPath(branchId, id, "/contact"), AppointmentContact.serializer(), role = role)

suspend fun ApiClient.preparedReminder(branchId: String, role: ActingRole, id: String, language: String, memberId: String?): PreparedReminder =
    one(
        "GET",
        appointmentPath(branchId, id, "/prepared-whatsapp-reminder"),
        PreparedReminder.serializer(),
        role = role,
        query = buildMap {
            put("language", language)
            memberId?.let { put("member_id", it) }
        },
    )

suspend fun ApiClient.appointmentTypes(branchId: String, role: ActingRole): List<AppointmentType> =
    allPages { cursor ->
        list(
            "GET",
            branchPath(branchId, "/appointment-types"),
            AppointmentType.serializer(),
            role = role,
            query = buildMap {
                put("limit", ALL_PAGES_LIMIT)
                cursor?.let { put("cursor", it) }
            },
        )
    }

suspend fun ApiClient.providers(
    branchId: String,
    role: ActingRole,
    kind: String? = null,
    typeId: String? = null,
    memberId: String? = null,
): List<Provider> =
    list(
        "GET",
        branchPath(branchId, "/providers"),
        Provider.serializer(),
        role = role,
        query = buildMap {
            kind?.let { put("kind", it) }
            typeId?.let { put("appointment_type_id", it) }
            memberId?.let { put("member_id", it) }
        },
    ).data

suspend fun ApiClient.availability(branchId: String, role: ActingRole, q: AvailabilityQuery): Availability =
    one("GET", branchPath(branchId, "/availability"), Availability.serializer(), role = role, query = q.toMap())

suspend fun ApiClient.members(branchId: String, role: ActingRole, search: String?, assignedTrainerId: String?, cursor: String?): Paged<Member> =
    list(
        "GET",
        branchPath(branchId, "/members"),
        Member.serializer(),
        role = role,
        query = buildMap {
            search?.let { put("search", it) }
            assignedTrainerId?.let { put("assigned_trainer_id", it) }
            cursor?.let { put("cursor", it) }
        },
    )

suspend fun ApiClient.member(branchId: String, role: ActingRole, id: String): Member =
    one("GET", branchPath(branchId, "/members/${enc(id)}"), Member.serializer(), role = role)

suspend fun ApiClient.myCard(branchId: String, role: ActingRole): StaffCard =
    one("GET", branchPath(branchId, "/me/card"), CardEnvelope.serializer(), role = role).card

/** The branch page is public: no bearer token and no acting role. */
suspend fun ApiClient.publicBranch(branchId: String): BranchInfo =
    one("GET", "/public/branches/${enc(branchId)}", BranchEnvelope.serializer(), bearer = false).branch
