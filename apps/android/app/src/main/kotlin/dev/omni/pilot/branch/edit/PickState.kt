package dev.omni.pilot.branch.edit

/** What the picture pipeline of an editor shows: a pick being copied or prepared, the crop waiting for the user, a failure. */
data class PickState(
    val preparing: Boolean = false,
    val cropping: CropRequest? = null,
    /** An errorRef: a catalog key of a preparation failure. */
    val error: String? = null,
)
