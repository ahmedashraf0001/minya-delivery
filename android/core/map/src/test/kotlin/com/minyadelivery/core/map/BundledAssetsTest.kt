package com.minyadelivery.core.map

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import com.minyadelivery.core.domain.tracking.CameraPose
import com.minyadelivery.core.domain.tracking.metresPerPoint
import com.minyadelivery.core.domain.tracking.movedBy
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Reads the files the build copies into the app. */
class BundledAssetsTest {
    private val map = File("../../../map")
    private val riders = RiderSprites.parse(File(map, "sprites/couriers.json").readText())

    @Test
    fun theLeftHalfOfTheHeadingsIsTheMirrorImageOfTheRight() {
        assertEquals(RiderManifest.Frame(lean = 0, index = 18, flip = false), riders.frameFor(90.0, 0.0))
        assertEquals(RiderManifest.Frame(lean = 0, index = 18, flip = true), riders.frameFor(270.0, 0.0))
        assertEquals(RiderManifest.Frame(lean = -16, index = 18, flip = true), riders.frameFor(270.0, 15.0))
        assertEquals(RiderManifest.Frame(lean = 8, index = 0, flip = false), riders.frameFor(359.0, 7.0))
        assertEquals(36, riders.frameFor(180.0, 0.0).index)
    }

    @Test
    fun everyPictureOfTheRiderExists() {
        for (look in listOf("free", "lost")) {
            assertEquals(riders.leans.toSet(), riders.sheets.getValue(look).keys.map { it.toInt() }.toSet())
            for (file in riders.sheets.getValue(look).values) assertTrue(file, File(map, "sprites/$file").isFile)
        }
        assertTrue(File(map, "sprites/${riders.shadow.file}").isFile)
    }

    @Test
    fun streetsAndTreesAreInTheTown() {
        val streets = BundledTown.parseStreets(File(map, "data/street-graph.json").readText())
        val trees = BundledTown.parseTrees(File(map, "data/trees.json").readText())
        assertTrue(streets.nodes.size > 1_000 && streets.edges.size > 1_000 && trees.size > 1_000)
        for (point in streets.nodes + trees.map { it.point }) {
            assertTrue("$point", point.lat in 30.3..30.7 && point.lng in 31.1..31.6)
        }
    }

    @Test
    fun theProjectionAgreesWithTheScaleOfTheMap() {
        val center = BundledMapStyle.MINYA_CENTER
        val project = ScreenProjection(CameraPose(center, 16.0), Size(1_000f, 2_000f), density = 2f)
        assertEquals(Offset(500f, 1_000f), project.at(center))
        val hundredMetres = (100 / metresPerPoint(center.lat, 16.0) * 2).toFloat()
        assertEquals(500f + hundredMetres, project.at(center.movedBy(100.0, 0.0)).x, 1f)
        assertEquals(1_000f - hundredMetres, project.at(center.movedBy(0.0, 100.0)).y, 1f)
    }
}
