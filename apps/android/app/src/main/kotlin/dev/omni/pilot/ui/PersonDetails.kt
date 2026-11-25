package dev.omni.pilot.ui

/**
 * The shared rules for the details collected at first sign-in (D464, D465, D471): a port of
 * `packages/api-contract/src/details.ts`, checked against every case in
 * `packages/client-core/test/details-vectors.json`. Dates are plain `YYYY-MM-DD` strings and `today` is always passed
 * in (Asia/Jerusalem, decided by the caller); nothing here reads a clock.
 */
object PersonDetails {
    val GENDERS: List<String> = listOf("male", "female", "other", "prefer_not_to_say")

    const val BIRTH_DATE_MIN = "1900-01-01"

    /** The first day a start date in the chain may have (D510), as in the contract. */
    const val START_DATE_MIN = "1980-01-01"
    const val EMAIL_MAX = 254
    const val STREET_MIN = 2
    const val STREET_MAX = 200
    const val HOUSE_NUMBER_MAX = 10

    private val DATE_RE = Regex("^(\\d{4})-(\\d{2})-(\\d{2})$")
    // JavaScript's `\s` also covers the Unicode spaces (a no-break space pasted from a chat app); Java's `\s` is ASCII only, so
    // they are named here and the rule gives the same answer as the TypeScript one on every regex engine.
    private const val NOT_SPACE_OR_AT = "[^\\s\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF@]"
    private val EMAIL_RE = Regex("^$NOT_SPACE_OR_AT+@$NOT_SPACE_OR_AT+\\.$NOT_SPACE_OR_AT+$")

    // Digits, Latin letters, Hebrew letters (alef to tav) and a slash: the TypeScript pattern and the database CHECK.
    private const val HOUSE_NUMBER_CHARS = "0-9A-Za-z\u05D0-\u05EA/"
    private val HOUSE_NUMBER_RE = Regex("^[$HOUSE_NUMBER_CHARS]{1,$HOUSE_NUMBER_MAX}$")
    private val NOT_HOUSE_NUMBER_CHAR = Regex("[^$HOUSE_NUMBER_CHARS]")

    internal data class Ymd(val y: Int, val m: Int, val d: Int)

    internal fun parseDate(s: String): Ymd? {
        val match = DATE_RE.matchEntire(s) ?: return null
        val (ys, ms, ds) = match.destructured
        val y = ys.toInt()
        val m = ms.toInt()
        val d = ds.toInt()
        if (m < 1 || m > 12 || d < 1) return null
        val leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0
        val days = intArrayOf(31, if (leap) 29 else 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31)[m - 1]
        return if (d > days) null else Ymd(y, m, d)
    }

    /** A real calendar date from 1900-01-01 to `today`, inclusive. */
    fun isBirthDate(s: String, today: String): Boolean {
        if (parseDate(s) == null) return false
        return s >= BIRTH_DATE_MIN && s <= today
    }

    /** The same day one year later; 29 February gives 28 February. `today` is a real `YYYY-MM-DD` date. */
    fun latestStartDate(today: String): String {
        val t = requireNotNull(parseDate(today)) { "latestStartDate needs a YYYY-MM-DD date" }
        val y = t.y + 1
        val leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0
        val d = if (t.m == 2 && t.d == 29 && !leap) 28 else t.d
        return String.format(java.util.Locale.ROOT, "%04d-%02d-%02d", y, t.m, d)
    }

    /** A real calendar date from 1980-01-01 to one year after `today`, inclusive (D510). */
    fun isStartDate(s: String, today: String): Boolean {
        if (parseDate(s) == null) return false
        return s >= START_DATE_MIN && s <= latestStartDate(today)
    }

    fun isEmail(s: String): Boolean {
        val t = s.trim()
        return t.length <= EMAIL_MAX && EMAIL_RE.matches(t)
    }

    /** The length is in characters (code points), as the database CHECK counts it with `char_length`. */
    fun isStreet(s: String): Boolean {
        val t = s.trim()
        val n = t.codePointCount(0, t.length)
        return n >= STREET_MIN && n <= STREET_MAX
    }

    fun isHouseNumber(s: String): Boolean = HOUSE_NUMBER_RE.matches(s.trim())

    /** What a house number field keeps while typing: only the allowed characters, the first ten. */
    fun houseNumberInput(s: String): String = s.replace(NOT_HOUSE_NUMBER_CHAR, "").take(HOUSE_NUMBER_MAX)

