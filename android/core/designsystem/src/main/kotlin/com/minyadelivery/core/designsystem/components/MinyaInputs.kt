package com.minyadelivery.core.designsystem.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.minyadelivery.core.designsystem.theme.MinyaRadii
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme

/**
 * Paper-surface input field (Direction A). Supports optional LTR numeric prefix (e.g. "+20").
 */
@Composable
fun MinyaTextField(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    placeholder: String,
    modifier: Modifier = Modifier,
    inputModifier: Modifier = Modifier,
    prefix: String? = null,
    isError: Boolean = false,
    enabled: Boolean = true,
    forceLtrInput: Boolean = false,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    keyboardActions: KeyboardActions = KeyboardActions.Default,
) {
    val colors = MinyaTheme.colors
    var isFocused by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(MinyaRadii.control)

    val borderColor = when {
        isError -> colors.red
        isFocused -> colors.teal
        else -> null
    }
    val containerBg = if (isFocused) colors.surface else colors.paper

    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
    ) {
        Text(
            text = label,
            style = MinyaTheme.typography.bodyBold,
            color = colors.ink,
        )

        val containerMod = Modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = MinyaSpacing.primaryButtonHeight)
            .clip(shape)
            .background(containerBg)
            .let { mod ->
                if (borderColor != null) mod.border(2.dp, borderColor, shape) else mod
            }

        val inputDirection = if (forceLtrInput) LayoutDirection.Ltr else LocalLayoutDirection.current
        CompositionLocalProvider(LocalLayoutDirection provides inputDirection) {
            Row(
                modifier = containerMod.padding(horizontal = MinyaSpacing.s12, vertical = MinyaSpacing.s8),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
            ) {
                if (!prefix.isNullOrEmpty()) {
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(10.dp))
                            .background(colors.paperPress)
                            .padding(horizontal = MinyaSpacing.s12, vertical = MinyaSpacing.s8),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = prefix,
                            style = MinyaTheme.typography.tabularBody,
                            color = colors.ink,
                        )
                    }
                }

                BasicTextField(
                    value = value,
                    onValueChange = onValueChange,
                    enabled = enabled,
                    singleLine = true,
                    textStyle = MinyaTheme.typography.tabularBody.copy(
                        color = if (isError) colors.red else colors.ink,
                    ),
                    cursorBrush = SolidColor(colors.teal),
                    keyboardOptions = keyboardOptions,
                    keyboardActions = keyboardActions,
                    modifier = inputModifier
                        .weight(1f)
                        .onFocusChanged { isFocused = it.isFocused },
                    decorationBox = { innerTextField ->
                        Box(
                            modifier = Modifier.fillMaxWidth(),
                            contentAlignment = Alignment.CenterStart,
                        ) {
                            if (value.isEmpty()) {
                                Text(
                                    text = placeholder,
                                    style = MinyaTheme.typography.tabularBody,
                                    color = colors.ink2,
                                )
                            }
                            innerTextField()
                        }
                    },
                )
            }
        }
    }
}

/**
 * 6-digit OTP code input with tactile paper boxes, Western tabular digits,
 * SMS OTP autofill semantics, and graceful scaling at 360dp and large font sizes.
 */
@Composable
fun OtpCodeField(
    code: String,
    onCodeChange: (String) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    inputModifier: Modifier = Modifier,
    length: Int = 6,
    isError: Boolean = false,
    enabled: Boolean = true,
    onDone: () -> Unit = {},
) {
    val colors = MinyaTheme.colors
    var isFocused by remember { mutableStateOf(false) }

    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
    ) {
        Text(
            text = label,
            style = MinyaTheme.typography.bodyBold,
            color = colors.ink,
        )

        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
            BasicTextField(
                value = code,
                onValueChange = onCodeChange,
                enabled = enabled,
                singleLine = true,
                keyboardOptions = KeyboardOptions(
                    keyboardType = KeyboardType.NumberPassword,
                    imeAction = ImeAction.Done,
                ),
                keyboardActions = KeyboardActions(onDone = { onDone() }),
                modifier = inputModifier
                    .fillMaxWidth()
                    .onFocusChanged { isFocused = it.isFocused }
                    .semantics {
                        contentType = ContentType.SmsOtpCode
                    },
                decorationBox = {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        val activeIndex = code.length.coerceAtMost(length - 1)
                        for (i in 0 until length) {
                            val digit = code.getOrNull(i)?.toString().orEmpty()
                            val isActive = isFocused && i == activeIndex && enabled
                            val shape = RoundedCornerShape(MinyaRadii.control)
                            val boxBg = when {
                                isError -> colors.redSoft
                                digit.isNotEmpty() || isActive -> colors.surface
                                else -> colors.paper
                            }
                            val borderColor = when {
                                isError -> colors.red
                                isActive -> colors.teal
                                digit.isNotEmpty() -> colors.ink
                                else -> null
                            }
                            Box(
                                modifier = Modifier
                                    .weight(1f)
                                    .defaultMinSize(minHeight = 56.dp)
                                    .clip(shape)
                                    .background(boxBg)
                                    .let { mod ->
                                        if (borderColor != null) mod.border(2.dp, borderColor, shape) else mod
                                    }
                                    .padding(vertical = MinyaSpacing.s8)
                                    .testTag("otp_cell_$i"),
                                contentAlignment = Alignment.Center,
                            ) {
                                Text(
                                    text = digit,
                                    style = MinyaTheme.typography.titleButton.copy(
                                        fontFeatureSettings = "tnum",
                                    ),
                                    color = if (isError) colors.red else colors.ink,
                                    textAlign = TextAlign.Center,
                                    maxLines = 1,
                                    softWrap = false,
                                )
                            }
                        }
                    }
                },
            )
        }
    }
}
