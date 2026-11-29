package dev.omni.pilot.api

import dev.omni.pilot.api.model.ActivityCount
import dev.omni.pilot.api.model.ActivityItem
import dev.omni.pilot.api.model.AdmissionCheckBody
import dev.omni.pilot.api.model.AdmissionResult
import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.api.model.AppointmentContact
import dev.omni.pilot.api.model.AppointmentSearchHit
import dev.omni.pilot.api.model.AppointmentType
import dev.omni.pilot.api.model.AuthConfiguration
import dev.omni.pilot.api.model.Availability
import dev.omni.pilot.api.model.BookBody
import dev.omni.pilot.api.model.BranchEnvelope
import dev.omni.pilot.api.model.BranchInfo
import dev.omni.pilot.api.model.BranchGalleryBody
import dev.omni.pilot.api.model.BranchInfoBody
import dev.omni.pilot.api.model.BranchLocationBody
import dev.omni.pilot.api.model.CardBody
import dev.omni.pilot.api.model.MemberPhotoBody
import dev.omni.pilot.api.model.Localities
import dev.omni.pilot.api.model.MyContactBody
import dev.omni.pilot.api.model.MyDetailsBody
import dev.omni.pilot.api.model.MyDetailsResult
import dev.omni.pilot.api.model.CertificateAddedEnvelope
import dev.omni.pilot.api.model.CertificateBody
import dev.omni.pilot.api.model.CertificateDeleteBody
import dev.omni.pilot.api.model.CertificatePatchBody
import dev.omni.pilot.api.model.UploadBody
import dev.omni.pilot.api.model.UploadResult
import dev.omni.pilot.api.model.VisibilityBody
import dev.omni.pilot.api.model.CancelBody
import dev.omni.pilot.api.model.CardEnvelope
import dev.omni.pilot.api.model.ChangeSeriesBody
import dev.omni.pilot.api.model.ApproveCreditRequestBody
import dev.omni.pilot.api.model.CreditRequest
import dev.omni.pilot.api.model.CreditRequestList
import dev.omni.pilot.api.model.Couple
import dev.omni.pilot.api.model.CoupleResult
import dev.omni.pilot.api.model.CreatePackageBody
import dev.omni.pilot.api.model.PriceList
import dev.omni.pilot.api.model.CreatePackageResult
import dev.omni.pilot.api.model.CreatePriceBody
import dev.omni.pilot.api.model.CreateSeriesBody
import dev.omni.pilot.api.model.CreateStaffBody
import dev.omni.pilot.api.model.FutureAppointmentsCount
import dev.omni.pilot.api.model.SetStaffAccessBody
import dev.omni.pilot.api.model.StaffList
import dev.omni.pilot.api.model.StaffRolesBody
import dev.omni.pilot.api.model.StaffRow
import dev.omni.pilot.api.model.TeamMember
import dev.omni.pilot.api.model.DeskApproveBody
import dev.omni.pilot.api.model.DeskDecision
import dev.omni.pilot.api.model.DeskRequestList
import dev.omni.pilot.api.model.DeskRequestWithdrawn
import dev.omni.pilot.api.model.DeskSignInBody
import dev.omni.pilot.api.model.DeskSignInOpened
import dev.omni.pilot.api.model.DeskSignInStatus
import dev.omni.pilot.api.model.Device
import dev.omni.pilot.api.model.DeviceRegistered
import dev.omni.pilot.api.model.DeviceRevoked
import dev.omni.pilot.api.model.DurationBody
import dev.omni.pilot.api.model.ActivityBody
import dev.omni.pilot.api.model.ExtendExpiryBody
import dev.omni.pilot.api.model.MembershipExpiryBody
import dev.omni.pilot.api.model.RegisterMemberBody
import dev.omni.pilot.api.model.UpdateClientNumberBody
import dev.omni.pilot.api.model.UpdateMemberDetailsBody
import dev.omni.pilot.api.model.UpdateMemberNamesBody
import dev.omni.pilot.api.model.UpdateStaffDetailsBody
import dev.omni.pilot.api.model.UpdateStaffNamesBody
import dev.omni.pilot.api.model.FreeWorkoutBody
import dev.omni.pilot.api.model.FreeWorkoutRequestBody
import dev.omni.pilot.api.model.Key
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.api.model.LinkCoupleBody
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.MemberAssignedConsultant
import dev.omni.pilot.api.model.MemberAssignedTrainer
import dev.omni.pilot.api.model.RegisteredMember
import dev.omni.pilot.api.model.MemberPhotoEntry
import dev.omni.pilot.api.model.MonthlyReport
import dev.omni.pilot.api.model.MoveBody
import dev.omni.pilot.api.model.MyColours
import dev.omni.pilot.api.model.Notification
import dev.omni.pilot.api.model.NotificationRead
import dev.omni.pilot.api.model.Operation
import dev.omni.pilot.api.model.Package
import dev.omni.pilot.api.model.Preferences
import dev.omni.pilot.api.model.PreferencesBody
import dev.omni.pilot.api.model.PreparedReminder
import dev.omni.pilot.api.model.PriceEntry
import dev.omni.pilot.api.model.PickupBody
import dev.omni.pilot.api.model.Provider
import dev.omni.pilot.api.model.PurchaseHistory
import dev.omni.pilot.api.model.ReassignBody
import dev.omni.pilot.api.model.ReassignConsultantBody
import dev.omni.pilot.api.model.ReassignResult
import dev.omni.pilot.api.model.RegisterDeviceBody
import dev.omni.pilot.api.model.RecoveryBody
import dev.omni.pilot.api.model.RecoveryStarted
import dev.omni.pilot.api.model.RejectCreditRequestBody
import dev.omni.pilot.api.model.RevokeDeviceBody
import dev.omni.pilot.api.model.RetirePriceBody
import dev.omni.pilot.api.model.RevokeSessionsBody
import dev.omni.pilot.api.model.SeriesList
import dev.omni.pilot.api.model.SeriesWriteResult
import dev.omni.pilot.api.model.SessionsRevoked
import dev.omni.pilot.api.model.SignInCodeBody
import dev.omni.pilot.api.model.SignInCodeIssued
import dev.omni.pilot.api.model.SignInCompleted
import dev.omni.pilot.api.model.SignInVerifyBody
import dev.omni.pilot.api.model.SignoutBody
import dev.omni.pilot.api.model.StaffCard
import dev.omni.pilot.api.model.StandingSeries
import dev.omni.pilot.api.model.StopSeriesBody
import dev.omni.pilot.api.model.CancelTourBody
import dev.omni.pilot.api.model.CreateTourBody
import dev.omni.pilot.api.model.EditTourGuestBody
import dev.omni.pilot.api.model.MoveTourBody
import dev.omni.pilot.api.model.Tour
import dev.omni.pilot.api.model.TourGiver
import dev.omni.pilot.api.model.UnlinkCoupleBody
import dev.omni.pilot.api.model.UpdatePriceBody
import dev.omni.pilot.api.model.WithdrawCreditRequestBody
import java.net.URLEncoder
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject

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

