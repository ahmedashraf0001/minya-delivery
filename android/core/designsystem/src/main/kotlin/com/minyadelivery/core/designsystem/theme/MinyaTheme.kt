package com.minyadelivery.core.designsystem.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.LayoutDirection

private val LocalMinyaColors = staticCompositionLocalOf { MinyaColors() }
private val LocalMinyaTypography = staticCompositionLocalOf { MinyaTypography() }
private val LocalMinyaIllustrationColors = staticCompositionLocalOf { MinyaIllustrationColors() }
private val LocalMinyaMapColors = staticCompositionLocalOf { MinyaMapColors() }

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

    val mapColors: MinyaMapColors
        @Composable
        @ReadOnlyComposable
        get() = LocalMinyaMapColors.current
}

@Composable
fun MinyaTheme(
    content: @Composable () -> Unit,
) {
    val colors = MinyaColors()
    val typography = MinyaTypography()
    val illustrationColors = MinyaIllustrationColors()

    val materialColorScheme = lightColorScheme(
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

    CompositionLocalProvider(
        LocalMinyaColors provides colors,
        LocalMinyaTypography provides typography,
        LocalMinyaIllustrationColors provides illustrationColors,
        LocalLayoutDirection provides LayoutDirection.Rtl,
    ) {
        MaterialTheme(
            colorScheme = materialColorScheme,
            typography = materialTypography,
            content = content,
        )
    }
}
