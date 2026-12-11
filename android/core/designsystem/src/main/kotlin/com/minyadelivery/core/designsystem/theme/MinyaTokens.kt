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
)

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
    val cutout: Color = Color(0xFFF2EDE1),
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
)

object MinyaSpacing {
    val s4 = 4.dp
    val s8 = 8.dp
    val s12 = 12.dp
    val s16 = 16.dp
    val s20 = 20.dp
    val s24 = 24.dp
    val s32 = 32.dp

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
    val standardEasing = CubicBezierEasing(0.2f, 0f, 0f, 1f)
}
