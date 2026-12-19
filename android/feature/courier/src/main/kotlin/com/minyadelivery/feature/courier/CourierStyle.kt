package com.minyadelivery.feature.courier

import androidx.compose.runtime.Composable
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.minyadelivery.core.designsystem.theme.MinyaTheme

/**
 * The courier card's text (owner's complaint 2026-12-19: lines too tight): weights 400 and 600 only, headline 17,
 * body 15, line height 1.7 for body and 1.5 for titles. Built on the design system's font.
 */
internal object CourierText {
    val headline: TextStyle
        @Composable get() = MinyaTheme.typography.body.copy(fontSize = 17.sp, lineHeight = (17 * 1.5).sp, fontWeight = FontWeight.SemiBold)

    val body: TextStyle
        @Composable get() = MinyaTheme.typography.body.copy(fontSize = 15.sp, lineHeight = (15 * 1.7).sp, fontWeight = FontWeight.Normal)

    val bodyStrong: TextStyle
        @Composable get() = body.copy(fontWeight = FontWeight.SemiBold)

    /** The big figure of a card: the arrival time, the price, the amount to collect. */
    val figure: TextStyle
        @Composable get() = MinyaTheme.typography.largeNumber.copy(fontSize = 32.sp, lineHeight = (32 * 1.5).sp, fontWeight = FontWeight.SemiBold)
}

/** Space between things inside one group and between groups of a card. */
internal object CourierSpace {
    val inGroup = 8.dp
    val betweenGroups = 24.dp
}
