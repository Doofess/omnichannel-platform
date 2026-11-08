package dev.omni.pilot.accounts

/** The person a sign-out-of-all-devices or number-change window is about: a member or a staff member, by id and display name. */
sealed interface AccountSubject {
    val id: String
    val name: String

    data class Member(override val id: String, override val name: String) : AccountSubject

    data class Staff(override val id: String, override val name: String) : AccountSubject
}
