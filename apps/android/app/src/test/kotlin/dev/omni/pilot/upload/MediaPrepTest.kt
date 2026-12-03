package dev.omni.pilot.upload

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.net.Uri
import androidx.exifinterface.media.ExifInterface
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import kotlin.math.floor
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private const val INPUT_LIMIT = 52_428_800L
private const val BUFFER = 8192

/** Native graphics: Robolectric's legacy decoder accepts any bytes, so only the real decoder proves a decode. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35])
class MediaPrepTest {
    @get:Rule val tmp = TemporaryFolder()

    private val sources = HashMap<Uri, ByteArray>()
    private var counter = 0

    private fun source(bytes: ByteArray): Uri {
        val uri = Uri.parse("content://test/${counter++}")
        sources[uri] = bytes
        return uri
    }

    private fun prep(
        renderFirstPage: (File, Int) -> Bitmap? = { _, _ -> null },
        open: (Uri) -> InputStream? = { sources[it]?.inputStream() },
        dir: File = File(tmp.root, "media-prep"),
    ) = MediaPrep(open = open, dir = dir, renderFirstPage = renderFirstPage)

    private fun encode(bitmap: Bitmap, format: Bitmap.CompressFormat, quality: Int = 90): ByteArray =
        ByteArrayOutputStream().also { bitmap.compress(format, quality, it) }.toByteArray()

    /** A flat-colour JPEG of [w] x [h] carrying EXIF orientation [orientation] and a GPS position. */
    private fun jpegWithExif(w: Int, h: Int, orientation: Int): ByteArray {
        val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        bitmap.eraseColor(Color.rgb(200, 80, 40))
        val file = tmp.newFile()
        FileOutputStream(file).use { bitmap.compress(Bitmap.CompressFormat.JPEG, 90, it) }
        bitmap.recycle()
        ExifInterface(file.absolutePath).apply {
            setAttribute(ExifInterface.TAG_ORIENTATION, orientation.toString())
            setLatLong(32.0853, 34.7818)
            setAttribute(ExifInterface.TAG_XMP, "<x:xmpmeta xmlns:x=\"adobe:ns:meta/\"><note>synthetic</note></x:xmpmeta>")
            saveAttributes()
        }
        val fixture = ExifInterface(file.absolutePath)
        assertNotNull("the fixture must carry a GPS position", fixture.latLong)
        assertEquals(orientation, fixture.getAttributeInt(ExifInterface.TAG_ORIENTATION, 0))
        // A COM segment right after SOI.
        val saved = file.readBytes()
        val text = "synthetic comment".toByteArray()
        val com = byteArrayOf(0xff.toByte(), 0xfe.toByte(), 0, (text.size + 2).toByte()) + text
        return saved.copyOfRange(0, 2) + com + saved.copyOfRange(2, saved.size)
    }

    /** Fails with the marker list when [bytes] does not pass the server's scanner or holds APP1, APP13 or COM before the scan. */
    private fun assertClean(what: String, bytes: ByteArray) {
        val markers = jpegMarkersBeforeScan(bytes).joinToString(" ") { Integer.toHexString(it) }
        assertEquals("$what: markers before scan [$markers]", "ok", scanJpeg(bytes))
        val before = jpegMarkersBeforeScan(bytes)
        for (bad in listOf(0xe1, 0xed, 0xfe)) {
            assertFalse("$what: marker ${Integer.toHexString(bad)} in [$markers]", bad in before)
        }
        println("MARKERS $what: [$markers]")
    }

    @Test
    fun `a photo from a JPEG with EXIF GPS, XMP and a comment has no APP1, APP13 or COM before SOS`() = runBlocking {
        val bytes = jpegWithExif(4000, 3000, ExifInterface.ORIENTATION_ROTATE_90)
        assertNotEquals("the source must carry metadata", "ok", scanJpeg(bytes))
        val before = jpegMarkersBeforeScan(bytes)
        assertTrue("source needs APP1 and COM, was $before", 0xe1 in before && 0xfe in before)
        for (purpose in listOf(PhotoPurpose.StaffPhoto, PhotoPurpose.Gallery)) {
            val out = prep().photo(source(bytes), purpose).ok()
            assertClean("photo $purpose", out.file.readBytes())
        }
    }

    @Test
    fun `a photo has a small JPEG of at most 480 px and 262,144 bytes with no APP1, APP13 or COM`() = runBlocking {
        val bytes = jpegWithExif(4000, 3000, ExifInterface.ORIENTATION_ROTATE_90)
        val out = prep().photo(source(bytes), PhotoPurpose.StaffPhoto).ok()
        val small = out.small
        assertNotNull("the photo needs a small version", small)
        small!!
        assertEquals("image/jpeg", small.contentType)
        assertEquals(small.file.length(), small.byteSize)
        assertTrue(small.byteSize <= 262_144)
        val (w, h) = size(small.file)
        assertTrue("small was ${w}x$h", maxOf(w, h) <= 480 && maxOf(w, h) > 0)
        assertEquals(1500 to 2000, size(out.file))
        assertClean("small", small.file.readBytes())
    }

    @Test
    fun `discard deletes the small version too`() = runBlocking {
        val out = prep().photo(source(jpegWithExif(1200, 800, 1)), PhotoPurpose.Gallery).ok()
        val small = out.small!!
        assertTrue(small.file.exists())
        prep().discard(out)
        assertFalse(out.file.exists())
        assertFalse(small.file.exists())
    }

    @Test
    fun `an image certificate file and its preview have no APP1, APP13 or COM`() = runBlocking {
        val bytes = jpegWithExif(4000, 3000, ExifInterface.ORIENTATION_ROTATE_90)
        assertNotEquals("the source must carry metadata", "ok", scanJpeg(bytes))
        val cert = prep().certificateImage(source(bytes)).ok()
        assertEquals("image/jpeg", cert.file.contentType)
        assertClean("certificate file", cert.file.file.readBytes())
        assertClean("certificate preview", cert.preview.file.readBytes())
    }

    @Test
    fun `a PDF certificate preview has no APP1, APP13 or COM`() = runBlocking {
        val page = Bitmap.createBitmap(800, 1131, Bitmap.Config.ARGB_8888).also { it.eraseColor(Color.WHITE) }
        val cert = prep(renderFirstPage = { _, _ -> page }).certificatePdf(source("%PDF-1.4 fixture".toByteArray())).ok()
        assertClean("pdf preview", cert.preview.file.readBytes())
    }

    private fun size(file: File): Pair<Int, Int> {
        val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.absolutePath, options)
        return options.outWidth to options.outHeight
    }

    private fun <T> Prep<T>.ok(): T {
        assertTrue("expected Ok but was $this", this is Prep.Ok)
        return (this as Prep.Ok).value
    }

    private fun <T> Prep<T>.failure(): PrepFailure {
        assertTrue("expected Failed but was $this", this is Prep.Failed)
        return (this as Prep.Failed).reason
    }

    private fun leftovers(dir: File = File(tmp.root, "media-prep")): List<String> =
        dir.listFiles()?.map { it.name } ?: emptyList()

    // --- orientation, metadata ---------------------------------------------------------------------------------

    @Test
    fun `a rotated 4000x3000 photo becomes a 1500x2000 portrait without orientation or GPS tags`() = runBlocking {
        val uri = source(jpegWithExif(4000, 3000, ExifInterface.ORIENTATION_ROTATE_90))
        val out = prep().photo(uri, PhotoPurpose.StaffPhoto).ok()

        assertEquals(1500 to 2000, size(out.file))
        assertEquals("image/jpeg", out.contentType)
        assertEquals("staff_photo", out.purpose)
        assertEquals(out.file.length(), out.byteSize)
        assertTrue(out.byteSize <= 5_242_880)
        val exif = ExifInterface(out.file.absolutePath)
        assertEquals(0, exif.getAttributeInt(ExifInterface.TAG_ORIENTATION, 0))
        assertNull(exif.getAttribute(ExifInterface.TAG_GPS_LATITUDE))
        assertNull(exif.getAttribute(ExifInterface.TAG_GPS_LONGITUDE))
        assertNull(exif.latLong)
        // Only the prepared file and its small version stay; the bounded copy is gone.
        assertEquals(setOf(out.file.name, out.small!!.file.name), leftovers().toSet())
    }

    /**
     * A 3x2 picture whose top-left pixel is A, top-right B and bottom-left C: where each lands in the oriented picture
     * (x, y) and the oriented width and height. All eight EXIF values, none of whose rows repeats another.
     */
    private class Marker(
        val orientation: Int,
        val a: Pair<Int, Int>,
        val b: Pair<Int, Int>,
        val c: Pair<Int, Int>,
        val w: Int,
        val h: Int,
    )

    private val markers = listOf(
        Marker(1, 0 to 0, 2 to 0, 0 to 1, 3, 2),
        Marker(2, 2 to 0, 0 to 0, 2 to 1, 3, 2),
        Marker(3, 2 to 1, 0 to 1, 2 to 0, 3, 2),
        Marker(4, 0 to 1, 2 to 1, 0 to 0, 3, 2),
        Marker(5, 0 to 0, 0 to 2, 1 to 0, 2, 3),
        Marker(6, 1 to 0, 1 to 2, 0 to 0, 2, 3),
        Marker(7, 1 to 2, 1 to 0, 0 to 2, 2, 3),
        Marker(8, 0 to 2, 0 to 0, 1 to 2, 2, 3),
    )

    @Test
    fun `orientationMatrix puts a marker pixel where the EXIF spec says for all eight values`() {
        for (m in markers) {
            val points = floatArrayOf(0.5f, 0.5f, 2.5f, 0.5f, 0.5f, 1.5f)
            orientationMatrix(m.orientation, 3, 2).mapPoints(points)
            val got = points.map { floor(it).toInt() }
            assertEquals("A for ${m.orientation}", m.a, got[0] to got[1])
            assertEquals("B for ${m.orientation}", m.b, got[2] to got[3])
            assertEquals("C for ${m.orientation}", m.c, got[4] to got[5])
            // The whole source box lands in the oriented box (no negative offsets).
            val box = floatArrayOf(0f, 0f, 3f, 2f)
            orientationMatrix(m.orientation, 3, 2).mapPoints(box)
            assertEquals("box for ${m.orientation}", setOf(0f, m.w.toFloat()), setOf(box[0], box[2]))
            assertEquals("box for ${m.orientation}", setOf(0f, m.h.toFloat()), setOf(box[1], box[3]))
        }
    }

    private val red = Color.rgb(220, 30, 30)
    private val green = Color.rgb(30, 200, 30)
    private val blue = Color.rgb(30, 30, 220)
    private val yellow = Color.rgb(230, 220, 30)

    /** A JPEG of [w] x [h] with one colour per quadrant (top-left red, top-right green, bottom-left blue, bottom-right yellow). */
    private fun jpegQuadrants(w: Int, h: Int, orientation: Int): ByteArray {
        val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        for (x in 0 until w) for (y in 0 until h) {
            bitmap.setPixel(x, y, if (y < h / 2) (if (x < w / 2) red else green) else (if (x < w / 2) blue else yellow))
        }
        val file = tmp.newFile()
        FileOutputStream(file).use { bitmap.compress(Bitmap.CompressFormat.JPEG, 95, it) }
        bitmap.recycle()
        ExifInterface(file.absolutePath).apply {
            setAttribute(ExifInterface.TAG_ORIENTATION, orientation.toString())
            saveAttributes()
        }
        return file.readBytes()
    }

    private fun assertColour(message: String, expected: Int, actual: Int) {
        val distance = Math.abs(Color.red(expected) - Color.red(actual)) +
            Math.abs(Color.green(expected) - Color.green(actual)) +
            Math.abs(Color.blue(expected) - Color.blue(actual))
        assertTrue("$message: expected ${Integer.toHexString(expected)}, was ${Integer.toHexString(actual)}", distance < 90)
    }

    @Test
    fun `an orientation 6 photo comes out upright with its quadrants in the rotated places`() = runBlocking {
        // Stored 400x200 landscape; turned a quarter clockwise it is 200x400, so the stored bottom-left (blue) is at the
        // top left, the stored top-left (red) at the top right, the stored bottom-right (yellow) at the bottom left.
        val uri = source(jpegQuadrants(400, 200, ExifInterface.ORIENTATION_ROTATE_90))
        val out = prep().photo(uri, PhotoPurpose.StaffPhoto).ok()
        assertEquals(200 to 400, size(out.file))
        val image = BitmapFactory.decodeFile(out.file.absolutePath)
        assertColour("top left", blue, image.getPixel(50, 100))
        assertColour("top right", red, image.getPixel(150, 100))
        assertColour("bottom left", yellow, image.getPixel(50, 300))
        assertColour("bottom right", green, image.getPixel(150, 300))
    }

    @Test
    fun `an orientation 8 photo comes out upright with its quadrants in the rotated places`() = runBlocking {
        // A quarter turn the other way: stored top-right (green) is at the top left, stored top-left (red) at the bottom left.
        val uri = source(jpegQuadrants(400, 200, ExifInterface.ORIENTATION_ROTATE_270))
        val out = prep().photo(uri, PhotoPurpose.StaffPhoto).ok()
        assertEquals(200 to 400, size(out.file))
        val image = BitmapFactory.decodeFile(out.file.absolutePath)
        assertColour("top left", green, image.getPixel(50, 100))
        assertColour("top right", yellow, image.getPixel(150, 100))
        assertColour("bottom left", red, image.getPixel(50, 300))
        assertColour("bottom right", blue, image.getPixel(150, 300))
    }

    @Test
    fun `a crop is a fraction of the oriented picture, not of the stored one`() = runBlocking {
        val uri = source(jpegQuadrants(400, 200, ExifInterface.ORIENTATION_ROTATE_90))
        // Oriented 200x400: the top-right quarter is red, the bottom-left quarter is yellow.
        val topRight = prep().photo(uri, PhotoPurpose.Gallery, CropRect(0.5f, 0f, 1f, 0.5f)).ok()
        assertEquals(100 to 200, size(topRight.file))
        val topRightImage = BitmapFactory.decodeFile(topRight.file.absolutePath)
        assertColour("top right centre", red, topRightImage.getPixel(50, 100))
        assertColour("top right corner", red, topRightImage.getPixel(10, 10))
        assertColour("top right far corner", red, topRightImage.getPixel(90, 190))

        val bottomLeft = prep().photo(uri, PhotoPurpose.Gallery, CropRect(0f, 0.5f, 0.5f, 1f)).ok()
        assertEquals(100 to 200, size(bottomLeft.file))
        val bottomLeftImage = BitmapFactory.decodeFile(bottomLeft.file.absolutePath)
        assertColour("bottom left centre", yellow, bottomLeftImage.getPixel(50, 100))
        assertColour("bottom left corner", yellow, bottomLeftImage.getPixel(10, 10))
        assertColour("bottom left far corner", yellow, bottomLeftImage.getPixel(90, 190))
    }

    @Test
    fun `an unrotated photo cropped to its bottom-right quarter is the yellow quadrant`() = runBlocking {
        val uri = source(jpegQuadrants(400, 200, ExifInterface.ORIENTATION_NORMAL))
        val out = prep().photo(uri, PhotoPurpose.Gallery, CropRect(0.5f, 0.5f, 1f, 1f)).ok()
        assertEquals(200 to 100, size(out.file))
        val image = BitmapFactory.decodeFile(out.file.absolutePath)
        assertColour("centre", yellow, image.getPixel(100, 50))
        assertColour("corner", yellow, image.getPixel(10, 10))
        assertColour("far corner", yellow, image.getPixel(190, 90))
    }

    @Test
    fun `decoding is sampled on the whole picture and stays inside a pixel budget`() {
        fun pixels(w: Int, h: Int, s: Int) = ((w + s - 1) / s).toLong() * ((h + s - 1) / s)
        // The whole picture decides, so a 50 MP picture is read at a quarter size.
        assertEquals(4, decodeSampleSize(8160, 6120, 8160, 2000))
        // A tight crop of a 50 MP picture, a 200 MP picture and a huge flat one all stay within 16 megapixels.
        for ((w, h, kept) in listOf(Triple(8160, 6120, 2000), Triple(16000, 12500, 2000), Triple(40000, 12000, 3000))) {
            val s = decodeSampleSize(w, h, kept, 2000)
            assertTrue("${w}x$h kept $kept sampled by $s", pixels(w, h, s) <= 16_000_000L)
        }
        // A picture under the budget is not thinned more than its crop needs.
        assertEquals(1, decodeSampleSize(4000, 3000, 1000, 2000))
        assertEquals(2, decodeSampleSize(4000, 3000, 4000, 2000))
    }

    @Test
    fun `scaledSize keeps the shape and never enlarges`() {
        assertEquals(1500 to 2000, scaledSize(3000, 4000, 2000))
        assertEquals(3000 to 1500, scaledSize(5000, 2500, 3000))
        assertEquals(800 to 600, scaledSize(800, 600, 2000))
        assertEquals(2000 to 1, scaledSize(40000, 1, 2000))
    }

    // --- size and format ---------------------------------------------------------------------------------------

    @Test
    fun `a gallery picture cropped to its top-left quarter is 1500x1500`() = runBlocking {
        val bitmap = Bitmap.createBitmap(3000, 3000, Bitmap.Config.ARGB_8888)
        bitmap.eraseColor(Color.rgb(20, 120, 220))
        val uri = source(encode(bitmap, Bitmap.CompressFormat.JPEG))
        bitmap.recycle()
        val out = prep().photo(uri, PhotoPurpose.Gallery, CropRect(0f, 0f, 0.5f, 0.5f)).ok()
        assertEquals(1500 to 1500, size(out.file))
        assertEquals("branch_gallery", out.purpose)
    }

    @Test
    fun `a PNG with a transparent area comes out as a JPEG with white there`() = runBlocking {
        val bitmap = Bitmap.createBitmap(100, 100, Bitmap.Config.ARGB_8888)
        bitmap.eraseColor(Color.rgb(10, 10, 10))
        for (x in 0 until 50) for (y in 0 until 100) bitmap.setPixel(x, y, Color.TRANSPARENT)
        val uri = source(encode(bitmap, Bitmap.CompressFormat.PNG, 100))
        bitmap.recycle()
        val out = prep().photo(uri, PhotoPurpose.StaffBackground).ok()
        assertEquals("image/jpeg", out.contentType)
        val decoded = BitmapFactory.decodeFile(out.file.absolutePath)
        val pixel = decoded.getPixel(20, 50)
        assertTrue("expected white, was ${Integer.toHexString(pixel)}", Color.red(pixel) >= 245 && Color.green(pixel) >= 245 && Color.blue(pixel) >= 245)
        val dark = decoded.getPixel(80, 50)
        assertTrue(Color.red(dark) < 60)
    }

    private class CountingStream(private val total: Long) : InputStream() {
        var read = 0L
        override fun read(): Int = if (read >= total) -1 else { read++; 0 }
        override fun read(b: ByteArray, off: Int, len: Int): Int {
            if (read >= total) return -1
            val n = minOf(len.toLong(), total - read).toInt()
            java.util.Arrays.fill(b, off, off + n, 0)
            read += n
            return n
        }
    }

    @Test
    fun `a 60 MiB stream is refused while copying`() = runBlocking {
        val stream = CountingStream(60L * 1024 * 1024)
        val result = prep(open = { stream }).photo(Uri.parse("content://test/big"), PhotoPurpose.StaffPhoto)
        assertEquals(PrepFailure.TooLarge, result.failure())
        assertTrue("read ${stream.read}", stream.read <= INPUT_LIMIT + BUFFER)
        assertEquals(emptyList<String>(), leftovers())
    }

    @Test
    fun `random bytes are unreadable and leave no file`() = runBlocking {
        val bytes = ByteArray(5000).also { java.util.Random(3).nextBytes(it) }
        assertEquals(PrepFailure.Unreadable, prep().photo(source(bytes), PhotoPurpose.StaffPhoto).failure())
        assertEquals(emptyList<String>(), leftovers())
    }

    @Test
    fun `a source that cannot be opened is unreadable`() = runBlocking {
        val missing = prep(open = { null }).photo(Uri.parse("content://test/none"), PhotoPurpose.StaffPhoto)
        assertEquals(PrepFailure.Unreadable, missing.failure())
        val broken = prep(open = { throw java.io.IOException("gone") }).photo(Uri.parse("content://test/x"), PhotoPurpose.Gallery)
        assertEquals(PrepFailure.Unreadable, broken.failure())
    }

    // --- certificates ------------------------------------------------------------------------------------------

    @Test
    fun `an image certificate gives a 3000 wide file and an 800 wide preview within their caps`() = runBlocking {
        val bitmap = Bitmap.createBitmap(5000, 2500, Bitmap.Config.ARGB_8888)
        bitmap.eraseColor(Color.rgb(240, 230, 120))
        val uri = source(encode(bitmap, Bitmap.CompressFormat.JPEG))
        bitmap.recycle()
        val cert = prep().certificateImage(uri).ok()
        assertEquals(3000 to 1500, size(cert.file.file))
        assertEquals(800 to 400, size(cert.preview.file))
        assertEquals("image/jpeg", cert.file.contentType)
        assertEquals("image/jpeg", cert.preview.contentType)
        assertEquals("certificate_file", cert.file.purpose)
        assertEquals("certificate_preview", cert.preview.purpose)
        assertTrue(cert.file.byteSize <= 10_485_760)
        assertTrue(cert.preview.byteSize <= 1_048_576)
        assertEquals(setOf(cert.file.file.name, cert.preview.file.name), leftovers().toSet())
    }

    @Test
    fun `a PDF that cannot be rendered is unreadable and the copy is deleted`() = runBlocking {
        val uri = source("%PDF-1.4 not really".toByteArray())
        val result = prep(renderFirstPage = { _, _ -> throw IllegalStateException("password") }).certificatePdf(uri)
        assertEquals(PrepFailure.PdfUnreadable, result.failure())
        assertEquals(emptyList<String>(), leftovers())

        val nullPage = prep(renderFirstPage = { _, _ -> null }).certificatePdf(uri)
        assertEquals(PrepFailure.PdfUnreadable, nullPage.failure())
        assertEquals(emptyList<String>(), leftovers())
    }

    @Test
    fun `a PDF keeps its bytes and gets a JPEG preview of its first page`() = runBlocking {
        val pdf = "%PDF-1.4 fixture".toByteArray()
        var rendered: Pair<Long, Int>? = null
        val page = Bitmap.createBitmap(800, 1131, Bitmap.Config.ARGB_8888).also { it.eraseColor(Color.WHITE) }
        val cert = prep(renderFirstPage = { file, width -> rendered = file.length() to width; page })
            .certificatePdf(source(pdf)).ok()
        assertEquals(pdf.size.toLong() to 800, rendered)
        assertEquals("application/pdf", cert.file.contentType)
        assertEquals("certificate_file", cert.file.purpose)
        assertEquals(pdf.size.toLong(), cert.file.byteSize)
        assertEquals(800 to 1131, size(cert.preview.file))
        assertEquals("image/jpeg", cert.preview.contentType)
        assertEquals("certificate_preview", cert.preview.purpose)
        assertTrue(cert.preview.byteSize <= 1_048_576)
    }

    @Test
    fun `a PDF over 10 MiB is refused while copying`() = runBlocking {
        val stream = CountingStream(11L * 1024 * 1024)
        val result = prep(open = { stream }).certificatePdf(Uri.parse("content://test/pdf"))
        assertEquals(PrepFailure.TooLarge, result.failure())
        assertTrue(stream.read <= 10_485_760L + BUFFER)
        assertEquals(emptyList<String>(), leftovers())
    }

    // --- previews, thumbnails, discard -------------------------------------------------------------------------

    @Test
    fun `cropPreview is oriented and bounded, and thumbnail shrinks a prepared file`() = runBlocking {
        val uri = source(jpegWithExif(4000, 3000, ExifInterface.ORIENTATION_ROTATE_90))
        val preview = prep().cropPreview(uri, 1600)
        assertNotNull(preview)
        assertTrue("portrait expected, was ${preview!!.width}x${preview.height}", preview.height > preview.width)
        assertEquals(1600, maxOf(preview.width, preview.height))
        assertEquals(emptyList<String>(), leftovers())

        val prepared = prep().photo(uri, PhotoPurpose.StaffPhoto).ok()
        val thumb = prep().thumbnail(prepared, 200)
        assertNotNull(thumb)
        assertTrue(maxOf(thumb!!.width, thumb.height) <= 200)
        assertTrue(thumb.height > thumb.width)
    }

    @Test
    fun `discard deletes the prepared files`() = runBlocking {
        val uri = source(jpegWithExif(400, 300, ExifInterface.ORIENTATION_NORMAL))
        val out = prep().photo(uri, PhotoPurpose.StaffPhoto).ok()
        assertTrue(out.file.exists())
        prep().discard(out)
        assertFalse(out.file.exists())
    }

    // --- cleanup -----------------------------------------------------------------------------------------------

    @Test
    fun `sweepMediaTemp removes old captures and media-prep files and keeps fresh captures and other folders`() {
        val cache = tmp.newFolder("cache")
        val old = listOf("captures/a.jpg", "captures/b.jpg", "media-prep/c.jpg", "media-prep/d.pdf")
        val stale = System.currentTimeMillis() - 2 * 3_600_000L
        old.forEach { File(cache, it).apply { parentFile!!.mkdirs(); writeText("x"); setLastModified(stale) } }
        // A capture the camera app may still be writing, or one a restored screen still points at.
        val fresh = File(cache, "captures/fresh.jpg").apply { writeText("x") }
        val other = File(cache, "pdf-view/e.pdf").apply { parentFile!!.mkdirs(); writeText("x") }

        sweepMediaTemp(cache)

        old.forEach { assertFalse(it, File(cache, it).exists()) }
        assertTrue("a capture younger than an hour must survive", fresh.exists())
        assertTrue(other.exists())
        sweepMediaTemp(File(cache, "nothing-here"))
    }

    // The sweep runs on its own thread at app start while a pick or a capture may be adding or deleting files in the same
    // folders: a file that goes between the listing and the delete is simply gone, never an error.
    @Test
    fun `sweepMediaTemp never throws when a file goes while it sweeps`() {
        val dir = File(tmp.newFolder("cache"), "media-prep").apply { mkdirs() }
        val file = File(dir, "x.jpg")
        val stop = java.util.concurrent.atomic.AtomicBoolean(false)
        val churn = Thread { while (!stop.get()) { file.writeText("x"); file.delete() } }.apply { isDaemon = true; start() }
        var thrown: Throwable? = null
        val until = System.nanoTime() + 1_500_000_000L
        try {
            while (thrown == null && System.nanoTime() < until) {
                try {
                    sweepMediaTemp(dir.parentFile!!)
                } catch (t: Throwable) {
                    thrown = t
                }
            }
        } finally {
            stop.set(true)
            churn.join(5_000)
        }
        assertNull("the sweep threw $thrown", thrown)
    }

    // A capture subfolder another thread removes between the sweep's look at it and its walk: Kotlin's deleteRecursively
    // asserts the root is still a directory when the walk starts. The double says "directory" for its first `trueFor` asks
    // and "gone" after, so whichever ask the walk makes first falls on the change, whatever the stdlib's number of asks.
    @Test
    fun `removeMediaTemp never throws when a folder goes while it is removed`() {
        for (trueFor in 0..6) {
            val real = File(tmp.newFolder("cache$trueFor"), "gone-dir")
            val asks = java.util.concurrent.atomic.AtomicInteger(0)
            val vanishing = object : File(real.path) {
                override fun isDirectory(): Boolean = asks.incrementAndGet() <= trueFor
            }
            try {
                removeMediaTemp(vanishing)
            } catch (t: Throwable) {
                throw AssertionError("a folder that went after $trueFor asks threw $t", t)
            }
        }
    }

    @Test
    fun `removeMediaTemp removes a folder with nested folders and files`() {
        val root = File(tmp.newFolder("cache"), "captures/shot").apply { mkdirs() }
        File(root, "a.jpg").writeText("x")
        File(root, "inner/deeper").mkdirs()
        File(root, "inner/deeper/b.jpg").writeText("x")

        removeMediaTemp(root)

        assertFalse(root.exists())
    }

    @Test fun `stageBytes writes a copy of the bytes into the folder and leaves the caller to delete it`() = runBlocking {
        val bytes = encode(Bitmap.createBitmap(8, 8, Bitmap.Config.ARGB_8888), Bitmap.CompressFormat.JPEG)
        val staged = prep().stageBytes(bytes)
        val file = (staged as Prep.Ok).value
        assertTrue(file.exists())
        assertEquals(File(tmp.root, "media-prep"), file.parentFile)
        assertEquals(bytes.toList(), file.readBytes().toList())
        file.delete()
        assertTrue(File(tmp.root, "media-prep").listFiles().orEmpty().isEmpty())
    }

    @Test fun `stageBytes refuses empty bytes and leaves no file`() = runBlocking {
        assertEquals(Prep.Failed(PrepFailure.Unreadable), prep().stageBytes(ByteArray(0)))
        assertTrue(File(tmp.root, "media-prep").listFiles().orEmpty().isEmpty())
    }
}
