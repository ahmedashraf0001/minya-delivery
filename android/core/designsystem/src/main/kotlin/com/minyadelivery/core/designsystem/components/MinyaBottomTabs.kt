package com.minyadelivery.core.designsystem.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme

/** The picture of a bottom tab (design/v6): a bag for ordering, a list for orders, a person for the account. */
enum class TabIcon(val path: String) {
    ORDER("M7 8V7a5 5 0 0 1 10 0v1h3l-1 13H5L4 8zm2 0h6V7a3 3 0 0 0-6 0z"),
    ORDERS("M5.5 5h13a1.5 1.5 0 0 1 0 3h-13a1.5 1.5 0 0 1 0-3zm0 6h13a1.5 1.5 0 0 1 0 3h-13a1.5 1.5 0 0 1 0-3zm0 6h7a1.5 1.5 0 0 1 0 3h-7a1.5 1.5 0 0 1 0-3z"),
    ACCOUNT("M12 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM4 21c0-4.4 3.6-7 8-7s8 2.6 8 7z"),
}

data class MinyaTab(val label: String, val icon: TabIcon, val tag: String)

/**
 * Three fixed places at thumb reach: a picture and a word each, teal for the chosen one (the word says it too, in bold).
 * Sits on the surface colour with a thin line above it and takes the navigation bar's inset.
 */
@Composable
fun MinyaBottomTabs(tabs: List<MinyaTab>, selected: Int, onSelect: (Int) -> Unit, modifier: Modifier = Modifier) {
    val colors = MinyaTheme.colors
    Column(modifier.fillMaxWidth().background(colors.surface).navigationBarsPadding()) {
        Box(Modifier.fillMaxWidth().height(1.dp).background(colors.divider))
        Row(Modifier.fillMaxWidth().selectableGroup()) {
            tabs.forEachIndexed { i, tab ->
                val on = i == selected
                val tint = if (on) colors.teal else colors.ink2
                Column(
                    Modifier
                        .weight(1f)
                        .heightIn(min = 60.dp)
                        .selectable(selected = on, role = Role.Tab, onClick = { onSelect(i) })
                        .padding(vertical = MinyaSpacing.s4)
                        .testTag(tab.tag),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(2.dp, Alignment.CenterVertically),
                ) {
                    val path = remember(tab.icon) { PathParser().parsePathString(tab.icon.path).toPath() }
                    Canvas(Modifier.size(24.dp)) {
                        val k = size.width / 24f
                        withTransform({ scale(k, k, pivot = Offset.Zero) }) { drawPath(path, tint) }
                    }
                    Text(
                        tab.label,
                        style = MinyaTheme.typography.secondary.copy(fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal),
                        color = tint,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
    }
}
