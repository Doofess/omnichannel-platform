package dev.omni.pilot.ui

/** Shows an E.164 phone the way people read it: Israeli numbers in the national form `050-970-0001`, others with `+` (D439). */
fun formatPhone(e164: String): String {
    val digits = e164.removePrefix("+")
    if (digits.isEmpty() || !digits.all { it in '0'..'9' }) return e164
    if (digits.startsWith("972") && digits.length - 3 in 8..9) {
        val national = "0" + digits.substring(3)
        return if (national.length == 10) {
            "${national.substring(0, 3)}-${national.substring(3, 6)}-${national.substring(6)}"
        } else {
            "${national.substring(0, 2)}-${national.substring(2, 5)}-${national.substring(5)}"
        }
    }
    return "+$digits"
}

/** The grey example every phone field shows while empty (S16): digits only, so it needs no catalog key. */
const val PHONE_EXAMPLE = "050-123-4567"

/** What a phone field keeps of its text (S16): ASCII digits, and a `+` only as the first kept character. */
fun phoneChars(text: String): String {
    val kept = StringBuilder()
    for (ch in text) {
        if (ch in '0'..'9') kept.append(ch) else if (ch == '+' && kept.isEmpty()) kept.append('+')
    }
    return kept.toString()
}

/** Splits [digits] after the given group sizes; the dash shows only once a digit follows it, and the rest stays in the last group. */
private fun grouped(digits: String, sizes: List<Int>): String {
    val parts = mutableListOf<String>()
    var at = 0
    for (size in sizes) {
        if (at >= digits.length) break
        parts.add(digits.substring(at, minOf(at + size, digits.length)))
        at += size
    }
    if (at < digits.length) parts.add(digits.substring(at))
    return parts.joinToString("-")
}

private fun nationalGrouped(digits: String): String {
    val second = digits.getOrNull(1) ?: return digits
    return when (second) {
        '5', '7' -> grouped(digits, listOf(3, 3))
        '2', '3', '4', '8', '9' -> grouped(digits, listOf(2, 3))
        else -> digits
    }
}

/** The held characters with the dashes a person expects while typing (S16); display only, nothing is replaced. Same cases as `phone.ts`. */
fun formatPhoneTyping(chars: String): String {
    if (chars.startsWith("+972")) {
        val rest = chars.substring(4)
        if (rest.isEmpty()) return "+972"
        val shown = when (rest[0]) {
            '0' -> nationalGrouped(rest)
            '5', '7' -> grouped(rest, listOf(2, 3))
            '2', '3', '4', '8', '9' -> grouped(rest, listOf(1, 3))
            '1' -> grouped(rest, listOf(1, 3, 3))
            else -> rest
        }
        return "+972 $shown"
    }
    return if (chars.startsWith("0")) nationalGrouped(chars) else chars
}

/** What an edit form shows for a stored number (S16, D439): `+972` numbers in the national form, any other value as stored. */
fun phoneForEditing(e164: String): String =
    if (e164.length >= 5 && e164.startsWith("+972") && e164[4] in '2'..'9') "0" + e164.substring(4) else e164
