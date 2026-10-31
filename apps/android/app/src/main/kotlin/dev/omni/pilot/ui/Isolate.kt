package dev.omni.pilot.ui

// Built from code points: lint reads a literal bidi control character in source as spoofing.
private val LRI = 0x2066.toChar().toString()
private val PDI = 0x2069.toChar().toString()

/** [text] as a left-to-right isolate, so a time or a number keeps its order inside right-to-left text. */
fun isolate(text: String): String = LRI + text + PDI
