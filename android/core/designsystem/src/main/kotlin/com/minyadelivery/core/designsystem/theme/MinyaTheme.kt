package com.minyadelivery.core.designsystem.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import android.app.Activity
import android.provider.Settings
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.platform.LocalView
import androidx.core.view.WindowCompat
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.LayoutDirection

private val LocalMinyaColors = staticCompositionLocalOf { MinyaColors() }
private val LocalMinyaTypography = staticCompositionLocalOf { MinyaTypography() }
private val LocalMinyaIllustrationColors = staticCompositionLocalOf { MinyaIllustrationColors() }
private val LocalMinyaMapColors = staticCompositionLocalOf { MinyaMapColors() }
private val LocalReducedMotion = staticCompositionLocalOf { false }

@Composable
private fun rememberReducedMotion(): Boolean {
    val context = LocalContext.current
    return remember(context) {
        Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
    }
}

/**
 * Content on the yellow field: text stays dark in both themes. Wrap what is drawn on yellow in this.
 */
@Composable
fun OnYellow(content: @Composable () -> Unit) {
    val colors = LocalMinyaColors.current
    CompositionLocalProvider(
        LocalMinyaColors provides colors.copy(ink = colors.onYellow, ink2 = colors.onYellow2),
        content = content,
    )
}

object MinyaTheme {
    val colors: MinyaColors
        @Composable
        @ReadOnlyComposable
        get() = LocalMinyaColors.current

    val typography: MinyaTypography
        @Composable
        @ReadOnlyComposable
        get() = LocalMinyaTypography.current

    val illustrationColors: MinyaIllustrationColors
        @Composable
        @ReadOnlyComposable
        get() = LocalMinyaIllustrationColors.current

    /** The phone's "remove animations" setting: animations jump to their end. */
    val reducedMotion: Boolean
        @Composable
        @ReadOnlyComposable
        get() = LocalReducedMotion.current

    val mapColors: MinyaMapColors
        @Composable
        @ReadOnlyComposable
        get() = LocalMinyaMapColors.current
}

/** What the person chose in the app; SYSTEM follows the phone. */
enum class ThemeChoice { SYSTEM, LIGHT, DARK }

@Composable
fun MinyaTheme(
    choice: ThemeChoice = ThemeChoice.SYSTEM,
    content: @Composable () -> Unit,
) {
    val night = when (choice) {
        ThemeChoice.SYSTEM -> isSystemInDarkTheme()
        ThemeChoice.LIGHT -> false
        ThemeChoice.DARK -> true
    }
    val colors = if (night) MinyaColors.Night else MinyaColors()
    val typography = MinyaTypography()
    val illustrationColors = MinyaIllustrationColors()

    val materialColorScheme = (if (night) darkColorScheme(
        primary = colors.ink,
        onPrimary = colors.onPrimary,
        secondary = colors.teal,
        onSecondary = colors.onTeal,
        background = colors.bg,
        onBackground = colors.ink,
        surface = colors.surface,
        onSurface = colors.ink,
        surfaceVariant = colors.paper,
        onSurfaceVariant = colors.ink2,
        error = colors.red,
        onError = colors.onPrimary,
        outline = colors.divider,
    ) else null) ?: lightColorScheme(
        primary = colors.ink,
        onPrimary = colors.onPrimary,
        secondary = colors.teal,
        onSecondary = colors.onTeal,
        background = colors.bg,
        onBackground = colors.ink,
        surface = colors.surface,
        onSurface = colors.ink,
        surfaceVariant = colors.paper,
        onSurfaceVariant = colors.ink2,
        error = colors.red,
        onError = colors.onPrimary,
        outline = colors.divider,
    )

    val materialTypography = Typography(
        displaySmall = typography.homeQuestion,
        headlineMedium = typography.screenQuestion,
        titleLarge = typography.titleButton,
        bodyLarge = typography.body,
        bodyMedium = typography.secondary,
        labelLarge = typography.titleButton,
    )

    // Status and navigation bar icons follow the app's theme, not the phone's, when the person picked one.
    val view = LocalView.current
    if (!view.isInEditMode) {
        SideEffect {
            val window = (view.context as? Activity)?.window ?: return@SideEffect
            WindowCompat.getInsetsController(window, view).apply {
                isAppearanceLightStatusBars = !night
                isAppearanceLightNavigationBars = !night
            }
        }
    }

    CompositionLocalProvider(
        LocalMinyaColors provides colors,
        LocalMinyaTypography provides typography,
        LocalMinyaIllustrationColors provides illustrationColors,
        LocalMinyaMapColors provides if (night) MinyaMapColors.Night else MinyaMapColors(),
        LocalLayoutDirection provides LayoutDirection.Rtl,
        LocalReducedMotion provides rememberReducedMotion(),
    ) {
        MaterialTheme(
            colorScheme = materialColorScheme,
            typography = materialTypography,
            content = content,
        )
    }
}
