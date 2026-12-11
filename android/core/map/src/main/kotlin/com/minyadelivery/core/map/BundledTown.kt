package com.minyadelivery.core.map

import android.content.Context
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.tracking.StreetGraph
import com.minyadelivery.core.domain.tracking.StreetRouter
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.double
import kotlinx.serialization.json.float
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

class Tree(val point: GeoPoint, val size: Float, val shade: Float)

/** The town's streets and trees that ship inside the app (see map/README.md). Read once, off the main thread. */
class BundledTown(context: Context) {
    private val assets = context.applicationContext.assets
    private val lock = Mutex()
    private var router: StreetRouter? = null
    private var trees: List<Tree>? = null

    suspend fun streets(): StreetRouter = lock.withLock {
        router ?: withContext(Dispatchers.Default) { StreetRouter(parseStreets(read("street-graph.json"))) }
            .also { router = it }
    }

    suspend fun trees(): List<Tree> = lock.withLock {
        trees ?: withContext(Dispatchers.Default) { parseTrees(read("trees.json")) }.also { trees = it }
    }

    private fun read(name: String): String =
        assets.open("map/data/$name").bufferedReader(Charsets.UTF_8).use { it.readText() }

    internal companion object {
        fun parseStreets(text: String): StreetGraph {
            val root = Json.parseToJsonElement(text).jsonObject
            val kinds = root.getValue("classes").jsonArray.map { it.jsonPrimitive.content }
            return StreetGraph(
                nodes = root.getValue("nodes").jsonArray.map {
                    GeoPoint(lat = it.jsonArray[1].jsonPrimitive.double, lng = it.jsonArray[0].jsonPrimitive.double)
                },
                edges = root.getValue("edges").jsonArray.map {
                    val v = it.jsonArray.map { part -> part.jsonPrimitive }
                    val lengthM = v[2].double
                    StreetGraph.Street(
                        from = v[0].int,
                        to = v[1].int,
                        lengthM = lengthM,
                        cost = StreetGraph.costOf(kinds[v[3].int], lengthM),
                        oneWay = v[4].int == 1,
                    )
                },
            )
        }

        fun parseTrees(text: String): List<Tree> =
            Json.parseToJsonElement(text).jsonObject.getValue("trees").jsonArray.map {
                val v = it.jsonArray.map { part -> part.jsonPrimitive }
                Tree(GeoPoint(lat = v[1].double, lng = v[0].double), size = v[2].float, shade = v[3].float)
            }
    }
}
