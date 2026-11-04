package dev.omni.pilot.sales

import dev.omni.pilot.api.model.MonthTotals
import dev.omni.pilot.api.model.PriceEntry
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.strings.Lang
import java.math.BigDecimal
import java.text.NumberFormat
import java.time.Instant
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Currency
import java.util.Locale

// Port of `@omni/client-core/sales` (plan 35): who may see the Sales section, the month arithmetic of the monthly totals,
// and the money and price list helpers. Every gate is a pure function of the acting role's permission list from /me; never
// a role literal.

private const val MAX_MONTHS = 24
private const val MAX_MINOR = 100_000_000L

data class SalesPowers(
    val seesTotals: Boolean,
    val seesPrices: Boolean,
    val editsPrices: Boolean,
    val seesHistory: Boolean,
    val seesAmounts: Boolean,
) {
    /** Whether the acting role has a Sales section at all (`seesSales` in the TypeScript). */
    val sees: Boolean get() = seesTotals || seesPrices
}

fun salesPowers(permissions: Collection<String>?): SalesPowers {
    fun has(p: String) = permissions?.contains(p) ?: false
    return SalesPowers(
        seesTotals = has("reports.branch_totals"),
        seesPrices = has("price_list.read") || has("price_list.edit"),
        editsPrices = has("price_list.edit"),
        seesHistory = has("history.read_counts"),
        seesAmounts = has("history.read_amounts"),
    )
}

// ---- months (YYYY-MM) ----

data class MonthRange(val from: String, val to: String)

enum class RangeProblem { Order, TooLong }

/** The Asia/Jerusalem calendar month of an instant. */
fun currentMonth(now: Instant): String {
    val d = now.atZone(JerusalemTime.ZONE)
    return ym(d.year, d.monthValue)
}

private fun index(ym: String): Int {
    val (y, m) = ym.split('-').map { it.toInt() }
    return y * 12 + (m - 1)
}

// Locale.ROOT: a device in an Arabic locale would format the digits with its own numerals.
private fun ym(year: Int, month: Int): String = String.format(Locale.ROOT, "%04d-%02d", year, month)

private fun fromIndex(i: Int): String = ym(Math.floorDiv(i, 12), Math.floorMod(i, 12) + 1)

fun addMonths(ym: String, n: Int): String = fromIndex(index(ym) + n)

/** Months from [from] to [to], both included. */
fun monthCount(from: String, to: String): Int = index(to) - index(from) + 1

/** The opening range: the current month and the 11 before it. */
fun defaultRange(now: Instant): MonthRange {
    val to = currentMonth(now)
    return MonthRange(addMonths(to, -11), to)
}

fun rangeProblem(from: String, to: String): RangeProblem? {
    val n = monthCount(from, to)
    if (n < 1) return RangeProblem.Order
    if (n > MAX_MONTHS) return RangeProblem.TooLong
    return null
}

/** The server sends months oldest first; the screens show the newest first. */
fun newestFirst(months: List<MonthTotals>): List<MonthTotals> = months.reversed()

/** Packages and agorot of one kind over a list of months. The amount is a Long: 24 busy months can pass the Int range. */
data class KindSum(val packages: Int, val totalMinor: Long)

data class MonthSums(val personal: KindSum, val couples: KindSum, val free: Int)

fun sumMonths(months: List<MonthTotals>): MonthSums {
    var personalPackages = 0
    var personalMinor = 0L
    var couplesPackages = 0
    var couplesMinor = 0L
    var free = 0
    for (m in months) {
        personalPackages += m.personal.packages
        personalMinor += m.personal.total_minor
        couplesPackages += m.couples.packages
        couplesMinor += m.couples.total_minor
        free += m.free_workouts.personal + m.free_workouts.couples
    }
    return MonthSums(KindSum(personalPackages, personalMinor), KindSum(couplesPackages, couplesMinor), free)
}

// ---- money (integer agorot) ----

private fun locale(lang: Lang): Locale = Locale.forLanguageTag(if (lang == Lang.he) "he-IL" else "en-IL")

/** Shekels: no fraction digits for whole shekels, exactly two otherwise (₪1,080 and ₪1,080.50). */
fun formatNis(minor: Long, lang: Lang): String {
    val f = NumberFormat.getCurrencyInstance(locale(lang))
    // The currency first: setting it may reset the digits.
    f.currency = Currency.getInstance("ILS")
    f.minimumFractionDigits = if (minor % 100 == 0L) 0 else 2
    f.maximumFractionDigits = 2
    return f.format(BigDecimal.valueOf(minor, 2))
}

fun formatNis(minor: Int, lang: Lang): String = formatNis(minor.toLong(), lang)

// JavaScript's `\s` (the TypeScript parser's `/\s+/g`), spelled out: Android's ICU engine rejects the Unicode flag, and
// a bare `\s` is ASCII on the JVM but Unicode on a phone (DeviceRegexTest).
private val WHITESPACE = Regex("[\\t\\n\\u000B\\f\\r \\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+")
private val NIS = Regex("(\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.(\\d{1,2}))?")

/**
 * Typed NIS to integer agorot: digits with optional thousands commas, up to 2 decimals, an optional shekel sign. Refuses
 * zero, anything above 1,000,000 NIS and anything else. Works on the digit strings; never multiplies a float.
 */
fun parseNis(text: String): Int? {
    val t = text.replace("₪", "").replace(WHITESPACE, "")
    val m = NIS.matchEntire(t) ?: return null
    val whole = m.groupValues[1].replace(",", "").trimStart('0').ifEmpty { "0" }
    // More than 8 digits is above 1,000,000 NIS already; this also keeps the multiplication far from overflow.
    if (whole.length > 8) return null
    val frac = (m.groupValues[2] + "00").take(2).toInt()
    val minor = whole.toLong() * 100 + frac
    if (minor < 1 || minor > MAX_MINOR) return null
    return minor.toInt()
}

/** Month name and year, from `YYYY-MM`. */
fun formatMonth(ym: String, lang: Lang): String {
    val (y, m) = ym.split('-').map { it.toInt() }
    return LocalDate.of(y, m, 1).format(DateTimeFormatter.ofPattern("LLLL yyyy", locale(lang)))
}

// ---- price list ----

private fun kindOrder(kind: String): Int = when (kind) {
    "personal" -> 0
    "couples" -> 1
    else -> 2
}

fun sortPrices(prices: List<PriceEntry>): List<PriceEntry> =
    prices.sortedWith(compareBy<PriceEntry>({ kindOrder(it.kind.value) }, { it.size }, { it.level }))

fun isLive(prices: List<PriceEntry>, kind: String, size: Int, level: Int): Boolean =
    prices.any { it.kind.value == kind && it.size == size && it.level == level }
