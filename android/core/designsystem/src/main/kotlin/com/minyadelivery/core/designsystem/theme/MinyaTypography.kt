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
        fontSize = 28.sp,
        lineHeight = 40.sp,
        platformStyle = arabicPlatformStyle,
    ),
    val screenQuestion: TextStyle = TextStyle(
        fontFamily = AlexandriaFontFamily,
        fontWeight = FontWeight.Bold,
        fontSize = 24.sp,
        lineHeight = 34.sp,
        platformStyle = arabicPlatformStyle,
    ),
    val largeNumber: TextStyle = TextStyle(
        fontFamily = AlexandriaFontFamily,
        fontWeight = FontWeight.Bold,
        fontSize = 36.sp,
        lineHeight = 46.sp,
        fontFeatureSettings = "tnum",
        platformStyle = arabicPlatformStyle,
    ),
    val titleButton: TextStyle = TextStyle(
        fontFamily = AlexandriaFontFamily,
        fontWeight = FontWeight.Bold,
        fontSize = 18.sp,
        lineHeight = 28.sp,
        platformStyle = arabicPlatformStyle,
    ),
    val body: TextStyle = TextStyle(
        fontFamily = AlexandriaFontFamily,
        fontWeight = FontWeight.Normal,
        fontSize = 16.sp,
        lineHeight = 26.sp,
        platformStyle = arabicPlatformStyle,
    ),
    /** The courier card (v9): headline 17 on 1.5, body 15 on 1.7, weights 400 and 600 only. */
    val cardHeadline: TextStyle = TextStyle(
        fontFamily = AlexandriaFontFamily,
        fontWeight = FontWeight.SemiBold,
        fontSize = 17.sp,
        lineHeight = 25.5.sp,
        platformStyle = arabicPlatformStyle,
    ),
    val cardBody: TextStyle = TextStyle(
        fontFamily = AlexandriaFontFamily,
        fontWeight = FontWeight.Normal,
        fontSize = 15.sp,
        lineHeight = 25.5.sp,
        platformStyle = arabicPlatformStyle,
    ),
    val cardBodyStrong: TextStyle = TextStyle(
        fontFamily = AlexandriaFontFamily,
        fontWeight = FontWeight.SemiBold,
        fontSize = 15.sp,
        lineHeight = 25.5.sp,
        platformStyle = arabicPlatformStyle,
    ),
    /** The big figure of a card: arrival time, price, amount to collect. */
    val cardFigure: TextStyle = TextStyle(
        fontFamily = AlexandriaFontFamily,
        fontWeight = FontWeight.SemiBold,
        fontSize = 32.sp,
        lineHeight = 48.sp,
        fontFeatureSettings = "tnum",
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
