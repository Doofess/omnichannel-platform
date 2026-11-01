package dev.omni.pilot.api

/** The role a caller acts as inside a branch; sent as the x-acting-role header. */
enum class ActingRole(val wire: String) {
    member("member"),
    trainer("trainer"),
    consultant("consultant"),
    receptionist("receptionist"),
    manager("manager"),
    vice_manager("vice_manager"),
    fitness_manager("fitness_manager"),
    area_manager("area_manager"),
    chain_admin("chain_admin"),
}
