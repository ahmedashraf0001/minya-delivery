package com.minyadelivery.core.designsystem.components

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme

/** A text button in teal (or red): "مش دلوقتي", "اتصل بكريم". 48 tall. */
@Composable
fun TextLinkButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    destructive: Boolean = false,
) {
    Box(
        modifier = modifier
            .heightIn(min = MinyaSpacing.minTouchTarget)
            .clickable(role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = text,
            style = MinyaTheme.typography.titleButton.copy(fontSize = MinyaTheme.typography.body.fontSize),
            color = if (destructive) MinyaTheme.colors.red else MinyaTheme.colors.teal,
        )
    }
}

/**
 * One message and one action: a permission asked for, a closed shop, no internet, an update needed.
 * Picture, question and body rise in one after the other; the buttons sit at the bottom.
 * [centered] puts everything in the middle (states); otherwise text starts at the edge (permissions).
 */
@Composable
fun MessageScreen(
    spot: Spot,
    title: String,
    body: String,
    action: String,
    onAction: () -> Unit,
    modifier: Modifier = Modifier,
    secondary: String? = null,
    onSecondary: () -> Unit = {},
    centered: Boolean = true,
    actionLoading: Boolean = false,
) {
    val colors = MinyaTheme.colors
    val align = if (centered) Alignment.CenterHorizontally else Alignment.Start
    val textAlign = if (centered) TextAlign.Center else TextAlign.Start
    Column(
        modifier
            .fillMaxSize()
            .background(colors.bg)
            .statusBarsPadding()
            .navigationBarsPadding(),
    ) {
        Column(
            Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = MinyaSpacing.screenMargin),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = align,
        ) {
            Spacer(Modifier.weight(1f, fill = false).heightIn(min = MinyaSpacing.s32))
            SpotIllustration(
                spot,
                Modifier
                    .riseIn(0)
                    .then(if (centered) Modifier else Modifier.align(Alignment.CenterHorizontally)),
            )
            Text(
                text = title,
                style = MinyaTheme.typography.screenQuestion,
                color = colors.ink,
                textAlign = textAlign,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = MinyaSpacing.s24)
                    .riseIn(1)
                    .semantics { heading() }
                    .testTag("message_title"),
            )
            Text(
                text = body,
                style = MinyaTheme.typography.body,
                color = colors.ink2,
                textAlign = textAlign,
                modifier = Modifier.fillMaxWidth().padding(top = MinyaSpacing.s8).riseIn(2),
            )
        }
        Column(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s12)
                .riseIn(3),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s4),
        ) {
            PrimaryButton(
                text = action,
                onClick = onAction,
                loading = actionLoading,
                modifier = Modifier.fillMaxWidth().testTag("message_action"),
            )
            if (secondary != null) {
                TextLinkButton(secondary, onSecondary, Modifier.fillMaxWidth().testTag("message_secondary"))
            }
        }
    }
}
