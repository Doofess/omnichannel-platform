package dev.omni.pilot.testing

import androidx.core.content.FileProvider
import org.junit.rules.ExternalResource

/**
 * Empties androidx.core's `FileProvider.sCache` before each test.
 *
 * `FileProvider` keeps the path strategy it built for an authority in a private static map, and Robolectric gives every
 * test a new cache folder, so the first test's folder stays in that map for the rest of the JVM: a later test that asks
 * for a Uri gets "Failed to find configured root that contains /tmp/robolectric-<test>/...". Which test runs first
 * decides who fails, so every test that reaches the real provider takes this rule instead of relying on test order.
 */
class FreshFileProviderCache : ExternalResource() {
    override fun before() {
        clearStaticCache(FileProvider::class.java, "sCache")
    }
}

/**
 * Clears the static map named [field] on [owner]. It fails the test when the field is gone or is not a map, so an
 * androidx upgrade that renames the cache shows up here and not as test-order failures somewhere else.
 */
internal fun clearStaticCache(owner: Class<*>, field: String) {
    val cache = try {
        owner.getDeclaredField(field).also { it.isAccessible = true }.get(null)
    } catch (e: ReflectiveOperationException) {
        throw AssertionError("${owner.name}.$field is gone: find where this androidx version keeps its path-strategy cache and clear that", e)
    }
    val map = cache as? MutableMap<*, *> ?: throw AssertionError("${owner.name}.$field is no longer a map (${cache?.javaClass?.name}): clear whatever it is now")
    map.clear()
}
