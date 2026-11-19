package dev.omni.pilot

import android.content.Context
import android.graphics.drawable.AdaptiveIconDrawable
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class LauncherIconTest {
    private val context: Context = ApplicationProvider.getApplicationContext()

    private fun adaptive(id: Int): AdaptiveIconDrawable {
        val icon = context.getDrawable(id)
        assertTrue("icon $id is adaptive", icon is AdaptiveIconDrawable)
        return icon as AdaptiveIconDrawable
    }

    @Test fun `the launcher icon is adaptive with a monochrome layer`() {
        assertNotNull(adaptive(R.mipmap.ic_launcher).monochrome)
    }

    @Test fun `the round icon is the same adaptive icon`() {
        assertNotNull(adaptive(R.mipmap.ic_launcher_round).monochrome)
    }
}
