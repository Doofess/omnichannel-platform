package dev.omni.pilot.appointments.staff

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.AppointmentQuery
import dev.omni.pilot.api.AvailabilityQuery
import dev.omni.pilot.api.appointmentTypes
import dev.omni.pilot.api.appointments
import dev.omni.pilot.api.availability
import dev.omni.pilot.api.calendar
import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.api.model.AppointmentType
import dev.omni.pilot.api.model.FreeWindow
import dev.omni.pilot.api.model.OfferedStart
import dev.omni.pilot.api.model.Provider
import dev.omni.pilot.api.model.ProviderProviderProfile
import dev.omni.pilot.api.model.ProviderProviderProfileKind
import dev.omni.pilot.api.model.Tour
import dev.omni.pilot.api.tourGivers
import dev.omni.pilot.api.toursInRange
import dev.omni.pilot.api.providers
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.appointments.CalendarView
import dev.omni.pilot.appointments.defaultView
import dev.omni.pilot.appointments.member.ListState
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.shell.Prefs
import java.time.Instant
import java.time.LocalDate
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

const val STAFF_LIST_PAGE_SIZE = 50

/** The picker entry of "My tours" (the acting receptionist own tours). */
const val MY_TOURS_KEY = "mine"

/** The preference value of a remembered tour entry is this prefix and its key (a provider is remembered as its bare id). */
private const val TOURS_PREF = "tours:"

/** The tour list view reads this many days ahead. */
private const val TOUR_LIST_DAYS = 14L

/** One tour entry of the picker: [key] is [MY_TOURS_KEY] or a giver staff id; [name] is empty for My tours (the screen words it). */
data class TourEntry(val key: String, val name: String)

/** A trainer's own provider entry: the picker is hidden for them, and the name (from their own card) is the booking confirm's "with". */
internal fun standInProvider(id: String, branchId: String, name: String) = Provider(
    id = id,
    display_name = name,
    provider_profiles = listOf(ProviderProviderProfile("", branchId, ProviderProviderProfileKind.TRAINER, true)),
)

/**
 * What the staff calendar shows. [view] is the view on show (it differs from the remembered one while a day is opened
 * from the week or month). [appts] are the provider's confirmed appointments for the period; [free] and [offered] are
 * the selected day's free windows and the starts the server offers in them (only when a bookable type exists).
 * [types] are the branch's types and [bookable] the ones this role may book on this provider's calendar. [error] is an
 * errorRef; what was shown stays.
 */
data class StaffCalendarState(
    val view: CalendarView = CalendarView.day,
    val selected: LocalDate = JerusalemTime.today(),
    val provider: Provider? = null,
    val providers: List<Provider> = emptyList(),
    val appts: List<Appointment> = emptyList(),
    val free: List<FreeWindow> = emptyList(),
    val offered: List<OfferedStart> = emptyList(),
    val loading: Boolean = false,
    val error: String? = null,
    /** False until the remembered view, the types and the providers have been read. */
    val ready: Boolean = false,
    /** A trainer cannot pick another provider. */
    val locked: Boolean = false,
    val types: List<AppointmentType> = emptyList(),
    val bookable: List<AppointmentType> = emptyList(),
    val list: ListState = ListState(),
    /** The tour entries the picker offers (empty unless the role holds `tours.read`). */
    val tourEntries: List<TourEntry> = emptyList(),
    /** The tour entry on show (My tours or a giver), or null while a provider calendar is. */
    val tourKey: String? = null,
    /** The confirmed tours of the period (or of the list window) for [tourKey]. */
    val tours: List<Tour> = emptyList(),
    /** Whether this role may book a tour for the entry on show. */
    val tourBookable: Boolean = false,
) {
    /** Whether this role can book on this provider's calendar: the plus button and tapping free time need it. */
    val canBook: Boolean get() = provider != null && bookable.isNotEmpty()

    /** The type free time is read for: the first bookable one by Hebrew name. */
    val type: AppointmentType? get() = bookable.sortedWith(compareBy({ it.name_he }, { it.id })).firstOrNull()
}

/**
 * The staff calendar: one provider's day, week, month and upcoming list. One shared selected date; the remembered
 * view and the provider choice live in [Prefs]. Every action is a suspend call that returns when its loads are done.
 */
class StaffCalendarViewModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    private val prefs: Prefs,
) {
    val role: ActingRole get() = acting.role

    private val _state = MutableStateFlow(StaffCalendarState(view = defaultView(acting.role)))
    val state: StateFlow<StaffCalendarState> = _state.asStateFlow()

    private val mutex = Mutex()
    private var started = false
    private var lastOk = false
    private var loadedVersion = -1L
    private var initialised = false
    private var ownStaffId: String? = null
    private var remembered: CalendarView = defaultView(acting.role)
    private var calendarKey: String? = null
    private var availabilityKey: String? = null

    // What `appts` and `free`/`offered` hold, apart from whether it is still fresh: a forced reload in another view drops
    // the freshness (calendarKey, availabilityKey) but the grid keeps its last appointments until the new read returns.
    private var shownCalendar: String? = null
    private var shownAvailability: String? = null
    private var listKey: String? = null
    private var nextCursor: String? = null
    private var toursKey: String? = null
    private var shownTours: String? = null

    /**
     * The first load: the remembered view and provider, the types and the providers, then the view on show. Called again
     * (the screen comes back from Booking, Detail or Move) it reads everything once more only when an appointment was
     * written meanwhile or the last load failed; otherwise it does nothing.
     */
    suspend fun start() = mutex.withLock {
        if (started && lastOk && AppointmentChanges.version.value == loadedVersion) return@withLock
        started = true
        reload(force = true)
    }

    /** Reads everything on show again (and what a failed first load missed). */
    suspend fun refresh() = mutex.withLock {
        started = true
        reload(force = true)
    }

    /** Keeps the screen current: every appointment write, from any screen, refreshes it. Runs until cancelled. */
    suspend fun watch() {
        AppointmentChanges.events.collect { refresh() }
    }

    /** Shows [view] and remembers it on this device. */
    suspend fun setView(view: CalendarView) = mutex.withLock {
        remembered = view
        _state.update { it.copy(view = view) }
        prefs.setCalendarView(acting.role, view)
        reload(force = false)
    }

    /** Selects [day] for every view. */
    suspend fun select(day: LocalDate) = mutex.withLock {
        _state.update { it.copy(selected = day) }
        reload(force = false)
    }

    /** Opens [day] in the Day view without changing the remembered view (tapping a day in the week or month). */
    suspend fun openDay(day: LocalDate) = mutex.withLock {
        _state.update { it.copy(selected = day, view = CalendarView.day) }
        reload(force = false)
    }

    /** One day, week or month back, by the view on show; the list has no period. */
    suspend fun prev() = step(-1)

    /** One day, week or month forward, by the view on show; the list has no period. */
    suspend fun next() = step(1)

    private suspend fun step(sign: Int) = mutex.withLock {
        val s = _state.value
        val moved = when (s.view) {
            CalendarView.day -> s.selected.plusDays(sign.toLong())
            CalendarView.week -> s.selected.plusDays(7L * sign)
            CalendarView.month -> s.selected.plusMonths(sign.toLong())
            CalendarView.list -> return@withLock
        }
        _state.update { it.copy(selected = moved) }
        reload(force = false)
    }

    /** Shows [id]'s calendar and remembers the choice for this role. A locked role, or a provider not offered, is ignored. */
    suspend fun setProvider(id: String) = mutex.withLock {
        val s = _state.value
        if (s.locked) return@withLock
        val chosen = s.providers.firstOrNull { it.id == id } ?: return@withLock
        if (chosen.id == s.provider?.id && s.tourKey == null) return@withLock
        prefs.setCalendarProvider(acting.role, chosen.id)
        _state.update { it.copy(tourKey = null, tours = emptyList(), tourBookable = false) }
        applyProvider(chosen)
        reload(force = false)
    }

    /** Shows the tours of [key] ([MY_TOURS_KEY] or a giver) and remembers the choice for this role. An entry not offered is ignored. */
    suspend fun setTours(key: String) = mutex.withLock {
        val s = _state.value
        if (s.locked || s.tourEntries.none { it.key == key } || s.tourKey == key) return@withLock
        prefs.setCalendarProvider(acting.role, TOURS_PREF + key)
        calendarKey = null
        availabilityKey = null
        shownCalendar = null
        shownAvailability = null
        toursKey = null
        shownTours = null
        _state.update { it.copy(tourKey = key, tourBookable = mayBookTours(key), tours = emptyList(), appts = emptyList(), free = emptyList(), offered = emptyList()) }
        reload(force = false)
    }

    /** My tours is mine to book; a giver tours only for a role that books any tour (D396). */
    private fun mayBookTours(key: String): Boolean =
        if (key == MY_TOURS_KEY) acting.staff.booksOwnTours || acting.staff.booksAnyTour else acting.staff.booksAnyTour

    /** The giver whose tours [key] names (My tours is the acting staff member own). */
    private fun giverOf(key: String): String? = if (key == MY_TOURS_KEY) acting.staffId else key

    /** Appends the next page of the provider's upcoming list, when there is one. */
    suspend fun loadMore() = mutex.withLock {
        val cursor = nextCursor
        if (_state.value.list.hasMore && cursor != null) readList(cursor)
    }

    private suspend fun reload(force: Boolean) {
        // A load that is cancelled half way counts as failed. The version is read before the fetch: a write that lands
        // during it makes the next start() read again.
        lastOk = false
        if (force) {
            loadedVersion = AppointmentChanges.version.value
            // Only the view on show reads now; what the other views keep is from before the write, so they read when shown.
            val view = _state.value.view
            if (view == CalendarView.list) calendarKey = null else listKey = null
            if (view != CalendarView.day) availabilityKey = null
        }
        if (!initialised) initialise()
        lastOk = initialised && load(force)
    }

    private fun applyProvider(provider: Provider?) {
        calendarKey = null
        availabilityKey = null
        shownCalendar = null
        shownAvailability = null
        listKey = null
        _state.update { s ->
            val kind = providerKindFor(acting.role, acting.staff, provider, ownStaffId)
            s.copy(
                provider = provider,
                bookable = if (provider == null) emptyList() else typesForRole(s.types, acting.role, acting.staff, kind, couples = false),
                appts = emptyList(), free = emptyList(), offered = emptyList(), list = ListState(),
            )
        }
    }

    private suspend fun initialise() {
        try {
            remembered = prefs.calendarView(acting.role).first() ?: defaultView(acting.role)
            ownStaffId = acting.ownStaffId()
            val types = api.appointmentTypes(acting.branchId, acting.role)
            val locked = acting.role == ActingRole.trainer
            // A trainer is only ever themselves, so the provider list is not asked for.
            val all = if (locked) {
                ownStaffId?.let { listOf(standInProvider(it, acting.branchId, acting.ownName().orEmpty())) }.orEmpty()
            } else {
                api.providers(acting.branchId, acting.role, kind = if (acting.staff.meetingsOnly) "consultant" else null)
            }
            val choices = providerChoices(acting.role, acting.staff, all, ownStaffId, acting.branchId)
            val stored = if (locked) null else prefs.calendarProvider(acting.role).first()
            val entries = tourEntriesOf(locked)
            // Tours are remembered in the same preference as "tours:<key>"; a receptionist with no choice yet starts on My tours.
            val tourStart = when {
                stored?.startsWith(TOURS_PREF) == true -> entries.firstOrNull { it.key == stored.removePrefix(TOURS_PREF) }
                stored == null && entries.firstOrNull()?.key == MY_TOURS_KEY -> entries.first()
                else -> null
            }
            val storedId = stored?.takeUnless { it.startsWith(TOURS_PREF) }
            val chosen = if (locked) {
                choices.firstOrNull()
            } else {
                choices.firstOrNull { it.id == storedId } ?: choices.firstOrNull { it.id == ownStaffId } ?: choices.firstOrNull()
            }
            _state.update {
                it.copy(
                    view = remembered, types = types, providers = choices, locked = locked, ready = true, error = null,
                    tourEntries = entries, tourKey = tourStart?.key, tourBookable = tourStart != null && mayBookTours(tourStart.key),
                )
            }
            applyProvider(chosen)
            initialised = true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(error = errorRef(e)) }
        }
    }

    /** My tours first (for a role that gives tours), then the other receptionists; nothing without `tours.read`. */
    private suspend fun tourEntriesOf(locked: Boolean): List<TourEntry> {
        if (locked || !acting.staff.seesTours) return emptyList()
        val own = acting.staffId
        val mine = acting.staff.booksOwnTours && own != null
        val givers = api.tourGivers(acting.branchId, acting.role, null)
        return (if (mine) listOf(TourEntry(MY_TOURS_KEY, "")) else emptyList()) +
            givers.filter { !(mine && it.staff_id == own) }.map { TourEntry(it.staff_id, it.display_name) }
    }

    /** True when everything on show was read (or there is nothing to read). */
    private suspend fun load(force: Boolean): Boolean {
        val s = _state.value
        s.tourKey?.let { return loadTours(s, it, force) }
        val provider = s.provider ?: return true
        _state.update { it.copy(loading = true) }
        var listFailed = false
        try {
            when (s.view) {
                CalendarView.day -> {
                    val week = JerusalemTime.weekOf(s.selected)
                    readCalendar(provider, "w:${week.first()}", listOf(JerusalemTime.rangeOf(week.first(), week.last())), force)
                    readAvailability(provider, s.selected, force)
                }
                CalendarView.week -> {
                    val week = JerusalemTime.weekOf(s.selected)
                    readCalendar(provider, "w:${week.first()}", listOf(JerusalemTime.rangeOf(week.first(), week.last())), force)
                }
                CalendarView.month -> {
                    val first = s.selected.withDayOfMonth(1)
                    // Only the month's own days; a month across a 25-hour day is over 744 hours and goes in two requests.
                    val ranges = JerusalemTime.capRange(JerusalemTime.rangeOf(first, first.plusMonths(1).minusDays(1)))
                    readCalendar(provider, "m:$first", ranges, force)
                }
                CalendarView.list -> if (force || listKey != provider.id) {
                    nextCursor = null
                    readList(cursor = null)
                    // The list keeps its own failure (it is shown beside what was loaded).
                    if (_state.value.list.error != null) listFailed = true
                }
            }
            _state.update { it.copy(error = null) }
            return !listFailed
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(error = errorRef(e)) }
            return false
        } finally {
            _state.update { it.copy(loading = false) }
        }
    }

    private suspend fun loadTours(s: StaffCalendarState, key: String, force: Boolean): Boolean {
        _state.update { it.copy(loading = true) }
        try {
            val (period, ranges) = when (s.view) {
                CalendarView.day, CalendarView.week -> {
                    val week = JerusalemTime.weekOf(s.selected)
                    "w:${week.first()}" to listOf(JerusalemTime.rangeOf(week.first(), week.last()))
                }
                CalendarView.month -> {
                    val first = s.selected.withDayOfMonth(1)
                    "m:$first" to JerusalemTime.capRange(JerusalemTime.rangeOf(first, first.plusMonths(1).minusDays(1)))
                }
                CalendarView.list -> {
                    val today = JerusalemTime.today()
                    "l:$today" to listOf(JerusalemTime.rangeOf(today, today.plusDays(TOUR_LIST_DAYS - 1)))
                }
            }
            val giver = giverOf(key)
            val id = "$key|$period"
            if (force || id != toursKey) {
                if (id != shownTours) {
                    shownTours = null
                    _state.update { it.copy(tours = emptyList()) }
                }
                try {
                    val rows = ranges.flatMap { r -> api.toursInRange(acting.branchId, acting.role, r.from, r.to, giver) }
                        .associateBy { it.id }.values
                        .sortedWith(compareBy<Tour> { Instant.parse(it.starts_at) }.thenBy { it.id })
                    toursKey = id
                    shownTours = id
                    _state.update { it.copy(tours = rows) }
                } catch (e: Exception) {
                    toursKey = null
                    throw e
                }
            }
            _state.update { it.copy(error = null) }
            return true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(error = errorRef(e)) }
            return false
        } finally {
            _state.update { it.copy(loading = false) }
        }
    }

    private suspend fun readCalendar(provider: Provider, period: String, ranges: List<dev.omni.pilot.calendar.Range>, force: Boolean) {
        val key = "${provider.id}|$period"
        if (!force && key == calendarKey) return
        if (key != shownCalendar) {
            shownCalendar = null
            _state.update { it.copy(appts = emptyList()) }
        }
        try {
            val joined = ranges
                .flatMap { r -> api.calendar(acting.branchId, acting.role, r.from, r.to, provider.id) }
                .associateBy { it.id }.values
                .sortedWith(compareBy<Appointment> { Instant.parse(it.starts_at) }.thenBy { it.id })
            calendarKey = key
            shownCalendar = key
            _state.update { it.copy(appts = joined) }
        } catch (e: Exception) {
            calendarKey = null
            throw e
        }
    }

    private suspend fun readAvailability(provider: Provider, day: LocalDate, force: Boolean) {
        val type = _state.value.type
        if (type == null) {
            availabilityKey = null
            shownAvailability = null
            _state.update { it.copy(free = emptyList(), offered = emptyList()) }
            return
        }
        val key = "${provider.id}|${type.id}|$day"
        if (!force && key == availabilityKey) return
        if (key != shownAvailability) _state.update { it.copy(free = emptyList(), offered = emptyList()) }
        try {
            val r = JerusalemTime.dayRange(day)
            val a = api.availability(acting.branchId, acting.role, AvailabilityQuery(provider.id, type.id, r.from, r.to))
            availabilityKey = key
            shownAvailability = key
            _state.update { it.copy(free = a.free_windows, offered = a.offered_starts.orEmpty()) }
        } catch (e: Exception) {
            availabilityKey = null
            throw e
        }
    }

    private suspend fun readList(cursor: String?) {
        val provider = _state.value.provider ?: return
        _state.update { it.copy(list = it.list.copy(busy = true)) }
        try {
            val page = api.appointments(
                acting.branchId, acting.role,
                AppointmentQuery(view = "upcoming", providerStaffId = provider.id, limit = STAFF_LIST_PAGE_SIZE, cursor = cursor),
            )
            nextCursor = page.page?.next_cursor
            listKey = provider.id
            _state.update { s ->
                if (s.provider?.id != provider.id) return@update s
                val items = if (cursor == null) page.data else s.list.items + page.data.filter { n -> s.list.items.none { it.id == n.id } }
                s.copy(list = s.list.copy(items = items, hasMore = page.page?.has_more == true, loaded = true, error = null))
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(list = it.list.copy(error = errorRef(e))) }
        } finally {
            _state.update { it.copy(list = it.list.copy(busy = false)) }
        }
    }
}
