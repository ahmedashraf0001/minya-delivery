package com.minyadelivery.customer

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.minyadelivery.core.designsystem.components.SecondaryButton
import com.minyadelivery.core.designsystem.components.YellowHeaderField
import com.minyadelivery.core.designsystem.theme.MinyaRadii
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme

@Composable
fun CustomerHomeScreen(
    viewModel: CustomerHomeViewModel,
    modifier: Modifier = Modifier,
) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    CustomerHomeContent(
        state = state,
        onSignOut = viewModel::onSignOut,
        modifier = modifier,
    )
}

@Composable
fun CustomerHomeContent(
    state: CustomerHomeUiState,
    onSignOut: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = MinyaTheme.colors

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(colors.bg)
            .navigationBarsPadding()
            .testTag("customer_home_root"),
    ) {
        Column(
            modifier = Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState()),
        ) {
            YellowHeaderField(
                badgeText = "${stringResource(R.string.app_name)} · ${stringResource(R.string.town_name)}",
                title = stringResource(R.string.customer_home_question),
                titleStyle = MinyaTheme.typography.homeQuestion,
                showRider = true,
            )

            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s20),
                verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s16),
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(MinyaRadii.card))
                        .background(colors.paper)
                        .padding(MinyaSpacing.s20),
                    verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
                ) {
                    Text(
                        text = stringResource(R.string.customer_ready_title),
                        style = MinyaTheme.typography.titleButton,
                        color = colors.ink,
                    )
                    Text(
                        text = stringResource(R.string.customer_ready_body),
                        style = MinyaTheme.typography.body,
                        color = colors.ink2,
                    )
                    if (state.formattedPhone.isNotBlank()) {
                        Text(
                            text = stringResource(R.string.customer_signed_in_phone, state.formattedPhone),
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
        ) {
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
