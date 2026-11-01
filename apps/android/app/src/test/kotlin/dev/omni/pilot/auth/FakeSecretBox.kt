package dev.omni.pilot.auth

/** XOR with a fixed byte: reversible, and different from the plain text, which is all the store tests need. */
class FakeSecretBox(private val mask: Int = 0x5a) : SecretBox {
    override fun seal(plain: ByteArray): ByteArray = ByteArray(plain.size) { (plain[it].toInt() xor mask).toByte() }

    override fun open(sealed: ByteArray): ByteArray = seal(sealed)
}
