package dev.omni.pilot.upload

import java.io.File

/** What a picture is for; [wire] is the `purpose` the upload reservation takes. */
enum class PhotoPurpose(val wire: String) {
    StaffPhoto("staff_photo"),
    StaffBackground("staff_background"),
    BranchBackground("branch_background"),
    Gallery("branch_gallery"),
    MemberPhoto("member_photo"),
}

/**
 * A file ready to upload: [byteSize] is its length on disk, [purpose] the wire purpose it is reserved under. [small] is
 * the small JPEG version of a picture (D429), uploaded with it; certificates and previews have none.
 */
data class PreparedFile(val file: File, val contentType: String, val byteSize: Long, val purpose: String, val small: PreparedFile? = null)

/** A certificate file with the picture that previews it (for a PDF, its first page). */
data class PreparedCertificate(val file: PreparedFile, val preview: PreparedFile)

/** Why preparation stopped; [key] is the string catalog key of the message to show. */
enum class PrepFailure(val key: String) {
    TooLarge("media.tooLarge"),
    Unreadable("media.unreadable"),
    PdfUnreadable("certificate.pdfUnreadable"),

    /** The stored picture could not be fetched to be cropped again (S28); the viewer's own words. */
    LoadFailed("viewer.loadFailed"),
}

sealed interface Prep<out T> {
    data class Ok<T>(val value: T) : Prep<T>
    data class Failed(val reason: PrepFailure) : Prep<Nothing>
}

/** A crop as fractions (0..1) of the **oriented** picture, the way it looks after the EXIF rotation. */
data class CropRect(val left: Float, val top: Float, val right: Float, val bottom: Float)
