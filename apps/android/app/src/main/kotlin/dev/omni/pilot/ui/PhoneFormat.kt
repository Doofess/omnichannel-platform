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
