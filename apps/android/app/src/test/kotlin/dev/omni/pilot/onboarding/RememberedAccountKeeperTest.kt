package dev.omni.pilot.onboarding

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.FormOfAddress
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.auth.InMemoryRememberedAccountStore
import dev.omni.pilot.auth.RememberedAccount
import dev.omni.pilot.auth.RememberedAccountStore
import dev.omni.pilot.auth.BranchName
import dev.omni.pilot.gate.GateRoute
import dev.omni.pilot.gate.GateState
import dev.omni.pilot.testing.meJson
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class RememberedAccountKeeperTest {
    private class FakePhotos(var answer: () -> PhotoAnswer = { PhotoAnswer.None }) : RememberedPhotoSource {
        var calls = 0
        var roles = mutableListOf<ActingRole>()
        val branchesAsked = mutableListOf<String>()
        var gate: CompletableDeferred<Unit>? = null

        override suspend fun fetch(branchId: String, role: ActingRole): PhotoAnswer {
            calls++
            roles += role
            branchesAsked += branchId
            gate?.await()
            return answer()
        }
    }

    private class FakeBranches(var answer: suspend () -> BranchAnswer = { BranchAnswer.Found(BranchName("סניף", "Branch")) }) : RememberedBranchSource {
        var calls = 0
        val asked = mutableListOf<String>()
        val names = mutableMapOf<String, BranchName>()
        override suspend fun fetch(branchId: String): BranchAnswer {
            calls++
            asked += branchId
            names[branchId]?.let { return BranchAnswer.Found(it) }
            return answer()
        }
    }

    private fun me(
        account: String = "a1",
        phone: String? = "+972509700001",
        staff: List<String> = listOf("manager"),
        staffId: String? = "s1",
        staffName: String? = "Dana",
        memberName: String? = null,
        form: String? = null,
        /** A second branch entry, as JSON, put in front of the first. */
        extraBranch: String? = null,
    ): Me {
        var json = meJson(staff = staff, staffId = staffId, staffName = staffName, memberName = memberName, form = form)
            .replace("\"account_id\":\"a1\"", "\"account_id\":\"$account\"")
        if (extraBranch != null) json = json.replace("\"branches\":[", "\"branches\":[$extraBranch,")
        json = if (phone == null) json.replace("\"verified_phone_e164\":\"+972501234567\",", "") else json.replace("+972501234567", phone)
        return OmniJson.json.decodeFromString(Me.serializer(), json)
    }

    private fun state(me: Me?, branchId: String? = null) =
        GateState(if (me == null) GateRoute.PhoneSignIn else GateRoute.Home, me, loading = false, branchId = branchId)

    private class Rig(
        val gate: MutableStateFlow<GateState>, val store: InMemoryRememberedAccountStore, val photos: FakePhotos, val branches: FakeBranches,
        val roleChanges: MutableStateFlow<ActingRole?>,
    )

    private fun kotlinx.coroutines.test.TestScope.rig(
        photos: FakePhotos = FakePhotos(),
        branches: FakeBranches = FakeBranches(),
        stored: ActingRole? = null,
        sessionEnded: () -> Boolean = { false },
        storedRole: suspend () -> ActingRole? = { stored },
        roleAt: (suspend (String, String) -> ActingRole?)? = null,
    ): Rig {
        val gate = MutableStateFlow(state(null))
        val store = InMemoryRememberedAccountStore()
        val roleChanges = MutableStateFlow<ActingRole?>(null)
        RememberedAccountKeeper(
            gate, store, photos, branches, roleAt ?: { _, _ -> storedRole() }, { it.branchId ?: "b1" }, backgroundScope, sessionEnded, roleChanges,
        ).also {
            it.start()
            it.start()
        }
        return Rig(gate, store, photos, branches, roleChanges)
    }

    @Test fun meWithVerifiedPhoneIsRemembered() = runTest(UnconfinedTestDispatcher()) {
        val r = rig(stored = ActingRole.manager)
        r.gate.value = state(me())
        val a = r.store.account.value!!
        assertEquals("a1", a.accountId)
        assertEquals("+972509700001", a.phoneE164)
        assertEquals("Dana", a.name)
    }

    @Test fun answerWhileTheSessionHasEndedRemembersNothingAndFetchesNoPhoto() = runTest(UnconfinedTestDispatcher()) {
        var ended = true
        val photos = FakePhotos { PhotoAnswer.Found(byteArrayOf(9, 8)) }
        val r = rig(photos, sessionEnded = { ended })
        r.gate.value = state(me())
        assertNull(r.store.account.value)
        assertEquals(0, photos.calls)
        ended = false
        r.gate.value = state(me(staffName = "Dana Levi"))
        assertEquals("a1", r.store.account.value!!.accountId)
        assertEquals(1, photos.calls)
    }

    @Test fun meWithoutVerifiedPhoneChangesNothing() = runTest(UnconfinedTestDispatcher()) {
        val r = rig()
        r.gate.value = state(me())
        r.gate.value = state(me(account = "a2", phone = null))
        assertEquals("a1", r.store.account.value!!.accountId)
        val fresh = rig()
        fresh.gate.value = state(me(phone = null))
        assertNull(fresh.store.account.value)
    }

    @Test fun signedOutStateKeepsTheEntry() = runTest(UnconfinedTestDispatcher()) {
        val r = rig()
        r.gate.value = state(me())
        r.gate.value = state(null)
        assertEquals("a1", r.store.account.value!!.accountId)
    }

    @Test fun staffPhotoFetchedOncePerAccount() = runTest(UnconfinedTestDispatcher()) {
        val photos = FakePhotos { PhotoAnswer.Found(byteArrayOf(9, 8)) }
        val r = rig(photos)
        r.gate.value = state(me())
        r.gate.value = state(me(staffName = "Dana Levi"))
        assertEquals(1, photos.calls)
        assertEquals(listOf(ActingRole.manager), photos.roles)
        assertArrayEquals(byteArrayOf(9, 8), r.store.account.value!!.photo)
        assertEquals("Dana Levi", r.store.account.value!!.name)
    }

    @Test fun memberGetsNoFetch() = runTest(UnconfinedTestDispatcher()) {
        val photos = FakePhotos { PhotoAnswer.Found(byteArrayOf(1)) }
        val r = rig(photos)
        r.gate.value = state(me(staff = emptyList(), staffId = null, staffName = null, memberName = "Eli"))
        assertEquals(0, photos.calls)
        assertEquals("Eli", r.store.account.value!!.name)
        assertNull(r.store.account.value!!.photo)
    }

    @Test fun noneRemovesTheStoredPhoto() = runTest(UnconfinedTestDispatcher()) {
        val photos = FakePhotos { PhotoAnswer.None }
        val r = rig(photos)
        r.store.remember("a1", "+972509700001", "Dana")
        r.store.setPhoto("a1", byteArrayOf(5))
        r.gate.value = state(me())
        assertNull(r.store.account.value!!.photo)
    }

    @Test fun failedKeepsTheStoredPhoto() = runTest(UnconfinedTestDispatcher()) {
        val photos = FakePhotos { PhotoAnswer.Failed }
        val r = rig(photos)
        r.store.remember("a1", "+972509700001", "Dana")
        r.store.setPhoto("a1", byteArrayOf(5))
        r.gate.value = state(me())
        assertEquals(1, photos.calls)
        assertArrayEquals(byteArrayOf(5), r.store.account.value!!.photo)
    }

    @Test fun lateAnswerForPreviousAccountIsDropped() = runTest(UnconfinedTestDispatcher()) {
        val photos = FakePhotos { PhotoAnswer.Found(byteArrayOf(7, 7)) }
        photos.gate = CompletableDeferred()
        val r = rig(photos)
        r.gate.value = state(me(account = "a1"))
        assertEquals(1, photos.calls)
        // B signs in (a member, so no fetch of its own) while A's download is still running.
        r.gate.value = state(me(account = "a2", phone = "+972509700002", staff = emptyList(), staffId = null, staffName = null, memberName = "Eli"))
        photos.gate!!.complete(Unit)
        val now: RememberedAccount = r.store.account.value!!
        assertEquals("a2", now.accountId)
        assertNull(now.photo)
    }

    @Test fun anAccountThatReturnsAfterAnotherFetchesItsPhotoAgain() = runTest(UnconfinedTestDispatcher()) {
        val photos = FakePhotos { PhotoAnswer.Found(byteArrayOf(4, 4)) }
        val r = rig(photos)
        r.gate.value = state(me(account = "a1"))
        assertEquals(1, photos.calls)
        r.gate.value = state(me(account = "a2", phone = "+972509700002", staff = emptyList(), staffId = null, staffName = null, memberName = "Eli"))
        assertNull(r.store.account.value!!.photo)
        r.gate.value = state(me(account = "a1"))
        assertEquals(2, photos.calls)
        assertArrayEquals(byteArrayOf(4, 4), r.store.account.value!!.photo)
    }

    @Test fun anAccountThatReturnsAfterForgettingFetchesItsPhotoAgain() = runTest(UnconfinedTestDispatcher()) {
        val photos = FakePhotos { PhotoAnswer.Found(byteArrayOf(4, 4)) }
        val r = rig(photos)
        r.gate.value = state(me())
        r.store.forget()
        r.gate.value = state(null)
        r.gate.value = state(me())
        assertEquals(2, photos.calls)
        assertArrayEquals(byteArrayOf(4, 4), r.store.account.value!!.photo)
    }

    @Test fun aFailedPhotoFetchIsTriedAgainOnTheNextAnswer() = runTest(UnconfinedTestDispatcher()) {
        var n = 0
        val photos = FakePhotos { if (n++ == 0) PhotoAnswer.Failed else PhotoAnswer.Found(byteArrayOf(3, 3)) }
        val r = rig(photos)
        r.gate.value = state(me())
        assertEquals(1, photos.calls)
        assertNull(r.store.account.value!!.photo)
        r.gate.value = state(me(staffName = "Dana Levi"))
        assertEquals(2, photos.calls)
        assertArrayEquals(byteArrayOf(3, 3), r.store.account.value!!.photo)
        // Found keeps the mark: fetched once per process.
        r.gate.value = state(me(staffName = "Dana L"))
        assertEquals(2, photos.calls)
    }

    @Test fun aThrowingPhotoFetchIsTriedAgainOnTheNextAnswer() = runTest(UnconfinedTestDispatcher()) {
        var n = 0
        val photos = FakePhotos { if (n++ == 0) throw IllegalStateException("boom") else PhotoAnswer.Found(byteArrayOf(2)) }
        val r = rig(photos)
        r.gate.value = state(me())
        r.gate.value = state(me(staffName = "Dana Levi"))
        assertEquals(2, photos.calls)
        assertArrayEquals(byteArrayOf(2), r.store.account.value!!.photo)
    }

    @Test fun anAccountThatIsNoLongerStaffLosesItsStoredPhoto() = runTest(UnconfinedTestDispatcher()) {
        val photos = FakePhotos { PhotoAnswer.Found(byteArrayOf(5)) }
        val r = rig(photos)
        r.gate.value = state(me())
        assertArrayEquals(byteArrayOf(5), r.store.account.value!!.photo)
        r.gate.value = state(me(staff = emptyList(), staffId = null, staffName = null, memberName = "Dana"))
        assertEquals(1, photos.calls)
        assertNull(r.store.account.value!!.photo)
        assertEquals("Dana", r.store.account.value!!.name)
    }

    @Test fun aLatePhotoDoesNotComeBackAfterTheStaffRoleWent() = runTest(UnconfinedTestDispatcher()) {
        val photos = FakePhotos { PhotoAnswer.Found(byteArrayOf(5)) }
        photos.gate = CompletableDeferred()
        val r = rig(photos)
        r.gate.value = state(me())
        r.gate.value = state(me(staff = emptyList(), staffId = null, staffName = null, memberName = "Dana"))
        photos.gate!!.complete(Unit)
        assertNull(r.store.account.value!!.photo)
    }

    @Test fun aStaffRoleThatComesBackFetchesThePhotoAgain() = runTest(UnconfinedTestDispatcher()) {
        val photos = FakePhotos { PhotoAnswer.Found(byteArrayOf(5)) }
        val r = rig(photos)
        r.gate.value = state(me())
        r.gate.value = state(me(staff = emptyList(), staffId = null, staffName = null, memberName = "Dana"))
        r.gate.value = state(me())
        assertEquals(2, photos.calls)
        assertArrayEquals(byteArrayOf(5), r.store.account.value!!.photo)
    }

    /** A store that refuses to write (the Keystore failing to seal) a set number of times, then works. */
    private class FailingStore(var failures: Int, private val inner: InMemoryRememberedAccountStore = InMemoryRememberedAccountStore()) :
        RememberedAccountStore by inner {
        override suspend fun remember(
            accountId: String, phoneE164: String, name: String?, role: ActingRole?, form: FormOfAddress?, onlyIf: () -> Boolean,
        ) {
            if (failures > 0) {
                failures--
                throw IllegalStateException("seal failed")
            }
            inner.remember(accountId, phoneE164, name, role, form, onlyIf)
        }

        override suspend fun setBranch(accountId: String, branch: BranchName?) = inner.setBranch(accountId, branch)

        override suspend fun setPhoto(accountId: String, jpeg: ByteArray?) {
            if (failures > 0) {
                failures--
                throw IllegalStateException("seal failed")
            }
            inner.setPhoto(accountId, jpeg)
        }
    }

    // An exception here would reach backgroundScope, which fails the test: the keeper must swallow it and keep listening.
    @Test fun aStoreFailureNeitherEscapesNorStopsTheKeeper() = runTest(UnconfinedTestDispatcher()) {
        val gate = MutableStateFlow(state(null))
        val store = FailingStore(failures = 1)
        RememberedAccountKeeper(gate, store, FakePhotos(), FakeBranches(), { _, _ -> null }, { "b1" }, backgroundScope).start()
        gate.value = state(me())
        assertNull(store.account.value)
        gate.value = state(me(staffName = "Dana Levi"))
        assertEquals("Dana Levi", store.account.value!!.name)
    }

    @Test fun aPhotoStoreFailureKeepsTheEntry() = runTest(UnconfinedTestDispatcher()) {
        val gate = MutableStateFlow(state(null))
        val store = FailingStore(failures = 0)
        val photos = FakePhotos { PhotoAnswer.Found(byteArrayOf(1)) }
        photos.gate = CompletableDeferred()
        RememberedAccountKeeper(gate, store, photos, FakeBranches(), { _, _ -> null }, { "b1" }, backgroundScope).start()
        gate.value = state(me())
        store.failures = 1
        photos.gate!!.complete(Unit)
        assertEquals("a1", store.account.value!!.accountId)
        assertNull(store.account.value!!.photo)
    }

    private val named = BranchName("סניף", "Branch")

    private val second = """{"branch_id":"b2","admission":"revoked","staff_id":"s2","staff_display_name":"Dana B","staff_roles":["trainer"]}"""

    @Test fun `the card shows the gate's branch name, photo and the role last used there`() = runTest(UnconfinedTestDispatcher()) {
        val photos = FakePhotos { PhotoAnswer.Found(byteArrayOf(4, 2)) }
        val branches = FakeBranches().also { it.names["b2"] = BranchName("סניף ב", "Branch B") }
        val r = rig(photos, branches, roleAt = { account, branch -> if (account == "a1" && branch == "b2") ActingRole.trainer else ActingRole.manager })
        r.gate.value = state(me(staff = listOf("manager", "trainer"), extraBranch = second), branchId = "b2")
        val card = r.store.account.value!!
        assertEquals(listOf("b2"), branches.asked)
        assertEquals(BranchName("סניף ב", "Branch B"), card.branch)
        assertEquals(listOf("b2"), photos.branchesAsked)
        assertEquals(listOf(ActingRole.trainer), photos.roles)
        assertArrayEquals(byteArrayOf(4, 2), card.photo)
        assertEquals(ActingRole.trainer, card.role)
    }

    @Test fun `a switch reads the new branch's name`() = runTest(UnconfinedTestDispatcher()) {
        val branches = FakeBranches().also {
            it.names["b1"] = BranchName("סניף א", "Branch A")
            it.names["b2"] = BranchName("סניף ב", "Branch B")
        }
        val r = rig(FakePhotos { PhotoAnswer.Found(byteArrayOf(1)) }, branches)
        val me = me(staff = listOf("manager"), extraBranch = second)
        r.gate.value = state(me, branchId = "b1")
        assertEquals(BranchName("סניף א", "Branch A"), r.store.account.value!!.branch)
        r.gate.value = state(me, branchId = "b2")
        assertEquals(BranchName("סניף ב", "Branch B"), r.store.account.value!!.branch)
        // Back again: the marks of the branch left are gone, so the first branch's name is read afresh.
        r.gate.value = state(me, branchId = "b1")
        assertEquals(BranchName("סניף א", "Branch A"), r.store.account.value!!.branch)
        assertEquals(listOf("b1", "b2", "b1"), branches.asked)
    }

    @Test fun aMemberGetsTheBranchName() = runTest(UnconfinedTestDispatcher()) {
        val r = rig()
        r.gate.value = state(me(staff = emptyList(), staffId = null, staffName = null, memberName = "Eli"))
        assertEquals(named, r.store.account.value!!.branch)
        assertEquals(1, r.branches.calls)
    }

    @Test fun aStaffMemberGetsTheBranchName() = runTest(UnconfinedTestDispatcher()) {
        val r = rig()
        r.gate.value = state(me())
        assertEquals(named, r.store.account.value!!.branch)
    }

    @Test fun anAnswerWithoutARoleThereDropsTheBranch() = runTest(UnconfinedTestDispatcher()) {
        val r = rig()
        r.store.remember("a1", "+972509700001", "Dana")
        r.store.setBranch("a1", named)
        r.gate.value = state(me(staff = emptyList(), staffId = null, staffName = null).let { m -> m.copy(branches = emptyList()) })
        assertNull(r.store.account.value!!.branch)
        assertEquals(0, r.branches.calls)
    }

    @Test fun aFailedBranchReadKeepsTheStoredNameAndTriesAgain() = runTest(UnconfinedTestDispatcher()) {
        var n = 0
        val branches = FakeBranches { if (n++ == 0) BranchAnswer.Failed else BranchAnswer.Found(BranchName("חדש", "New")) }
        val r = rig(branches = branches)
        r.store.remember("a1", "+972509700001", "Dana")
        r.store.setBranch("a1", named)
        r.gate.value = state(me())
        assertEquals(named, r.store.account.value!!.branch)
        r.gate.value = state(me(staffName = "Dana Levi"))
        assertEquals(2, branches.calls)
        assertEquals(BranchName("חדש", "New"), r.store.account.value!!.branch)
    }

    @Test fun theBranchIsReadOncePerProcess() = runTest(UnconfinedTestDispatcher()) {
        val r = rig()
        r.gate.value = state(me())
        r.gate.value = state(me(staffName = "Dana Levi"))
        r.gate.value = state(me(staffName = "Dana L"))
        assertEquals(1, r.branches.calls)
    }

    private fun noRoleThere() = me(staff = emptyList(), staffId = null, staffName = null).let { m -> m.copy(branches = emptyList()) }

    @Test fun aLateBranchAnswerDoesNotBringBackANameAnAnswerWithoutARoleCleared() = runTest(UnconfinedTestDispatcher()) {
        val late = CompletableDeferred<BranchAnswer>()
        val r = rig(branches = FakeBranches { late.await() })
        r.gate.value = state(me())
        r.gate.value = state(noRoleThere())
        late.complete(BranchAnswer.Found(named))
        assertNull(r.store.account.value!!.branch)
    }

    @Test fun aRoleThatComesBackReadsTheBranchAgain() = runTest(UnconfinedTestDispatcher()) {
        val r = rig()
        r.gate.value = state(me())
        r.gate.value = state(noRoleThere())
        assertNull(r.store.account.value!!.branch)
        r.gate.value = state(me())
        assertEquals(2, r.branches.calls)
        assertEquals(named, r.store.account.value!!.branch)
    }

    @Test fun noBranchReadWhileTheSessionHasEnded() = runTest(UnconfinedTestDispatcher()) {
        val r = rig(sessionEnded = { true })
        r.gate.value = state(me())
        assertEquals(0, r.branches.calls)
        assertNull(r.store.account.value)
    }
    @Test fun aStaffMemberGetsTheActingRoleAndTheirForm() = runTest(UnconfinedTestDispatcher()) {
        val r = rig(stored = null)
        r.gate.value = state(me(staff = listOf("manager"), form = "feminine"))
        assertEquals(ActingRole.manager, r.store.account.value!!.role)
        assertEquals(FormOfAddress.feminine, r.store.account.value!!.form)
    }

    @Test fun aStoredRoleThatIsHeldWins() = runTest(UnconfinedTestDispatcher()) {
        val r = rig(stored = ActingRole.trainer)
        r.gate.value = state(me(staff = listOf("manager", "trainer"), form = "masculine"))
        assertEquals(ActingRole.trainer, r.store.account.value!!.role)
        assertEquals(FormOfAddress.masculine, r.store.account.value!!.form)
    }

    @Test fun aMemberGetsNoRole() = runTest(UnconfinedTestDispatcher()) {
        val r = rig()
        r.gate.value = state(me(staff = emptyList(), staffId = null, staffName = null, memberName = "Eli", form = "masculine"))
        assertNull(r.store.account.value!!.role)
        assertEquals(FormOfAddress.masculine, r.store.account.value!!.form)
    }

    @Test fun aRoleSwitchWhileSignedInUpdatesTheCard() = runTest(UnconfinedTestDispatcher()) {
        val r = rig()
        r.gate.value = state(me(staff = listOf("manager", "trainer")))
        assertEquals(ActingRole.manager, r.store.account.value!!.role)
        r.roleChanges.value = ActingRole.trainer
        assertEquals(ActingRole.trainer, r.store.account.value!!.role)
    }

    @Test fun aNullRoleEmissionChangesNothing() = runTest(UnconfinedTestDispatcher()) {
        val r = rig()
        r.gate.value = state(me(staff = listOf("manager", "trainer")))
        r.roleChanges.value = ActingRole.trainer
        r.roleChanges.value = null
        assertEquals(ActingRole.trainer, r.store.account.value!!.role)
    }

    @Test fun switchingToMemberClearsTheRole() = runTest(UnconfinedTestDispatcher()) {
        val r = rig()
        r.gate.value = state(me())
        r.roleChanges.value = ActingRole.member
        assertNull(r.store.account.value!!.role)
    }

    @Test fun aRoleThatIsNotHeldChangesNothing() = runTest(UnconfinedTestDispatcher()) {
        val r = rig()
        r.gate.value = state(me())
        r.roleChanges.value = ActingRole.trainer
        assertEquals(ActingRole.manager, r.store.account.value!!.role)
    }

    @Test fun aRoleChangeWhileTheSessionHasEndedChangesNothing() = runTest(UnconfinedTestDispatcher()) {
        var ended = false
        val r = rig(sessionEnded = { ended })
        r.gate.value = state(me(staff = listOf("manager", "trainer")))
        ended = true
        r.roleChanges.value = ActingRole.trainer
        assertEquals(ActingRole.manager, r.store.account.value!!.role)
    }

    @Test fun aFailingRoleChangeNeitherEscapesNorStopsTheCollector() = runTest(UnconfinedTestDispatcher()) {
        val gate = MutableStateFlow(state(null))
        val inner = InMemoryRememberedAccountStore()
        var fail = true
        val store = object : RememberedAccountStore by inner {
            override suspend fun setRole(accountId: String, role: ActingRole?) {
                if (fail) {
                    fail = false
                    throw IllegalStateException("seal failed")
                }
                inner.setRole(accountId, role)
            }
        }
        val changes = MutableStateFlow<ActingRole?>(null)
        RememberedAccountKeeper(gate, store, FakePhotos(), FakeBranches(), { _, _ -> null }, { "b1" }, backgroundScope, roleChanges = changes).start()
        gate.value = state(me(staff = listOf("manager", "trainer")))
        changes.value = ActingRole.trainer
        assertEquals(ActingRole.manager, store.account.value!!.role)
        changes.value = ActingRole.manager
        changes.value = ActingRole.trainer
        assertEquals(ActingRole.trainer, store.account.value!!.role)
    }

    @Test fun aRoleSwitchDuringTheStoredRoleReadIsNotOverwrittenByTheOldRole() = runTest(StandardTestDispatcher()) {
        val read = CompletableDeferred<Unit>()
        var finished = false
        val r = rig(storedRole = { read.await(); finished = true; ActingRole.trainer })
        r.store.remember("a1", "+972509700001", "Dana", ActingRole.trainer)
        r.gate.value = state(me(staff = listOf("trainer", "manager")))
        runCurrent() // the gate handler now waits inside its storedRole() read
        r.roleChanges.value = ActingRole.manager
        runCurrent()
        read.complete(Unit)
        runCurrent()
        advanceUntilIdle()
        assertTrue("the stored-role read finished", finished)
        assertEquals(ActingRole.manager, r.store.account.value!!.role)
    }
}
