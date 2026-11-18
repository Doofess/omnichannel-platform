package dev.omni.pilot.onboarding

import dev.omni.pilot.auth.BranchName
import dev.omni.pilot.auth.shownIn
import dev.omni.pilot.branch.BranchFixtures
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class RememberedBranchTest {
    @Test fun `the public branch gives both names`() = runBlocking {
        val fake = FakeApi()
        fake.on("GET", "/public/branches/b1", Answer.ok(BranchFixtures.json("Test Branch")))
        val answer = ApiRememberedBranchSource(fake.api).fetch("b1")
        assertEquals(BranchAnswer.Found(BranchName("סניף", "Test Branch")), answer)
    }

    @Test fun `the names are kept trimmed, as on Windows`() = runBlocking {
        val fake = FakeApi()
        fake.on("GET", "/public/branches/b1", Answer.ok(BranchFixtures.json("  Test Branch ")))
        val answer = ApiRememberedBranchSource(fake.api).fetch("b1")
        assertEquals(BranchAnswer.Found(BranchName("סניף", "Test Branch")), answer)
    }

    @Test fun `a 500 gives Failed`() = runBlocking {
        val fake = FakeApi()
        fake.on("GET", "/public/branches/b1", Answer.problem(500, "INTERNAL"))
        assertEquals(BranchAnswer.Failed, ApiRememberedBranchSource(fake.api).fetch("b1"))
        fake.on("GET", "/public/branches/b1", Answer.NetworkFailure)
        assertEquals(BranchAnswer.Failed, ApiRememberedBranchSource(fake.api).fetch("b1"))
    }

    @Test fun `the name shows in the screen language with a fallback`() {
        assertEquals("סניף", BranchName("סניף", "Branch").shownIn(Lang.he))
        assertEquals("Branch", BranchName("סניף", "Branch").shownIn(Lang.en))
        assertEquals("Branch", BranchName(" ", "Branch").shownIn(Lang.he))
        assertEquals("סניף", BranchName("סניף", "").shownIn(Lang.en))
        assertNull(BranchName("", " ").shownIn(Lang.he))
    }
}
