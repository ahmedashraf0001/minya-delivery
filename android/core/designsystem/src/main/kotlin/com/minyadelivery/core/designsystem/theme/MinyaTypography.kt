package com.minyadelivery.core.designsystem.theme

import androidx.compose.runtime.Immutable
import androidx.compose.ui.text.PlatformTextStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import com.minyadelivery.core.designsystem.R

val AlexandriaFontFamily = FontFamily(
    Font(R.font.alexandria_regular, FontWeight.Normal),
    Font(R.font.alexandria_medium, FontWeight.Medium),
    Font(R.font.alexandria_semibold, FontWeight.SemiBold),
    Font(R.font.alexandria_bold, FontWeight.Bold),
)

private val arabicPlatformStyle = PlatformTextStyle(includeFontPadding = true)

@Immutable
data class MinyaTypography(
    val homeQuestion: TextStyle = TextStyle(
        fontFamily = AlexandriaFontFamily,
        fontWeight = FontWeight.Bold,
        fontSize = 36.sp,
        lineHeight = 48.sp,
        platformStyle = arabicPlatformStyle,
    ),
    val screenQuestion: TextStyle = TextStyle(
        fontFamily = AlexandriaFontFamily,
        fontWeight = FontWeight.Bold,
        fontSize = 28.sp,
        lineHeight = 40.sp,
        platformStyle = arabicPlatformStyle,
    ),
    val largeNumber: TextStyle = TextStyle(
        fontFamily = AlexandriaFontFamily,
        fontWeight = FontWeight.Bold,
        fontSize = 44.sp,
        lineHeight = 56.sp,
        fontFeatureSettings = "tnum",
        platformStyle = arabicPlatformStyle,
    ),
    val titleButton: TextStyle = TextStyle(
        fontFamily = AlexandriaFontFamily,
        fontWeight = FontWeight.Bold,
        fontSize = 20.sp,
        lineHeight = 30.sp,
        platformStyle = arabicPlatformStyle,
    ),
    val body: TextStyle = TextStyle(
        fontFamily = AlexandriaFontFamily,
        fontWeight = FontWeight.Normal,
        fontSize = 16.sp,
        lineHeight = 26.sp,
        platformStyle = arabicPlatformStyle,
    ),
    val bodyBold: TextStyle = TextStyle(
        fontFamily = AlexandriaFontFamily,
        fontWeight = FontWeight.SemiBold,
        fontSize = 16.sp,
        lineHeight = 26.sp,
        platformStyle = arabicPlatformStyle,
    ),
    val tabularBody: TextStyle = TextStyle(
        fontFamily = AlexandriaFontFamily,
        fontWeight = FontWeight.SemiBold,
        fontSize = 16.sp,
        lineHeight = 26.sp,
        fontFeatureSettings = "tnum",
        platformStyle = arabicPlatformStyle,
    ),
    val secondary: TextStyle = TextStyle(
        fontFamily = AlexandriaFontFamily,
        fontWeight = FontWeight.Medium,
        fontSize = 14.sp,
        lineHeight = 22.sp,
        platformStyle = arabicPlatformStyle,
    ),
    val secondaryTabular: TextStyle = TextStyle(
        fontFamily = AlexandriaFontFamily,
        fontWeight = FontWeight.Medium,
        fontSize = 14.sp,
        lineHeight = 22.sp,
        fontFeatureSettings = "tnum",
        platformStyle = arabicPlatformStyle,
    ),
    val mapAttribution: TextStyle = TextStyle(
        fontFamily = AlexandriaFontFamily,
        fontWeight = FontWeight.Normal,
        fontSize = 11.sp,
        lineHeight = 16.sp,
        platformStyle = arabicPlatformStyle,
    ),
)