    /** The three address fields a person edits (the country is always Israel); a blank string counts as empty. */
    data class Address(val cityCode: Int?, val street: String?, val houseNumber: String?)

    private fun text(v: String?): String? = v?.trim()?.ifEmpty { null }

    /** The fields the tree makes required right now (they drive the stars, D503), as wire names: `city_code`, `street`. */
    fun requiredAddressFields(a: Address): List<String> {
        val street = text(a.street) != null
        val house = text(a.houseNumber) != null
        val out = mutableListOf<String>()
        if (street || house) out.add("city_code")
        if (house) out.add("street")
        return out
    }

    /**
     * The required fields that are empty. An address equal to [stored] field by field (after trimming) is left as it is and
     * gives an empty list: rows saved before the city existed hold a street alone and must save as they are.
     */
    fun missingAddressFields(a: Address, stored: Address? = null): List<String> {
        if (stored != null && a.cityCode == stored.cityCode && text(a.street) == text(stored.street) && text(a.houseNumber) == text(stored.houseNumber)) {
            return emptyList()
        }
        return requiredAddressFields(a).filter { if (it == "city_code") a.cityCode == null else text(a.street) == null }
    }

    /** `masculine`, `feminine` or `prefer_not_to_say`; null when no gender is set. */
    fun formForGender(g: String?): String? = when (g) {
        null -> null
        "male" -> "masculine"
        "female" -> "feminine"
        else -> "prefer_not_to_say"
    }

    data class Details(
        val nameHe: String?,
        val nameEn: String?,
        val gender: String?,
        val birthDate: String?,
        val email: String?,
    )

    private fun has(v: String?): Boolean = v != null && v.trim().isNotEmpty()

    /**
     * Members need a name (either language), gender and birth date; staff need every field. `kind` is `member` or
     * `staff`; the result holds the wire names `name_he`, `name_en`, `names`, `gender`, `birth_date`, `email`, in the
     * TypeScript order (the home address is checked by [missingAddressFields]).
     */
    fun missingDetails(kind: String, d: Details): List<String> {
        val staff = kind == "staff"
        val out = mutableListOf<String>()
        if (!staff) {
            if (!has(d.nameHe) && !has(d.nameEn)) out.add("names")
        } else {
            if (!has(d.nameHe)) out.add("name_he")
            if (!has(d.nameEn)) out.add("name_en")
        }
        if (!has(d.gender)) out.add("gender")
        if (!has(d.birthDate)) out.add("birth_date")
        if (staff) {
            if (!has(d.email)) out.add("email")
        }
        return out
    }

    /** Whole years on `today`; a 29 February birthday counts on 1 March in a non-leap year. */
    fun ageOn(birth: String, today: String): Int {
        val b = parseDate(birth)
        val t = parseDate(today)
        require(b != null && t != null) { "ageOn needs YYYY-MM-DD dates" }
        val before = t.m < b.m || (t.m == b.m && t.d < b.d)
        return t.y - b.y - (if (before) 1 else 0)
    }

    data class Credit(val available: Int, val expiredUnused: Int, val bought: Boolean)

    /** `kind` is `personal` or `couples`; `state` is `count` or `renew`. */
    data class WorkoutPart(val kind: String, val state: String, val n: Int)

    fun workoutLine(credit: Credit?, couples: Credit?): List<WorkoutPart> {
        val out = mutableListOf<WorkoutPart>()
        fun add(kind: String, c: Credit?) {
            if (c == null || !c.bought) return
            out.add(if (c.available <= 0) WorkoutPart(kind, "renew", 0) else WorkoutPart(kind, "count", c.available))
        }
        add("personal", credit)
        add("couples", couples)
        return out
    }
}

/** Whole years and months from a start date to today (S05, D511). */
data class Tenure(val years: Int, val months: Int)

/**
 * Whole years and months from [startedOn] to [today], rounded down: a month is complete on the same day of the next month,
 * and a start on the 31st is not complete before the day exists in a shorter month. Null when there is no start date, it is
 * not a real date, or it lies after [today]. The same rule as `tenure` in `packages/api-contract/src/details.ts`.
 */
fun tenure(startedOn: String?, today: String): Tenure? {
    val t = requireNotNull(PersonDetails.parseDate(today)) { "tenure needs a YYYY-MM-DD date" }
    if (startedOn == null) return null
    val s = PersonDetails.parseDate(startedOn) ?: return null
    if (startedOn > today) return null
    val total = (t.y - s.y) * 12 + (t.m - s.m) - (if (t.d < s.d) 1 else 0)
    return Tenure(total / 12, total % 12)
}
