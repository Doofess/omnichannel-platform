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
            saveAttributes()
        }
        val fixture = ExifInterface(file.absolutePath)
        assertNotNull("the fixture must carry a GPS position", fixture.latLong)
        assertEquals(orientation, fixture.getAttributeInt(ExifInterface.TAG_ORIENTATION, 0))
        return file.readBytes()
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
        // Only the prepared file stays; the bounded copy is gone.
        assertEquals(listOf(out.file.name), leftovers())
    }

    /** (orientation, red pixel, blue pixel, oriented width, oriented height) for a 2x1 picture, red then blue. */
    private val markers = listOf(
        listOf(1, 0, 0, 1, 0, 2, 1),
        listOf(2, 1, 0, 0, 0, 2, 1),
        listOf(3, 1, 0, 0, 0, 2, 1),
        listOf(4, 0, 0, 1, 0, 2, 1),
        listOf(5, 0, 0, 0, 1, 1, 2),
        listOf(6, 0, 0, 0, 1, 1, 2),
        listOf(7, 0, 1, 0, 0, 1, 2),
        listOf(8, 0, 1, 0, 0, 1, 2),
    )

    @Test
    fun `orientationMatrix puts a marker pixel where the EXIF spec says for all eight values`() {
        for (case in markers) {
            val (orientation, redX, redY, blueX, blueY, w, h) = case
            val points = floatArrayOf(0.5f, 0.5f, 1.5f, 0.5f)
            orientationMatrix(orientation, 2, 1).mapPoints(points)
            val got = points.map { floor(it).toInt() }
            assertEquals("red x for $orientation", redX, got[0])
            assertEquals("red y for $orientation", redY, got[1])
            assertEquals("blue x for $orientation", blueX, got[2])
            assertEquals("blue y for $orientation", blueY, got[3])
            // The whole source box lands in the oriented box (no negative offsets).
            val box = floatArrayOf(0f, 0f, 2f, 1f)
            orientationMatrix(orientation, 2, 1).mapPoints(box)
            assertEquals("box for $orientation", setOf(0f, w.toFloat()), setOf(box[0], box[2]))
            assertEquals("box for $orientation", setOf(0f, h.toFloat()), setOf(box[1], box[3]))
        }
    }

    private operator fun <T> List<T>.component6() = this[5]
    private operator fun <T> List<T>.component7() = this[6]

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
    fun `sweepMediaTemp empties captures and media-prep and leaves other cache folders`() {
        val cache = tmp.newFolder("cache")
        val files = listOf("captures/a.jpg", "captures/b.jpg", "media-prep/c.jpg", "media-prep/d.pdf")
        files.forEach { File(cache, it).apply { parentFile!!.mkdirs(); writeText("x") } }
        val other = File(cache, "pdf-view/e.pdf").apply { parentFile!!.mkdirs(); writeText("x") }

        sweepMediaTemp(cache)

        files.forEach { assertFalse(it, File(cache, it).exists()) }
        assertTrue(other.exists())
        sweepMediaTemp(File(cache, "nothing-here"))
    }
}
