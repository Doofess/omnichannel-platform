package dev.omni.pilot.ui.theme

import dev.omni.pilot.api.model.Me
import dev.omni.pilot.testing.meJson
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Test

class BrandTest {
    private fun me(json: String): Me = Json { ignoreUnknownKeys = true }.decodeFromString(Me.serializer(), json)

    @Test fun `no me is GymBro`() {
        assertEquals(Brand.gymbro, brandFor(null, "b1"))
    }

    @Test fun `a me with no role at the branch is GymBro`() {
        assertEquals(Brand.gymbro, brandFor(me(meJson(admission = "pending")), "b1"))
    }

    @Test fun `a role at another branch only is Golds, because any listed branch counts (D452)`() {
        assertEquals(Brand.golds, brandFor(me(meJson(admission = "admitted", branch = "b2")), "b1"))
    }

    @Test fun `a listed branch the person is signed out of still counts`() {
        assertEquals(Brand.golds, brandFor(me(meJson(admission = "admitted", signedOut = true)), "b1"))
    }

    @Test fun `a role at the branch is Golds`() {
        assertEquals(Brand.golds, brandFor(me(meJson(admission = "admitted")), "b1"))
        assertEquals(Brand.golds, brandFor(me(meJson(admission = null, staff = listOf("trainer"))), "b1"))
    }
}
