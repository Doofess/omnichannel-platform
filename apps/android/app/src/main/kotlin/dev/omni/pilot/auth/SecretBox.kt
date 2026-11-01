package dev.omni.pilot.auth

/** Authenticated encryption of small blobs; [open] throws when the blob was altered or sealed by another key. */
interface SecretBox {
    fun seal(plain: ByteArray): ByteArray

    fun open(sealed: ByteArray): ByteArray
}
