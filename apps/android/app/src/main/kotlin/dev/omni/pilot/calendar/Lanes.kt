package dev.omni.pilot.calendar

/** A block with its lane and the lane count of its cluster. */
data class Laned(val item: LayoutItem, val lane: Int, val lanes: Int)

/**
 * Side-by-side lanes for blocks that overlap in time. Blocks that overlap, even through a chain of others, form one
 * cluster that shares its width; inside it each block takes the first lane that is free at its top. Blocks that only
 * touch do not overlap. The result is ordered by top. `minHeight` is the shortest a block is drawn: lanes follow the
 * drawn height, so two short blocks that would overlap once drawn at that height sit side by side. A tour is drawn at its
 * true height, so back-to-back tours share one lane.
 */
fun lanesOf(items: List<LayoutItem>, minHeight: Float = 0f): List<Laned> {
    // Blocks that touch (a tour ends where the next begins) differ by float rounding, so a hair of slack counts as touching.
    val slack = 0.01f
    fun drawn(i: LayoutItem) = if (i.kind == LayoutItem.Kind.Tour) i.height else maxOf(i.height, minHeight)
    val sorted = items.sortedWith(compareBy<LayoutItem> { it.top }.thenByDescending { drawn(it) })
    val out = mutableListOf<Laned>()
    var cluster = mutableListOf<Pair<LayoutItem, Int>>()
    val laneEnds = mutableListOf<Float>()
    var clusterEnd = Float.NEGATIVE_INFINITY

    fun close() {
        for ((item, lane) in cluster) out.add(Laned(item, lane, laneEnds.size))
        cluster = mutableListOf()
        laneEnds.clear()
        clusterEnd = Float.NEGATIVE_INFINITY
    }

    for (item in sorted) {
        if (item.top >= clusterEnd - slack) close()
        var lane = laneEnds.indexOfFirst { it <= item.top + slack }
        if (lane == -1) lane = laneEnds.size
        val end = item.top + drawn(item)
        if (lane == laneEnds.size) laneEnds.add(end) else laneEnds[lane] = end
        clusterEnd = maxOf(clusterEnd, end)
        cluster.add(item to lane)
    }
    close()
    return out
}
