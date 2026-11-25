package dev.omni.pilot.staff

import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.Tenure

/**
 * The words for a [Tenure] (S05, D511), the same composition as the Windows app's `tenureText`: "less than a month" for zero,
 * otherwise the years part and the months part (one and two have their own words), joined by `both` (the strings layer adds
 * Hebrew's hyphen before a number, "ו-3 חודשים"), and wrapped in the label. Null for no tenure. [str] formats a key with its arguments.
 */
fun tenureText(t: Tenure?, str: (String, Map<String, Any>) -> String): String? {
    if (t == null) return null
    val body = if (t.years == 0 && t.months == 0) {
        str(K.STAFF_TENURE_LESS_THAN_MONTH, emptyMap())
    } else {
        val years = when {
            t.years == 0 -> null
            t.years == 1 -> str(K.STAFF_TENURE_YEAR_ONE, emptyMap())
            t.years == 2 -> str(K.STAFF_TENURE_YEAR_TWO, emptyMap())
            else -> str(K.STAFF_TENURE_YEARS, mapOf("n" to t.years))
        }
        val months = when {
            t.months == 0 -> null
            t.months == 1 -> str(K.STAFF_TENURE_MONTH_ONE, emptyMap())
            t.months == 2 -> str(K.STAFF_TENURE_MONTH_TWO, emptyMap())
            else -> str(K.STAFF_TENURE_MONTHS, mapOf("n" to t.months))
        }
        when {
            years != null && months != null -> str(K.STAFF_TENURE_BOTH, mapOf("years" to years, "months" to months))
            else -> years ?: months!!
        }
    }
    return str(K.STAFF_TENURE_LABEL, mapOf("tenure" to body))
}
