package dev.omni.pilot.members

import java.math.BigDecimal
import java.time.LocalDate

/** Port of the rules in `AddPackageSheet.tsx`: the count and price limits, the default expiry and the date steps. */
object PackageRules {
    const val MAX_COUNT = 200

    /** 100,000 shekels in agorot. */
    const val MAX_PRICE_MINOR = 10_000_000L

    private val PRICE = Regex("""^\d{1,6}([.,]\d{1,2})?$""")

    /** The price typed in shekels (comma or dot) as integer agorot; null when it is not a price from 0 to 100,000 shekels. */
    fun priceToMinor(text: String): Long? {
        val v = text.trim()
        if (!PRICE.matches(v)) return null
        val minor = BigDecimal(v.replace(',', '.')).movePointRight(2).toLong()
        return if (minor <= MAX_PRICE_MINOR) minor else null
    }

    /** One year on (D161); 29 February becomes 28 February. */
    fun defaultExpiry(today: LocalDate): LocalDate = today.plusYears(1)

    /** [value] moved by months, then weeks (a short month keeps its last day), never before [min]. */
    fun step(value: LocalDate, weeks: Long = 0, months: Long = 0, min: LocalDate): LocalDate {
        val next = value.plusMonths(months).plusWeeks(weeks)
        return if (next.isBefore(min)) min else next
    }
}
