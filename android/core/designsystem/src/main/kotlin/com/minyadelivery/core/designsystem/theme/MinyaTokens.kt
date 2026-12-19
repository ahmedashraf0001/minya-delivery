package com.minyadelivery.core.designsystem.theme

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp

/**
 * Approved Direction A ("سوق الصبح") colour tokens from docs/VISUAL_RULES.md.
 * Colour literals are restricted exclusively to core/designsystem.
 */
@Immutable
data class MinyaColors(
    val bg: Color = Color(0xFFFAF8F2),
    val surface: Color = Color(0xFFFFFFFF),
    val paper: Color = Color(0xFFF2EDE1),
    val paperPress: Color = Color(0xFFE6DFCE),
    val tealSoft: Color = Color(0xFFE0EFED),
    val ink: Color = Color(0xFF14171C),
    val ink2: Color = Color(0xFF3D464E),
    val yellow: Color = Color(0xFFFFC629),
    val yellowPress: Color = Color(0xFFE5AE18),
    val teal: Color = Color(0xFF0F5C5C),
    val tealDark: Color = Color(0xFF0A4040),
    val red: Color = Color(0xFFB91C1C),
    val redSoft: Color = Color(0xFFFCEEEE),
    val onPrimary: Color = Color(0xFFFFFFFF),
    val primaryPress: Color = Color(0xFF000000),
    val primaryLip: Color = Color(0x4714171C),
    val onTeal: Color = Color(0xFFFFFFFF),
    val divider: Color = Color(0x1A14171C),
    /** Text on the yellow field: always dark, in both themes. */
    val onYellow: Color = Color(0xFF14171C),
    val onYellow2: Color = Color(0xC714171C),
    val scrim: Color = Color(0x7314171C),
) {
    companion object {
        /**
         * Night: neutral greys with equal red, green and blue (no blue or other tint; owner, 2026-12-12).
         * Yellow, teal and red keep their meaning; teal and red are lighter to read on grey.
         */
        val Night = MinyaColors(
            bg = Color(0xFF121212),
            surface = Color(0xFF1C1C1C),
            paper = Color(0xFF242424),
            paperPress = Color(0xFF2F2F2F),
            tealSoft = Color(0xFF242424),
            ink = Color(0xFFF2F2F2),
            ink2 = Color(0xFFB3B3B3),
            teal = Color(0xFF5CC2B8),
            tealDark = Color(0xFF3FA79D),
            red = Color(0xFFFF7A7A),
            redSoft = Color(0xFF2E2020),
            onPrimary = Color(0xFF121212),
            primaryPress = Color(0xFFFFFFFF),
            primaryLip = Color(0x99000000),
            onTeal = Color(0xFF0B0B0B),
            divider = Color(0x1AFFFFFF),
            scrim = Color(0x99000000),
        )
    }
}

@Immutable
data class MinyaIllustrationColors(
    val shadow: Color = Color(0x2914171C),
    val ink: Color = Color(0xFF14171C),
    val metal: Color = Color(0xFF9BA5AE),
    val metalDark: Color = Color(0xFF545F69),
    val boxOnYellow: Color = Color(0xFFFFFFFF),
    val boxShadeOnYellow: Color = Color(0xFFDDD6C5),
    val body: Color = Color(0xFF0F5C5C),
    val bodyHi: Color = Color(0xFF1A7A7A),
    val jacket: Color = Color(0xFF0F5C5C),
    val jacketHi: Color = Color(0xFF1A7A7A),
    val pants: Color = Color(0xFF1F262E),
    val helmet: Color = Color(0xFFFFFFFF),
    val helmetHi: Color = Color(0xFFFFF7DC),
    val lamp: Color = Color(0xFFFFF6CC),
    val tailLight: Color = Color(0xFFC62828),
    val paper: Color = Color(0xFFFFFFFF),
    val paperShade: Color = Color(0xFFE3DCCB),
    val bread: Color = Color(0xFFD9964B),
    val breadHi: Color = Color(0xFFEBB065),
    val breadDark: Color = Color(0xFFA66927),
    val leaf: Color = Color(0xFF0F5C5C),
    val leafHi: Color = Color(0xFF22827A),
    val bag: Color = Color(0xFFD69B56),
    val bagHi: Color = Color(0xFFE6B170),
    val bagShade: Color = Color(0xFFB27836),
    val accent: Color = Color(0xFFFFC629),
    val accentHi: Color = Color(0xFFFFD65C),
    val accentShade: Color = Color(0xFFE5AE18),
    val cutout: Color = Color(0xFFF2EDE1),
    val cream: Color = Color(0xFFFAF8F2),
    val printLine: Color = Color(0xFFC9C2B2),
    val alarm: Color = Color(0xFFB91C1C),
    val case: Color = Color(0xFF3D464E),
)

/** Things drawn over the town map; the map's own colours are in map/style.json. */
@Immutable
data class MinyaMapColors(
    val trail: Color = Color(0xFF17908A),
    val lost: Color = Color(0xFF7A817E),
    val treeShadow: Color = Color(0x213C5032),
    val treeCrown: Color = Color(0xFFA9C793),
    val treeTop: Color = Color(0xFFBCD6A7),
    val otherTreeCrown: Color = Color(0xFFB7D0A0),
    val otherTreeTop: Color = Color(0xFFC8DDB4),
    /** Night map: the app loads map/style-night.json. */
    val night: Boolean = false,
) {
    companion object {
        /** Night: trees as dim grey-greens over the dark ground, the trail in the night teal. */
        val Night = MinyaMapColors(
            trail = Color(0xFF5CC2B8),
            lost = Color(0xFF8A8A8A),
            treeShadow = Color(0x40000000),
            treeCrown = Color(0xFF2C3329),
            treeTop = Color(0xFF353D31),
            otherTreeCrown = Color(0xFF2F352C),
            otherTreeTop = Color(0xFF383F34),
            night = true,
        )
    }
}

/** Google's own colours for its "G" on the sign-in button; Google asks that they stay as they are. */
object GoogleBrandColors {
    val red = Color(0xFFEA4335)
    val blue = Color(0xFF4285F4)
    val yellow = Color(0xFFFBBC05)
    val green = Color(0xFF34A853)
    val tile = Color(0xFFFFFFFF)
}

object MinyaSpacing {
    val s4 = 4.dp
    val s8 = 8.dp
    val s12 = 12.dp
    val s16 = 16.dp
    val s20 = 20.dp
    val s24 = 24.dp
    val s32 = 32.dp

    /** Inside one group of a card, and between groups (courier card, 2026-12-19). */
    val inGroup = 8.dp
    val betweenGroups = 24.dp

    val screenMargin = 16.dp
    val minTouchTarget = 48.dp
    val primaryButtonHeight = 56.dp
    val primaryButtonLip = 3.dp
}

object MinyaRadii {
    val card = 22.dp
    val control = 16.dp
    val yellowHeaderBottom = 24.dp
}

object MinyaMotion {
    const val durationSmallMs = 200
    const val durationLargeMs = 280
    /** Screen to screen. */
    const val durationScreenMs = 360
    /** Each item of a staggered entrance starts this much after the one before. */
    const val staggerMs = 60
    val standardEasing = CubicBezierEasing(0.2f, 0f, 0f, 1f)
    /** Things arriving: fast start, long soft landing. */
    val emphasizedEasing = CubicBezierEasing(0.05f, 0.7f, 0.1f, 1f)
    /** Things leaving: quick and quiet. */
    val exitEasing = CubicBezierEasing(0.3f, 0f, 0.8f, 0.15f)
}
