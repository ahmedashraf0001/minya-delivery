package com.minyadelivery.feature.order

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.unit.dp

/**
 * The arrow at the end of a tappable row. The screens read right to left, so it points left, always: drawn here
 * instead of written as the character «‹», which the bidirectional algorithm mirrors to «›» in Arabic text.
 */
@Composable
internal fun ChevronEnd(modifier: Modifier = Modifier) {
    val color = MinyaTheme.colors.ink2
    Canvas(modifier.size(20.dp)) {
        val w = size.width
        val h = size.height
        val stroke = 2.dp.toPx()
        val tip = Offset(w * 0.34f, h * 0.5f)
        drawLine(color, Offset(w * 0.66f, h * 0.2f), tip, strokeWidth = stroke, cap = StrokeCap.Round)
        drawLine(color, tip, Offset(w * 0.66f, h * 0.8f), strokeWidth = stroke, cap = StrokeCap.Round)
    }
}
