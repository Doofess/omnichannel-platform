package dev.omni.pilot.upload

/** The frame the crop screen offers. [aspect] is width over height; Wide is the phone hero, full width by 160 dp (plan 37b ruling 6). */
enum class CropShape(val aspect: Float) {
    Square(1f),
    Wide(12f / 5f),
}

val PhotoPurpose.cropShape: CropShape
    get() = when (this) {
        PhotoPurpose.StaffPhoto, PhotoPurpose.Gallery, PhotoPurpose.MemberPhoto -> CropShape.Square
        PhotoPurpose.StaffBackground, PhotoPurpose.BranchBackground -> CropShape.Wide
    }

const val MAX_CROP_ZOOM = 8f

/**
 * The crop rectangle, as fractions of the oriented picture, for a frame of [aspect] (width over height).
 * Zoom 1 is the largest such frame that fits inside the picture; zoom is clamped to 1..8. The centre is in fractions
 * too and is clamped so the rectangle stays inside the picture. Picture coordinates, never mirrored by layout direction.
 */
fun cropFor(imageW: Int, imageH: Int, aspect: Float, zoom: Float, centerX: Float, centerY: Float): CropRect {
    val imageAspect = imageW.toFloat() / imageH.toFloat()
    val fullW = if (aspect <= imageAspect) aspect / imageAspect else 1f
    val fullH = if (aspect <= imageAspect) 1f else imageAspect / aspect
    val z = zoom.coerceIn(1f, MAX_CROP_ZOOM)
    val w = fullW / z
    val h = fullH / z
    val left = (centerX - w / 2f).coerceIn(0f, 1f - w)
    val top = (centerY - h / 2f).coerceIn(0f, 1f - h)
    return CropRect(left, top, left + w, top + h)
}
