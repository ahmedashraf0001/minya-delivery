package com.minyadelivery.courier

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.minyadelivery.core.designsystem.components.PrimaryButton
import com.minyadelivery.core.designsystem.components.SecondaryButton
import com.minyadelivery.core.designsystem.components.YellowHeaderField
import com.minyadelivery.core.designsystem.theme.MinyaRadii
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme

@Composable
fun CourierOffShiftScreen(
    viewModel: CourierHomeViewModel,
    modifier: Modifier = Modifier,
    starting: Boolean = false,
    notice: String? = null,
    onStartShift: (() -> Unit)? = null,
) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    CourierOffShiftContent(
        state = state,
        onSignOut = viewModel::onSignOut,
        modifier = modifier,
        starting = starting,
        notice = notice,
        onStartShift = onStartShift,
    )
}

@Composable
fun CourierOffShiftContent(
    state: CourierOffShiftUiState,
    onSignOut: () -> Unit,
    modifier: Modifier = Modifier,
    starting: Boolean = false,
    notice: String? = null,
    onStartShift: (() -> Unit)? = null,
) {
    val colors = MinyaTheme.colors

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(colors.bg)
            .navigationBarsPadding()
            .testTag("courier_off_shift_root"),
    ) {
        Column(
            modifier = Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState()),
        ) {
            YellowHeaderField(
                badgeText = "${stringResource(R.string.app_name)} · ${stringResource(R.string.town_name)}",
                title = stringResource(R.string.courier_off_shift_title),
                titleStyle = MinyaTheme.typography.screenQuestion,
                showRider = true,
            )

            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s20),
                verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s16),
            ) {
                // Status card with non-colour-only shape + word indicator
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(MinyaRadii.card))
                        .background(colors.paper)
                        .padding(MinyaSpacing.s20),
                    verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
                ) {
                    Row(
                        modifier = Modifier
                            .clip(RoundedCornerShape(12.dp))
                            .background(colors.paperPress)
                            .padding(horizontal = MinyaSpacing.s12, vertical = MinyaSpacing.s4),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
                    ) {
                        Box(
                            modifier = Modifier
                                .size(10.dp)
                                .clip(CircleShape)
                                .background(colors.ink2),
                        )
                        Text(
                            text = stringResource(R.string.courier_off_shift_badge),
                            style = MinyaTheme.typography.secondary,
                            color = colors.ink,
                        )
                    }

                    Text(
                        text = stringResource(R.string.courier_off_shift_card_title),
                        style = MinyaTheme.typography.titleButton,
                        color = colors.ink,
                    )
                    Text(
                        text = stringResource(R.string.courier_off_shift_card_body),
                        style = MinyaTheme.typography.body,
                        color = colors.ink2,
                    )
                    if (state.formattedPhone.isNotBlank()) {
                        Text(
                            text = stringResource(R.string.courier_signed_in_phone, state.formattedPhone),
                            style = MinyaTheme.typography.secondaryTabular,
                            color = colors.teal,
                        )
                    }
                }
            }
        }

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s16),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
        ) {
            if (notice != null) {
                Text(
                    text = notice,
                    style = MinyaTheme.typography.bodyBold,
                    color = colors.red,
                    modifier = Modifier.fillMaxWidth().testTag("courier_shift_notice"),
                )
            }
            if (onStartShift != null) {
                PrimaryButton(
                    text = stringResource(R.string.courier_shift_start),
                    onClick = onStartShift,
                    loading = starting,
                    enabled = !state.isSigningOut,
                    modifier = Modifier.fillMaxWidth().testTag("courier_start_shift"),
                )
            }
            SecondaryButton(
                text = stringResource(
                    if (state.isSigningOut) R.string.signing_out else R.string.action_sign_out,
                ),
                onClick = onSignOut,
                enabled = !state.isSigningOut,
                destructive = true,
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("sign_out_button"),
            )
        }
    }
}
