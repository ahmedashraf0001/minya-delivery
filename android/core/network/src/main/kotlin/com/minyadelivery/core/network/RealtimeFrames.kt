package com.minyadelivery.core.network

import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.tracking.CourierFix
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull

/** A frame the hub sends to a customer (docs/REALTIME_PROTOCOL.md, "Hub to clients"). */
internal sealed interface CustomerFrame {
    data class Courier(val fixes: List<CourierFix>) : CustomerFrame
    data class Lost(val atMs: Long) : CustomerFrame
    data class Event(val id: String, val orderId: String, val version: Int) : CustomerFrame
}

/** A frame the hub sends to a courier. */
internal sealed interface CourierHubFrame {
    data class Config(val busyMs: Long, val freeMs: Long, val idleMs: Long, val sampleMs: Long) : CourierHubFrame
    data class Event(val id: String, val orderId: String, val version: Int) : CourierHubFrame
}

internal object RealtimeFrames {
    private const val MAX_FRAME_CHARS = 16_384
    private const val MAX_POINTS = 20
    private const val E6 = 1_000_000.0

    /** Null for anything that is not a valid customer frame; such frames are dropped. */
    fun parseCustomerFrame(text: String): CustomerFrame? {
        if (text.length > MAX_FRAME_CHARS) return null
        val obj = try {
            networkJson.parseToJsonElement(text) as? JsonObject
        } catch (_: Exception) {
            null
        } ?: return null
        return when (obj.string("t")) {
            "cour" -> parseCourier(obj)
            "lost" -> obj.long("at")?.let { CustomerFrame.Lost(it) }
            "evt" -> {
                val id = obj.string("id")?.takeIf { it.isNotEmpty() && it.length <= 128 }
                val orderId = obj.string("o")?.takeIf { it.isNotEmpty() && it.length <= 128 }
                val version = (obj["v"] as? JsonPrimitive)?.intOrNull
                if (id == null || orderId == null || version == null) null else CustomerFrame.Event(id, orderId, version)
            }
            else -> null
        }
    }

    /** Null for anything that is not a valid courier frame. Intervals outside 1 s to 10 min are refused. */
    fun parseCourierHubFrame(text: String): CourierHubFrame? {
        if (text.length > MAX_FRAME_CHARS) return null
        val obj = try {
            networkJson.parseToJsonElement(text) as? JsonObject
        } catch (_: Exception) {
            null
        } ?: return null
        return when (obj.string("t")) {
            "cfg" -> {
                val ivl = obj["ivl"] as? JsonObject ?: return null
                val busy = ivl.long("busy")
                val free = ivl.long("free")
                val idle = ivl.long("idle")
                val smp = obj.long("smp")
                val all = listOf(busy, free, idle, smp)
                if (all.any { it == null || it !in 1_000L..600_000L }) null
                else CourierHubFrame.Config(busy!!, free!!, idle!!, smp!!)
            }
            "evt" -> {
                val id = obj.string("id")?.takeIf { it.isNotEmpty() && it.length <= 128 }
                val orderId = obj.string("o")?.takeIf { it.isNotEmpty() && it.length <= 128 }
                val version = (obj["v"] as? JsonPrimitive)?.intOrNull
                if (id == null || orderId == null || version == null) null else CourierHubFrame.Event(id, orderId, version)
            }
            else -> null
        }
    }

    private fun parseCourier(obj: JsonObject): CustomerFrame.Courier? {
        val ts = obj.long("ts") ?: return null
        val points = obj["p"] as? JsonArray ?: return null
        if (points.isEmpty() || points.size > MAX_POINTS) return null
        val fixes = ArrayList<CourierFix>(points.size)
        for (raw in points) {
            val p = raw as? JsonArray ?: return null
            if (p.size < 6) return null
            val dt = p.num(0) ?: return null
            val lat = p.num(1) ?: return null
            val lng = p.num(2) ?: return null
            val bearing = p.num(3) ?: return null
            val speedDm = p.num(4) ?: return null
            val accuracy = p.num(5) ?: return null
            val latDeg = lat / E6
            val lngDeg = lng / E6
            if (latDeg !in -90.0..90.0 || lngDeg !in -180.0..180.0) return null
            fixes.add(
                CourierFix(
                    atMs = ts + dt.toLong(),
                    point = GeoPoint(lat = latDeg, lng = lngDeg),
                    bearingDeg = (((bearing.toInt() % 360) + 360) % 360),
                    speedMps = (speedDm / 10.0).coerceAtLeast(0.0),
                    accuracyM = accuracy.toInt().coerceAtLeast(0),
                ),
            )
        }
        return CustomerFrame.Courier(fixes.sortedBy { it.atMs })
    }

    private fun JsonObject.string(key: String): String? =
        (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content

    private fun JsonObject.long(key: String): Long? =
        (this[key] as? JsonPrimitive)?.takeIf { !it.isString }?.longOrNull

    private fun JsonArray.num(i: Int): Double? {
        val e: JsonElement = this[i]
        val prim = e as? JsonPrimitive ?: return null
        if (prim.isString) return null
        return prim.jsonPrimitive.doubleOrNull?.takeIf { it.isFinite() }
    }
}
