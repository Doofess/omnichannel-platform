package dev.omni.pilot.media

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.material3.Text
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import java.util.concurrent.atomic.AtomicInteger
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class RemoteImageTest {
    @get:Rule val rule = createComposeRule()

    @Test
    fun `a failing url reports expiry once per media id and url`() {
        val client = OkHttpClient.Builder().addInterceptor(Interceptor { chain ->
            Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1).code(403).message("m")
                .body("".toResponseBody("text/plain".toMediaType())).build()
        }).build()
        val expired = AtomicInteger()
        var url by mutableStateOf("https://x/a")
        var tick by mutableStateOf(0)
        rule.setContent {
            CompositionLocalProvider(LocalRemoteImages provides RemoteImages(client)) {
                // Reading `tick` makes the content recompose without changing the pair.
                if (tick >= 0) {
                    RemoteImage("m1", url, null, Modifier, 64, onExpired = { expired.incrementAndGet() })
                }
            }
        }
        rule.waitUntil(5_000) { expired.get() == 1 }
        rule.runOnIdle { tick = 1 }
        rule.waitForIdle()
        rule.runOnIdle { tick = 2 }
        rule.waitForIdle()
        Thread.sleep(300)
        rule.waitForIdle()
        assertEquals(1, expired.get())
        rule.runOnIdle {
            url = "https://x/b"
            Snapshot.sendApplyNotifications()
        }
        rule.waitUntil(5_000) { expired.get() == 2 }
        Thread.sleep(300)
        rule.waitForIdle()
        assertEquals(2, expired.get())
    }

    @Test
    fun `a 132 px avatar loads small_url, an 800 px background loads url, no small_url falls back to url`() {
        val seen = java.util.Collections.synchronizedList(ArrayList<String>())
        val client = OkHttpClient.Builder().addInterceptor(Interceptor { chain ->
            seen.add(chain.request().url.toString())
            Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1).code(403).message("m")
                .body("".toResponseBody("text/plain".toMediaType())).build()
        }).build()
        rule.setContent {
            CompositionLocalProvider(LocalRemoteImages provides RemoteImages(client)) {
                RemoteImage("a", "https://x/a-full", null, Modifier, 132, smallUrl = "https://x/a-small")
                RemoteImage("b", "https://x/b-full", null, Modifier, 800, smallUrl = "https://x/b-small")
                RemoteImage("c", "https://x/c-full", null, Modifier, 132)
                RemoteImage("d", "https://x/d-full", null, Modifier, 360, smallUrl = "https://x/d-small")
                RemoteImage("e", "https://x/e-full", null, Modifier, 361, smallUrl = "https://x/e-small")
            }
        }
        rule.waitUntil(5_000) { seen.size == 5 }
        assertEquals(
            setOf("https://x/a-small", "https://x/b-full", "https://x/c-full", "https://x/d-small", "https://x/e-full"),
            seen.toSet(),
        )
    }

    private fun serving(codeFor: (String) -> Int) = OkHttpClient.Builder().addInterceptor(Interceptor { chain ->
        val code = codeFor(chain.request().url.toString())
        Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1).code(code).message("m")
            .body(ByteArray(if (code == 200) 64 else 0).toResponseBody("image/png".toMediaType())).build()
    }).build()

    @Test
    fun `a failed load shows the failure slot, not the fallback`() {
        val expired = AtomicInteger()
        rule.setContent {
            CompositionLocalProvider(LocalRemoteImages provides RemoteImages(serving { 403 })) {
                RemoteImage(
                    "m1", "https://x/a", null, Modifier, 64,
                    fallback = { Text("loading", Modifier.testTag("fallback")) },
                    failure = { Text("failed", Modifier.testTag("failure")) },
                    onExpired = { expired.incrementAndGet() },
                )
            }
        }
        rule.waitUntil(5_000) { expired.get() == 1 }
        rule.onNodeWithTag("failure").assertIsDisplayed()
        rule.onNodeWithTag("fallback").assertDoesNotExist()
        assertEquals(1, expired.get())
    }

    @Test
    fun `a new url after a failure loads again`() {
        var url by mutableStateOf("https://x/a")
        rule.setContent {
            CompositionLocalProvider(LocalRemoteImages provides RemoteImages(serving { if (it.endsWith("/a")) 403 else 200 })) {
                RemoteImage(
                    "m1", url, null, Modifier.testTag("pic"), 64,
                    fallback = { Text("loading", Modifier.testTag("fallback")) },
                    failure = { Text("failed", Modifier.testTag("failure")) },
                )
            }
        }
        rule.waitUntil(5_000) { rule.onAllNodesWithTag("failure").fetchSemanticsNodes().isNotEmpty() }
        rule.runOnIdle {
            url = "https://x/b"
            Snapshot.sendApplyNotifications()
        }
        rule.waitUntil(5_000) { rule.onAllNodesWithTag("pic").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("failure").assertDoesNotExist()
    }
}
