package com.minyadelivery.core.map

import android.content.Context
import android.util.JsonReader
import android.util.Log
import com.minyadelivery.core.domain.tracking.StreetGraph
import com.minyadelivery.core.domain.tracking.StreetRouter
import com.minyadelivery.core.domain.tracking.StreetRouterSource
import java.io.InputStreamReader
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/**
 * Reads `map/data/street-graph.json` from the app's assets once and keeps the router for the whole app.
 * A failed read is tried again the next time it is asked for.
 */
class AssetStreetRouterSource(context: Context) : StreetRouterSource {
    private val appContext = context.applicationContext
    private val mutex = Mutex()

    @Volatile
    private var cached: StreetRouter? = null

    override suspend fun router(): StreetRouter? {
        cached?.let { return it }
        return mutex.withLock {
            cached ?: withContext(Dispatchers.Default) {
                try {
                    appContext.assets.open(ASSET_PATH).use { input ->
                        StreetRouter(readStreetGraph(JsonReader(InputStreamReader(input, Charsets.UTF_8))))
                    }
                } catch (e: Exception) {
                    Log.w(TAG, "Street graph could not be read", e)
                    null
                }
            }?.also { cached = it }
        }
    }

    private companion object {
        const val ASSET_PATH = "map/data/street-graph.json"
        const val TAG = "StreetGraph"
    }
}

/** Streams the graph: `{"version","classes":[...],"nodes":[[lng,lat],...],"edges":[[u,v,len,cls,oneway],...]}`. */
internal fun readStreetGraph(reader: JsonReader): StreetGraph {
    val classes = ArrayList<String>()
    val lng = DoubleList()
    val lat = DoubleList()
    val from = IntList()
    val to = IntList()
    val len = DoubleList()
    val cls = IntList()
    val oneWay = IntList()
    reader.use { r ->
        r.beginObject()
        while (r.hasNext()) {
            when (r.nextName()) {
                "classes" -> {
                    r.beginArray()
                    while (r.hasNext()) classes.add(r.nextString())
                    r.endArray()
                }
                "nodes" -> {
                    r.beginArray()
                    while (r.hasNext()) {
                        r.beginArray()
                        lng.add(r.nextDouble())
                        lat.add(r.nextDouble())
                        while (r.hasNext()) r.skipValue()
                        r.endArray()
                    }
                    r.endArray()
                }
                "edges" -> {
                    r.beginArray()
                    while (r.hasNext()) {
                        r.beginArray()
                        from.add(r.nextInt())
                        to.add(r.nextInt())
                        len.add(r.nextDouble())
                        cls.add(r.nextInt())
                        oneWay.add(if (r.hasNext()) r.nextInt() else 0)
                        while (r.hasNext()) r.skipValue()
                        r.endArray()
                    }
                    r.endArray()
                }
                else -> r.skipValue()
            }
        }
        r.endObject()
    }
    val oneWayFlags = BooleanArray(oneWay.size) { oneWay[it] == 1 }
    return StreetGraph(
        classes = classes,
        nodeLng = lng.toArray(),
        nodeLat = lat.toArray(),
        edgeFrom = from.toArray(),
        edgeTo = to.toArray(),
        edgeLengthM = len.toArray(),
        edgeClass = cls.toArray(),
        edgeOneWay = oneWayFlags,
    )
}

private class DoubleList {
    private var data = DoubleArray(1024)
    var size = 0
        private set

    fun add(v: Double) {
        if (size == data.size) data = data.copyOf(size * 2)
        data[size++] = v
    }

    fun toArray(): DoubleArray = data.copyOf(size)
}

private class IntList {
    private var data = IntArray(1024)
    var size = 0
        private set

    fun add(v: Int) {
        if (size == data.size) data = data.copyOf(size * 2)
        data[size++] = v
    }

    operator fun get(i: Int): Int = data[i]

    fun toArray(): IntArray = data.copyOf(size)
}