/** The Activity feed's filter (`all`, `unread` or `requests`) and paging; absent values are not sent (S17). */
data class ActivityQuery(
    val filter: String? = null,
    val cursor: String? = null,
    val limit: Int? = null,
) {
    internal fun toMap(): Map<String, String> = buildMap {
        filter?.let { put("filter", it) }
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

/** The four name parts as keys of a hand-written body; a null part is an explicit JSON null (it clears). */
private fun JsonObjectBuilder.putNameParts(firstHe: String?, lastHe: String?, firstEn: String?, lastEn: String?) {
    put("first_name_he", firstHe?.let { JsonPrimitive(it) } ?: JsonNull)
    put("last_name_he", lastHe?.let { JsonPrimitive(it) } ?: JsonNull)
    put("first_name_en", firstEn?.let { JsonPrimitive(it) } ?: JsonNull)
    put("last_name_en", lastEn?.let { JsonPrimitive(it) } ?: JsonNull)
}

private fun inbox(branchId: String, rest: String = "") = "/branches/${enc(branchId)}/me/notifications$rest"

// One function per manifest route of the foundation, named and shaped like the TypeScript client's.

suspend fun ApiClient.authConfiguration(): AuthConfiguration = one("GET", "/auth/configuration", AuthConfiguration.serializer())

suspend fun ApiClient.me(): Me = one("GET", "/me", Me.serializer())

/** The government's list of localities (D507), fetched once per screen and filtered on the phone. */
suspend fun ApiClient.localities(): Localities = one("GET", "/localities", Localities.serializer())

/**
 * The details form (D464): every key is sent, so the four name parts (`first_name_he`, `last_name_he`, `first_name_en`,
 * `last_name_en`), `email` and `home_address` go out as explicit JSON nulls when empty, and the full names `name_he` and `name_en` are not sent (the server's body is strict and a missing key is INVALID_REQUEST). No branch, no acting role.
 */
suspend fun ApiClient.putMyDetails(body: MyDetailsBody, m: Mutation): MyDetailsResult =
    one(
        "PUT",
        "/me/details",
        MyDetailsResult.serializer(),
        withNulls(body, MyDetailsBody.serializer(), setOf("first_name_he", "last_name_he", "first_name_en", "last_name_en", "email", "home_address")),
        JsonObject.serializer(),
        mutation = m,
    )

/**
 * Changes the signed-in person's own email and, for staff, home address (D467); answers like [putMyDetails]. A field left null is not
 * sent; [clearEmail] sends `"email":null` (a member may clear it; staff never do) and [clearAddress] sends `"home_address":null`
 * (a staff member may clear the saved address, D505).
 */
suspend fun ApiClient.patchMyDetails(body: MyContactBody, m: Mutation, clearEmail: Boolean = false, clearAddress: Boolean = false): MyDetailsResult =
    one(
        "PATCH",
        "/me/details",
        MyDetailsResult.serializer(),
        withNulls(body, MyContactBody.serializer(), setOfNotNull("email".takeIf { clearEmail }, "home_address".takeIf { clearAddress })),
        JsonObject.serializer(),
        mutation = m,
    )

/**
 * Sets or removes (a null [MemberPhotoBody.photo_media_id], always sent) the signed-in member's own photo (acting role member);
 * [MemberPhotoBody.expected_version] is the member row's version.
 */
suspend fun ApiClient.putMyPhoto(branchId: String, body: MemberPhotoBody, m: Mutation): Member =
    one(
        "PUT",
        branchPath(branchId, "/members/me/photo"),
        Member.serializer(),
        withNulls(body, MemberPhotoBody.serializer(), setOf("photo_media_id")),
        JsonObject.serializer(),
        role = ActingRole.member,
        mutation = m,
    )

suspend fun ApiClient.patchPreferences(body: PreferencesBody, m: Mutation): Preferences =
    one("PATCH", "/me/preferences", Preferences.serializer(), body, PreferencesBody.serializer(), mutation = m)

suspend fun ApiClient.signOut(body: SignoutBody, m: Mutation) {
    unit("POST", "/auth/signout", body, SignoutBody.serializer(), mutation = m)
}

/** A public route: no bearer and no acting role. The caller's [Mutation] key is reused after a lost answer (the server replays on install id and key). */
suspend fun ApiClient.signInStartCode(body: SignInCodeBody, m: Mutation): SignInCodeIssued =
    one("POST", "/auth/sign-in/codes", SignInCodeIssued.serializer(), body, SignInCodeBody.serializer(), mutation = m, bearer = false)

/** A public route. The code is single-use, so the call carries a fresh idempotency key and is never replayed. */
suspend fun ApiClient.signInVerify(id: String, body: SignInVerifyBody): SignInCompleted =
    one("POST", "/auth/sign-in/codes/${enc(id)}/verify", SignInCompleted.serializer(), body, SignInVerifyBody.serializer(), bearer = false)

/** A public route: the desk sign-in request. The pickup token comes once, so the caller seals it before anything else. */
suspend fun ApiClient.deskSignInOpen(body: DeskSignInBody): DeskSignInOpened =
    one("POST", "/auth/desk-sign-in", DeskSignInOpened.serializer(), body, DeskSignInBody.serializer(), bearer = false)

/** A public route, polled by the pickup token (the server allows one call per 3 seconds). */
suspend fun ApiClient.deskSignInStatus(body: PickupBody): DeskSignInStatus =
    one("POST", "/auth/desk-sign-in/status", DeskSignInStatus.serializer(), body, PickupBody.serializer(), bearer = false)

/** A public route: gives up the request. */
suspend fun ApiClient.deskSignInWithdraw(body: PickupBody): DeskRequestWithdrawn =
    one("POST", "/auth/desk-sign-in/withdraw", DeskRequestWithdrawn.serializer(), body, PickupBody.serializer(), bearer = false)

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

suspend fun ApiClient.activity(branchId: String, role: ActingRole, query: ActivityQuery = ActivityQuery()): Paged<ActivityItem> =
    list("GET", "/branches/${enc(branchId)}/me/activity", ActivityItem.serializer(), role = role, query = query.toMap())

suspend fun ApiClient.activityCount(branchId: String, role: ActingRole): ActivityCount =
    one("GET", "/branches/${enc(branchId)}/me/activity/count", ActivityCount.serializer(), role = role)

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

/** One page of the appointment search (S31, D538): the hits are in the server's order, upcoming first and then past. */
const val SEARCH_PAGE_SIZE = 30

suspend fun ApiClient.searchAppointments(
    branchId: String,
    role: ActingRole,
    search: String,
    cursor: String? = null,
    limit: Int = SEARCH_PAGE_SIZE,
): Paged<AppointmentSearchHit> =
    list(
        "GET",
        branchPath(branchId, "/appointment-search"),
        AppointmentSearchHit.serializer(),
        role = role,
        query = buildMap {
            put("search", search)
            put("limit", limit.toString())
            cursor?.let { put("cursor", it) }
        },
    )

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

suspend fun ApiClient.changeDuration(branchId: String, role: ActingRole, id: String, body: DurationBody, mutation: Mutation): Appointment =
    one("PATCH", appointmentPath(branchId, id, "/duration"), Appointment.serializer(), body, DurationBody.serializer(), role = role, mutation = mutation)

suspend fun ApiClient.myColours(): MyColours = one("GET", "/me/colours", MyColours.serializer())

/** A hand-built body keeps the explicit `null` that clears the override; the generated class would drop it. No branch, no acting role. */
private fun colourBody(key: Key?): JsonObject = buildJsonObject { put("colour_key", key?.value?.let(::JsonPrimitive) ?: JsonNull) }

suspend fun ApiClient.setTypeColour(typeId: String, key: Key?) =
    unit("PUT", "/me/colours/types/${enc(typeId)}", colourBody(key), JsonObject.serializer())

suspend fun ApiClient.setAppointmentColour(appointmentId: String, key: Key?) =
    unit("PUT", "/appointments/${enc(appointmentId)}/my-colour", colourBody(key), JsonObject.serializer())

/**
 * The trainer's private colour for one trainee (D469): the acting role and no version; the last write wins, and the
 * server ignores the key every non-GET call carries. `null` clears.
 */
suspend fun ApiClient.setMemberColour(branchId: String, role: ActingRole, memberId: String, key: Key?) =
    unit("PUT", memberPath(branchId, memberId, "/my-colour"), colourBody(key), JsonObject.serializer(), role = role)

/** The trainer's private colour for a linked couple, by the live link id; a stale id answers 404. */
suspend fun ApiClient.setCoupleColour(branchId: String, role: ActingRole, coupleId: String, key: Key?) =
    unit("PUT", branchPath(branchId, "/couples/${enc(coupleId)}/my-colour"), colourBody(key), JsonObject.serializer(), role = role)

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

suspend fun ApiClient.members(
    branchId: String,
    role: ActingRole,
    search: String?,
    assignedTrainerId: String?,
    cursor: String?,
    phoneE164: String? = null,
    active: Boolean? = null,
    withWorkouts: Boolean = false,
): Paged<Member> =
    list(
        "GET",
        branchPath(branchId, "/members"),
        Member.serializer(),
        role = role,
        query = buildMap {
            search?.let { put("search", it) }
            assignedTrainerId?.let { put("assigned_trainer_id", it) }
            cursor?.let { put("cursor", it) }
            phoneE164?.let { put("phone_e164", it) }
            active?.let { put("active", it.toString()) }
            if (withWorkouts) put("with_workouts", "true")
        },
    )

/** The signed photo links of up to 50 members (`ids`, comma separated); a member without a photo has no entry (D471). */
suspend fun ApiClient.memberPhotos(branchId: String, role: ActingRole, ids: List<String>): List<MemberPhotoEntry> =
    list("GET", branchPath(branchId, "/members/photos"), MemberPhotoEntry.serializer(), role = role, query = mapOf("ids" to ids.joinToString(","))).data

suspend fun ApiClient.member(branchId: String, role: ActingRole, id: String): Member =
    one("GET", branchPath(branchId, "/members/${enc(id)}"), Member.serializer(), role = role)

suspend fun ApiClient.myCard(branchId: String, role: ActingRole): StaffCard =
    one("GET", branchPath(branchId, "/me/card"), CardEnvelope.serializer(), role = role).card

/** The branch's visible trainers and consultants, in the server's order. */
suspend fun ApiClient.team(branchId: String, role: ActingRole): List<TeamMember> =
    list("GET", branchPath(branchId, "/team"), TeamMember.serializer(), role = role).data

/** Reserves a signed Storage upload for a picture or a certificate file; the bytes go to `upload_url` with a plain PUT. */
suspend fun ApiClient.reserveUpload(branchId: String, role: ActingRole, body: UploadBody, m: Mutation): UploadResult =
    one("POST", branchPath(branchId, "/media-uploads"), UploadResult.serializer(), body, UploadBody.serializer(), role = role, mutation = m)

private fun cardPath(branchId: String, staffId: String, rest: String = "") = branchPath(branchId, "/staff/${enc(staffId)}/card$rest")

/** Saves a card. [nulls] (photo_media_id, background_media_id, bio) are sent as explicit JSON nulls to remove that field. */
suspend fun ApiClient.saveCard(
    branchId: String,
    staffId: String,
    role: ActingRole,
    body: CardBody,
    nulls: Set<String>,
    m: Mutation,
): StaffCard =
    one(
        "PATCH",
        cardPath(branchId, staffId),
        CardEnvelope.serializer(),
        withNulls(body, CardBody.serializer(), nulls),
        JsonObject.serializer(),
        role = role,
        mutation = m,
    ).card

/** Adds a certificate; answers the whole card (the 201 also names the new certificate, which the card lists). */
suspend fun ApiClient.addCertificate(branchId: String, staffId: String, role: ActingRole, body: CertificateBody, m: Mutation): StaffCard =
    one("POST", cardPath(branchId, staffId, "/certificates"), CertificateAddedEnvelope.serializer(), body, CertificateBody.serializer(), role = role, mutation = m).card

suspend fun ApiClient.patchCertificate(
    branchId: String,
    staffId: String,
    certificateId: String,
    role: ActingRole,
    body: CertificatePatchBody,
    m: Mutation,
): StaffCard =
    one(
        "PATCH",
        cardPath(branchId, staffId, "/certificates/${enc(certificateId)}"),
        CardEnvelope.serializer(),
        body,
        CertificatePatchBody.serializer(),
        role = role,
        mutation = m,
    ).card

suspend fun ApiClient.removeCertificate(
    branchId: String,
    staffId: String,
    certificateId: String,
    role: ActingRole,
    body: CertificateDeleteBody,
    m: Mutation,
): StaffCard =
    one(
        "POST",
        cardPath(branchId, staffId, "/certificates/${enc(certificateId)}/remove"),
        CardEnvelope.serializer(),
        body,
        CertificateDeleteBody.serializer(),
        role = role,
        mutation = m,
    ).card

suspend fun ApiClient.cardVisibility(branchId: String, staffId: String, role: ActingRole, body: VisibilityBody, m: Mutation): StaffCard =
    one("POST", cardPath(branchId, staffId, "/visibility"), CardEnvelope.serializer(), body, VisibilityBody.serializer(), role = role, mutation = m).card

/**
 * Saves the branch page. The three phone keys are always sent, `null` included (the server requires them);
 * [clearBackground] sends `background_media_id: null`, otherwise the stored background stays.
 */
suspend fun ApiClient.saveBranchInfo(
    branchId: String,
    role: ActingRole,
    body: BranchInfoBody,
    clearBackground: Boolean,
    m: Mutation,
): BranchInfo {
    val nulls = buildSet {
        add("customer_service_phone_e164")
        add("whatsapp_phone_e164")
        if (clearBackground) add("background_media_id")
    }
    return one(
        "PUT",
        branchPath(branchId, "/branch-info"),
        BranchEnvelope.serializer(),
        withNulls(body, BranchInfoBody.serializer(), nulls),
        JsonObject.serializer(),
        role = role,
        mutation = m,
    ).branch
}

/** Saves or clears (`location = null`, always sent) the branch pin; the server verifies coordinates. */
suspend fun ApiClient.saveBranchLocation(branchId: String, role: ActingRole, body: BranchLocationBody, m: Mutation): BranchInfo =
    one(
        "PUT",
        branchPath(branchId, "/branch-info/location"),
        BranchEnvelope.serializer(),
        withNulls(body, BranchLocationBody.serializer(), setOf("location")),
        JsonObject.serializer(),
        role = role,
        mutation = m,
    ).branch

suspend fun ApiClient.saveBranchGallery(branchId: String, role: ActingRole, body: BranchGalleryBody, m: Mutation): BranchInfo =
    one("PUT", branchPath(branchId, "/branch-info/gallery"), BranchEnvelope.serializer(), body, BranchGalleryBody.serializer(), role = role, mutation = m).branch

/** Another staff member's card. A hidden or unknown card is an [ApiProblem] with code NOT_FOUND. */
suspend fun ApiClient.card(branchId: String, staffId: String, role: ActingRole): StaffCard =
    one("GET", branchPath(branchId, "/staff/${enc(staffId)}/card"), CardEnvelope.serializer(), role = role).card

/** The branch page is public: no bearer token and no acting role. */
suspend fun ApiClient.publicBranch(branchId: String): BranchInfo =
    one("GET", "/public/branches/${enc(branchId)}", BranchEnvelope.serializer(), bearer = false).branch

// Packages, assignments, couples and standing weekly times (plan 28), shaped like the TypeScript client's.

private fun memberPath(branchId: String, memberId: String, rest: String = "") = branchPath(branchId, "/members/${enc(memberId)}$rest")

private fun seriesPath(branchId: String, profileId: String, rest: String = "") =
    branchPath(branchId, "/providers/${enc(profileId)}/standing-series$rest")

/** Every package of the member, newest first, all pages. */
suspend fun ApiClient.packages(branchId: String, role: ActingRole, memberId: String): List<Package> =
    allPages { cursor ->
        list(
            "GET",
            memberPath(branchId, memberId, "/packages"),
            Package.serializer(),
            role = role,
            query = buildMap {
                put("limit", ALL_PAGES_LIMIT)
                cursor?.let { put("cursor", it) }
            },
        )
    }

/** The branch's live price entries (D294), for selling personal and couples packages. */
suspend fun ApiClient.priceList(branchId: String, role: ActingRole): PriceList =
    one("GET", branchPath(branchId, "/price-list"), PriceList.serializer(), role = role)

suspend fun ApiClient.createPackage(branchId: String, role: ActingRole, memberId: String, body: CreatePackageBody, m: Mutation): CreatePackageResult =
    one("POST", memberPath(branchId, memberId, "/packages"), CreatePackageResult.serializer(), body, CreatePackageBody.serializer(), role = role, mutation = m)

/**
 * `expires_on = null` removes the expiry (D222). The default JSON drops null fields, so the body is written by hand and
 * the key always reaches the server.
 */
suspend fun ApiClient.extendPackageExpiry(
    branchId: String,
    role: ActingRole,
    memberId: String,
    packageId: String,
    body: ExtendExpiryBody,
    m: Mutation,
): Package =
    one(
        "POST",
        memberPath(branchId, memberId, "/packages/${enc(packageId)}/extend-expiry"),
        Package.serializer(),
        buildJsonObject {
            put("expires_on", body.expires_on?.let { JsonPrimitive(it) } ?: JsonNull)
            put("expected_version", JsonPrimitive(body.expected_version))
            put("reason", JsonPrimitive(body.reason))
        },
        JsonObject.serializer(),
        role = role,
        mutation = m,
    )

/**
 * Registers a member's phone with the client number (D094, D286); answers the new Member (201), or the hidden card that came back
 * for a number that returned from the staff pool (200, `restored` true, D500).
 */
suspend fun ApiClient.registerMember(branchId: String, role: ActingRole, body: RegisterMemberBody, m: Mutation): RegisteredMember =
    one("POST", branchPath(branchId, "/members"), RegisteredMember.serializer(), body, RegisterMemberBody.serializer(), role = role, mutation = m)

/** The [Member] inside a register answer (the two share every field; the answer adds `restored`). */
fun RegisteredMember.toMember(): Member = Member(
    id = id, branch_id = branch_id, display_name = display_name, form_of_address = form_of_address, phone_e164 = phone_e164,
    client_number = client_number, active = active, membership_expires_on = membership_expires_on, membership_current = membership_current,
    bookable = bookable, admission_state = admission_state,
    assigned_trainer = assigned_trainer?.let { MemberAssignedTrainer(it.staff_id, it.display_name) },
    credit = credit, couples_credit = couples_credit, counselling_credit = counselling_credit,
    assigned_consultant = assigned_consultant?.let { MemberAssignedConsultant(it.staff_id, it.display_name) },
    couple_id = couple_id, partner = partner, version = version, name_he = name_he, name_en = name_en,
    first_name_he = first_name_he, last_name_he = last_name_he, first_name_en = first_name_en, last_name_en = last_name_en,
    trainee_colour = trainee_colour, couple_colour = couple_colour, gender = gender, age = age, birth_date = birth_date,
    email = email, photo = photo,
)

suspend fun ApiClient.updateClientNumber(branchId: String, role: ActingRole, memberId: String, body: UpdateClientNumberBody, m: Mutation): Member =
    one("PATCH", memberPath(branchId, memberId, "/client-number"), Member.serializer(), body, UpdateClientNumberBody.serializer(), role = role, mutation = m)

/**
 * Changes a member's names (`members.edit_names`): the four parts, first and last name in Hebrew and in English; null clears one, and a
 * language keeps both or neither. The default JSON drops null fields, so the body is written by hand and all four keys always reach the
 * server; the full names `name_he` and `name_en` of the body are never sent (the server would then split them).
 */
suspend fun ApiClient.updateMemberNames(branchId: String, role: ActingRole, memberId: String, body: UpdateMemberNamesBody, m: Mutation): Member =
    one(
        "PATCH",
        memberPath(branchId, memberId, "/names"),
        Member.serializer(),
        buildJsonObject {
            putNameParts(body.first_name_he, body.last_name_he, body.first_name_en, body.last_name_en)
            put("expected_member_version", JsonPrimitive(body.expected_member_version))
        },
        JsonObject.serializer(),
        role = role,
        mutation = m,
    )

/**
 * Changes a member's gender and birth date (`members.edit_names`, D467); null clears one. The body is the generated one, and both
 * keys are always written (an explicit null clears, which the default JSON would drop). There is no email here: only the client
 * changes their own.
 */
suspend fun ApiClient.updateMemberDetails(branchId: String, role: ActingRole, memberId: String, body: UpdateMemberDetailsBody, m: Mutation): Member =
    one(
        "PATCH",
        memberPath(branchId, memberId, "/details"),
        Member.serializer(),
        withNulls(body, UpdateMemberDetailsBody.serializer(), setOf("gender", "birth_date")),
        JsonObject.serializer(),
        role = role,
        mutation = m,
    )

suspend fun ApiClient.setMemberActivity(branchId: String, role: ActingRole, memberId: String, body: ActivityBody, m: Mutation): Member =
    one("POST", memberPath(branchId, memberId, "/activity"), Member.serializer(), body, ActivityBody.serializer(), role = role, mutation = m)

/** `expires_on = null` removes the membership expiry; the default JSON drops nulls, so the key is written explicitly. */
suspend fun ApiClient.setMembershipExpiry(branchId: String, role: ActingRole, memberId: String, body: MembershipExpiryBody, m: Mutation): Member =
    one(
        "POST",
        memberPath(branchId, memberId, "/membership-expiry"),
        Member.serializer(),
        withNulls(body, MembershipExpiryBody.serializer(), if (body.expires_on == null) setOf("expires_on") else emptySet()),
        JsonObject.serializer(),
        role = role,
        mutation = m,
    )

suspend fun ApiClient.reassignTrainer(branchId: String, role: ActingRole, memberId: String, body: ReassignBody, m: Mutation): ReassignResult =
    one("POST", memberPath(branchId, memberId, "/trainer-assignments"), ReassignResult.serializer(), body, ReassignBody.serializer(), role = role, mutation = m)

suspend fun ApiClient.reassignConsultant(branchId: String, role: ActingRole, memberId: String, body: ReassignConsultantBody, m: Mutation): Member =
    one("POST", memberPath(branchId, memberId, "/consultant-assignments"), Member.serializer(), body, ReassignConsultantBody.serializer(), role = role, mutation = m)

suspend fun ApiClient.couple(branchId: String, role: ActingRole, coupleId: String): Couple =
    one("GET", branchPath(branchId, "/couples/${enc(coupleId)}"), Couple.serializer(), role = role)

/** Links two members as a couple at once (D315); the body names both ids and both versions, in the same order. */
suspend fun ApiClient.linkCouple(branchId: String, role: ActingRole, body: LinkCoupleBody, m: Mutation): CoupleResult =
    one("POST", branchPath(branchId, "/couples"), CoupleResult.serializer(), body, LinkCoupleBody.serializer(), role = role, mutation = m)

suspend fun ApiClient.unlinkCouple(branchId: String, role: ActingRole, coupleId: String, body: UnlinkCoupleBody, m: Mutation): CoupleResult =
    one("POST", branchPath(branchId, "/couples/${enc(coupleId)}/unlink"), CoupleResult.serializer(), body, UnlinkCoupleBody.serializer(), role = role, mutation = m)

suspend fun ApiClient.standingSeries(branchId: String, role: ActingRole, profileId: String): List<StandingSeries> =
    one("GET", seriesPath(branchId, profileId), SeriesList.serializer(), role = role).series

suspend fun ApiClient.createSeries(branchId: String, role: ActingRole, profileId: String, body: CreateSeriesBody, m: Mutation): SeriesWriteResult =
    one("POST", seriesPath(branchId, profileId), SeriesWriteResult.serializer(), body, CreateSeriesBody.serializer(), role = role, mutation = m)

suspend fun ApiClient.changeSeries(branchId: String, role: ActingRole, profileId: String, seriesId: String, body: ChangeSeriesBody, m: Mutation): SeriesWriteResult =
    one("PUT", seriesPath(branchId, profileId, "/${enc(seriesId)}"), SeriesWriteResult.serializer(), body, ChangeSeriesBody.serializer(), role = role, mutation = m)

suspend fun ApiClient.stopSeries(branchId: String, role: ActingRole, profileId: String, seriesId: String, body: StopSeriesBody, m: Mutation): SeriesWriteResult =
    one("POST", seriesPath(branchId, profileId, "/${enc(seriesId)}/stop"), SeriesWriteResult.serializer(), body, StopSeriesBody.serializer(), role = role, mutation = m)

// Credit requests and free workouts (plan 34, D327), shaped like the TypeScript client's.

private fun requestPath(branchId: String, rest: String = "") = branchPath(branchId, "/credit-requests$rest")

/** The credit requests the acting role may see in [state] (open, approved, rejected or withdrawn): rows it can decide plus its own. */
suspend fun ApiClient.creditRequests(branchId: String, role: ActingRole, state: String = "open"): List<CreditRequest> =
    one("GET", requestPath(branchId), CreditRequestList.serializer(), role = role, query = mapOf("state" to state)).requests

suspend fun ApiClient.creditRequest(branchId: String, role: ActingRole, id: String): CreditRequest =
    one("GET", requestPath(branchId, "/${enc(id)}"), CreditRequest.serializer(), role = role)

suspend fun ApiClient.approveCreditRequest(branchId: String, role: ActingRole, id: String, body: ApproveCreditRequestBody, m: Mutation): CreditRequest =
    one("POST", requestPath(branchId, "/${enc(id)}/approve"), CreditRequest.serializer(), body, ApproveCreditRequestBody.serializer(), role = role, mutation = m)

suspend fun ApiClient.rejectCreditRequest(branchId: String, role: ActingRole, id: String, body: RejectCreditRequestBody, m: Mutation): CreditRequest =
    one("POST", requestPath(branchId, "/${enc(id)}/reject"), CreditRequest.serializer(), body, RejectCreditRequestBody.serializer(), role = role, mutation = m)

suspend fun ApiClient.withdrawCreditRequest(branchId: String, role: ActingRole, id: String, body: WithdrawCreditRequestBody, m: Mutation): CreditRequest =
    one("POST", requestPath(branchId, "/${enc(id)}/withdraw"), CreditRequest.serializer(), body, WithdrawCreditRequestBody.serializer(), role = role, mutation = m)

suspend fun ApiClient.requestFreeWorkout(branchId: String, role: ActingRole, memberId: String, body: FreeWorkoutRequestBody, m: Mutation): CreditRequest =
    one("POST", memberPath(branchId, memberId, "/free-workout-requests"), CreditRequest.serializer(), body, FreeWorkoutRequestBody.serializer(), role = role, mutation = m)

suspend fun ApiClient.giveFreeWorkout(branchId: String, role: ActingRole, memberId: String, body: FreeWorkoutBody, m: Mutation): CreatePackageResult =
    one("POST", memberPath(branchId, memberId, "/free-workouts"), CreatePackageResult.serializer(), body, FreeWorkoutBody.serializer(), role = role, mutation = m)

// Staff desk approvals (P1 desk-verifications routes): the requests waiting for a receptionist or manager.

private fun deskPath(branchId: String, rest: String = "") = branchPath(branchId, "/desk-verifications$rest")

/** The open desk requests of the branch, oldest first; needs `members.desk_verify` for the acting [role]. */
suspend fun ApiClient.deskRequests(branchId: String, role: ActingRole): DeskRequestList =
    one("GET", deskPath(branchId), DeskRequestList.serializer(), role = role)

/** Approves request [id]. Both ids go as listed (explicit nulls: the server needs the keys); a sign-in request also carries the typed reference. */
suspend fun ApiClient.approveDeskRequest(branchId: String, role: ActingRole, id: String, body: DeskApproveBody, m: Mutation): DeskDecision =
    one(
        "POST",
        deskPath(branchId, "/${enc(id)}/approve"),
        DeskDecision.serializer(),
        withNulls(body, DeskApproveBody.serializer(), setOf("member_id", "staff_id")),
        JsonObject.serializer(),
        role = role,
        mutation = m,
    )

/** Declines request [id]; the body is an empty object. */
suspend fun ApiClient.declineDeskRequest(branchId: String, role: ActingRole, id: String, m: Mutation): DeskDecision =
    one("POST", deskPath(branchId, "/${enc(id)}/decline"), DeskDecision.serializer(), buildJsonObject {}, JsonObject.serializer(), role = role, mutation = m)

// Price list edits, purchase history and monthly totals (plan 35, D328-D331).

private fun pricePath(branchId: String, id: String, rest: String = "") = branchPath(branchId, "/price-list/${enc(id)}$rest")

suspend fun ApiClient.createPrice(branchId: String, role: ActingRole, body: CreatePriceBody, m: Mutation): PriceEntry =
    one("POST", branchPath(branchId, "/price-list"), PriceEntry.serializer(), body, CreatePriceBody.serializer(), role = role, mutation = m)

suspend fun ApiClient.updatePrice(branchId: String, role: ActingRole, id: String, body: UpdatePriceBody, m: Mutation): PriceEntry =
    one("PATCH", pricePath(branchId, id), PriceEntry.serializer(), body, UpdatePriceBody.serializer(), role = role, mutation = m)

suspend fun ApiClient.retirePrice(branchId: String, role: ActingRole, id: String, body: RetirePriceBody, m: Mutation): PriceEntry =
    one("POST", pricePath(branchId, id, "/retire"), PriceEntry.serializer(), body, RetirePriceBody.serializer(), role = role, mutation = m)

/** One member's sales and free workouts, newest first, with totals. A trainer's reply leaves the amounts out. */
suspend fun ApiClient.purchases(branchId: String, role: ActingRole, memberId: String): PurchaseHistory =
    one("GET", memberPath(branchId, memberId, "/purchases"), PurchaseHistory.serializer(), role = role)

/**
 * Branch sales per calendar month, oldest first. Each of [from] and [to] is a day `YYYY-MM-DD` or a month `YYYY-MM` (a month
 * as [from] means its first day, as [to] its last day); both ends are included, and the range touches at most 24 months. The
 * first and last month count only the days inside the range (D518).
 */
suspend fun ApiClient.monthlyTotals(branchId: String, role: ActingRole, from: String, to: String): MonthlyReport =
    one("GET", branchPath(branchId, "/reports/monthly"), MonthlyReport.serializer(), role = role, query = mapOf("from" to from, "to" to to))

// Staff administration (plan 36, D297, D332-D335).

private fun staffPath(branchId: String, staffId: String, rest: String) = branchPath(branchId, "/staff/${enc(staffId)}$rest")

/** The staff with a live grant in the branch, by staff number. */
suspend fun ApiClient.staffList(branchId: String, role: ActingRole): StaffList =
    one("GET", branchPath(branchId, "/staff"), StaffList.serializer(), role = role)

suspend fun ApiClient.createStaff(branchId: String, role: ActingRole, body: CreateStaffBody, m: Mutation): StaffRow =
    one("POST", branchPath(branchId, "/staff"), StaffRow.serializer(), body, CreateStaffBody.serializer(), role = role, mutation = m)

suspend fun ApiClient.changeStaffRoles(branchId: String, staffId: String, role: ActingRole, body: StaffRolesBody, m: Mutation): StaffRow =
    one("POST", staffPath(branchId, staffId, "/roles"), StaffRow.serializer(), body, StaffRolesBody.serializer(), role = role, mutation = m)

/** Changes a staff member's four name parts (`staff.admin`); written by hand like [updateMemberNames] so a null part is sent. */
suspend fun ApiClient.updateStaffNames(branchId: String, role: ActingRole, staffId: String, body: UpdateStaffNamesBody, m: Mutation): StaffRow =
    one(
        "PATCH",
        staffPath(branchId, staffId, "/names"),
        StaffRow.serializer(),
        buildJsonObject {
            putNameParts(body.first_name_he, body.last_name_he, body.first_name_en, body.last_name_en)
            put("expected_version", JsonPrimitive(body.expected_version))
        },
        JsonObject.serializer(),
        role = role,
        mutation = m,
    )

/**
 * Changes a staff member's gender and birth date, and (`started_on`, `email`, `home_address`) what the body carries (`staff.admin`,
 * D467, D512d); written like [updateMemberDetails]. A key left null is absent, which means "leave as it is"; [clearAddress] sends
 * `"home_address":null`, which clears the saved address. An email is never cleared.
 */
suspend fun ApiClient.updateStaffDetails(branchId: String, role: ActingRole, staffId: String, body: UpdateStaffDetailsBody, m: Mutation, clearAddress: Boolean = false): StaffRow =
    one(
        "PATCH",
        staffPath(branchId, staffId, "/details"),
        StaffRow.serializer(),
        withNulls(body, UpdateStaffDetailsBody.serializer(), setOfNotNull("gender", "birth_date", "home_address".takeIf { clearAddress })),
        JsonObject.serializer(),
        role = role,
        mutation = m,
    )

/** Turns a staff member's access to the branch off or on (`staff.access`, D499); the roles are kept. */
suspend fun ApiClient.setStaffAccess(branchId: String, staffId: String, role: ActingRole, body: SetStaffAccessBody, m: Mutation): StaffRow =
    one("PUT", staffPath(branchId, staffId, "/access"), StaffRow.serializer(), body, SetStaffAccessBody.serializer(), role = role, mutation = m)

/** How many future appointments the staff member has in the branch, for the turn-off confirmation (D499). */
suspend fun ApiClient.staffFutureAppointments(branchId: String, staffId: String, role: ActingRole): FutureAppointmentsCount =
    one("GET", staffPath(branchId, staffId, "/future-appointments"), FutureAppointmentsCount.serializer(), role = role)

/** Signs a member out of every device (`members.sessions_revoke`); the reason is audited. */
suspend fun ApiClient.revokeMemberSessions(branchId: String, role: ActingRole, memberId: String, body: RevokeSessionsBody, m: Mutation): SessionsRevoked =
    one("POST", branchPath(branchId, "/members/${enc(memberId)}/sessions/revoke"), SessionsRevoked.serializer(), body, RevokeSessionsBody.serializer(), role = role, mutation = m)

/** Signs a staff member out of every device (`staff.sessions_revoke`). */
suspend fun ApiClient.revokeStaffSessions(branchId: String, role: ActingRole, staffId: String, body: RevokeSessionsBody, m: Mutation): SessionsRevoked =
    one("POST", staffPath(branchId, staffId, "/sessions/revoke"), SessionsRevoked.serializer(), body, RevokeSessionsBody.serializer(), role = role, mutation = m)

/**
 * Changes a person's phone number after an ID check at the desk (`accounts.recover`); exactly one of `member_id` and
 * `staff_id`. Both ids go as listed (explicit nulls: the server needs the keys).
 */
suspend fun ApiClient.recoverAccount(branchId: String, role: ActingRole, body: RecoveryBody, m: Mutation): RecoveryStarted =
    one(
        "POST",
        branchPath(branchId, "/recoveries"),
        RecoveryStarted.serializer(),
        withNulls(body, RecoveryBody.serializer(), setOf("member_id", "staff_id")),
        JsonObject.serializer(),
        role = role,
        mutation = m,
    )

// Receptionist tours (D382, D396-D404): the nine routes of `packages/api-contract/src/tours.ts`.

private fun tourPath(branchId: String, id: String, rest: String = "") = branchPath(branchId, "/tours/${enc(id)}$rest")

/** One page of the confirmed tours that overlap [from, to) (the server caps the span at 744 hours). */
suspend fun ApiClient.tours(branchId: String, role: ActingRole, from: String, to: String, giverStaffId: String?, cursor: String? = null): Paged<Tour> =
    list(
        "GET",
        branchPath(branchId, "/tours"),
        Tour.serializer(),
        role = role,
        query = buildMap {
            put("from", from)
            put("to", to)
            giverStaffId?.let { put("giver_staff_id", it) }
            put("limit", ALL_PAGES_LIMIT)
            cursor?.let { put("cursor", it) }
        },
    )

/** The tours that overlap [from, to), all pages. */
suspend fun ApiClient.toursInRange(branchId: String, role: ActingRole, from: String, to: String, giverStaffId: String?): List<Tour> =
    allPages { cursor -> tours(branchId, role, from, to, giverStaffId, cursor) }

suspend fun ApiClient.tour(branchId: String, role: ActingRole, id: String): Tour =
    one("GET", tourPath(branchId, id), Tour.serializer(), role = role)

/**
 * The receptionists who can give a tour; with [startsAt] each carries `free` for that start. With [tourId] (the tour being
 * moved) that tour's own time does not count as busy for its own giver.
 */
suspend fun ApiClient.tourGivers(branchId: String, role: ActingRole, startsAt: String?, tourId: String? = null): List<TourGiver> =
    list(
        "GET",
        branchPath(branchId, "/tour-givers"),
        TourGiver.serializer(),
        role = role,
        query = buildMap {
            startsAt?.let { put("starts_at", it) }
            tourId?.let { put("tour_id", it) }
        },
    ).data

suspend fun ApiClient.bookTour(branchId: String, role: ActingRole, body: CreateTourBody, m: Mutation): Tour =
    one("POST", branchPath(branchId, "/tours"), Tour.serializer(), body, CreateTourBody.serializer(), role = role, mutation = m)

suspend fun ApiClient.moveTour(branchId: String, role: ActingRole, id: String, body: MoveTourBody, m: Mutation): Tour =
    one("POST", tourPath(branchId, id, "/move"), Tour.serializer(), body, MoveTourBody.serializer(), role = role, mutation = m)

suspend fun ApiClient.cancelTour(branchId: String, role: ActingRole, id: String, body: CancelTourBody, m: Mutation): Tour =
    one("POST", tourPath(branchId, id, "/cancel"), Tour.serializer(), body, CancelTourBody.serializer(), role = role, mutation = m)

suspend fun ApiClient.editTourGuest(branchId: String, role: ActingRole, id: String, body: EditTourGuestBody, m: Mutation): Tour =
    one("POST", tourPath(branchId, id, "/guest"), Tour.serializer(), body, EditTourGuestBody.serializer(), role = role, mutation = m)

/** What a mark changes: [attended] only when [setAttended] (null then clears the mark, so the body carries an explicit null), [joined] when given. */
data class TourMark(val setAttended: Boolean = false, val attended: Boolean? = null, val joined: Boolean? = null)

suspend fun ApiClient.markTour(branchId: String, role: ActingRole, id: String, expectedVersion: Int, mark: TourMark, m: Mutation): Tour {
    val body = buildJsonObject {
        if (mark.setAttended) put("attended", mark.attended?.let(::JsonPrimitive) ?: JsonNull)
        mark.joined?.let { put("joined", JsonPrimitive(it)) }
        put("expected_version", JsonPrimitive(expectedVersion))
    }
    return one("POST", tourPath(branchId, id, "/marks"), Tour.serializer(), body, JsonObject.serializer(), role = role, mutation = m)
}

/** The prepared WhatsApp message for the guest ([language] `he` or `en`). Nothing is sent and delivery is not tracked (D399, D403). */
suspend fun ApiClient.preparedTourWhatsapp(branchId: String, role: ActingRole, id: String, language: String): PreparedReminder =
    one("GET", tourPath(branchId, id, "/prepared-whatsapp"), PreparedReminder.serializer(), role = role, query = mapOf("language" to language))
