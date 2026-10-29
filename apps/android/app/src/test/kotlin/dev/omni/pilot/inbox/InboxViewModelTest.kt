package dev.omni.pilot.inbox

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private fun item(i: Int, read: Boolean = true) =
    """{"id":"n$i","kind":"appointment","title":"t$i","body":"b$i","target":{"kind":"appointment","id":"a$i"},""" +
        """"created_at":"2026-10-29T10:00:00Z","read_at":${if (read) "\"2026-10-29T11:00:00Z\"" else "null"}}"""

private fun page(items: List<String>, next: String?) =
    Answer.Reply(
        200,
        """{"data":[${items.joinToString(",")}],"page":{"next_cursor":${next?.let { "\"$it\"" }},"has_more":${next != null},""" +
            """"as_of":"2026-10-29T10:00:00Z"},"request_id":"r"}""",
    )

class InboxViewModelTest {
    private val fake = FakeApi()
    private val path = "/branches/b1/me/notifications"
    private fun vm() = InboxViewModel(fake.api, "b1", ActingRole.trainer)

    @Test fun `loads 30 then pages with the cursor`() = runBlocking {
        fake.on("GET", path, page((1..30).map { item(it) }, "c1"), page((31..35).map { item(it) }, null))
        val vm = vm()
        vm.refresh()
        assertEquals(30, vm.state.value.items.size)
        assertTrue(vm.state.value.hasMore)
        vm.loadMore()
        assertEquals(35, vm.state.value.items.size)
        assertFalse(vm.state.value.hasMore)
        val calls = fake.requestsTo("GET", path)
        assertEquals("limit=30", calls[0].query)
        assertTrue(calls[1].query, "cursor=c1" in calls[1].query && "limit=30" in calls[1].query)
        assertEquals("trainer", calls[0].headers["x-acting-role"])
        // Nothing more to load: another call does nothing.
        vm.loadMore()
        assertEquals(2, fake.requestsTo("GET", path).size)
    }

    @Test fun `refresh replaces the list`() = runBlocking {
        fake.on("GET", path, page(listOf(item(1), item(2)), null), page(listOf(item(3)), null))
        val vm = vm()
        vm.refresh()
        assertEquals(listOf("n1", "n2"), vm.state.value.items.map { it.id })
        vm.refresh()
        assertEquals(listOf("n3"), vm.state.value.items.map { it.id })
    }

    @Test fun `unread items are marked`() = runBlocking {
        fake.on("GET", path, page(listOf(item(1, read = false), item(2), item(3, read = false)), null))
        val vm = vm()
        vm.refresh()
        assertEquals(listOf(true, false, true), vm.state.value.items.map { it.read_at == null })
        assertEquals(2, vm.state.value.unreadCount)
    }

    @Test fun `a failed read keeps what was shown and records the error`() = runBlocking {
        fake.on("GET", path, page(listOf(item(1)), null), Answer.NetworkFailure)
        val vm = vm()
        vm.refresh()
        vm.refresh()
        assertEquals(1, vm.state.value.items.size)
        assertEquals("common.networkError", vm.state.value.error)
    }
}
