package dev.omni.pilot.media

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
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
}
