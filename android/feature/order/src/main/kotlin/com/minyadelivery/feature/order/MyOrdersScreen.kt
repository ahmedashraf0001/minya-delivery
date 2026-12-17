package com.minyadelivery.feature.order

import com.minyadelivery.core.designsystem.components.RiderLoader
import com.minyadelivery.core.designsystem.components.riseIn
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.minyadelivery.core.designsystem.components.MessageTone
import com.minyadelivery.core.designsystem.components.MinyaTopBar
import com.minyadelivery.core.designsystem.components.OtherIllustration
import com.minyadelivery.core.designsystem.components.PrimaryButton
import com.minyadelivery.core.designsystem.components.StateBadge
import com.minyadelivery.core.designsystem.components.StatusMessageBanner
import com.minyadelivery.core.designsystem.theme.MinyaRadii
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.MoneyFormatter
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.OrderSummary

@Composable
fun MyOrdersScreen(
    viewModel: MyOrdersViewModel,
    onBack: () -> Unit,
    onOpenOrder: (String) -> Unit,
    onStartNewOrder: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    BackHandler(onBack = onBack)

    MyOrdersContent(
        state = state,
        onRetry = viewModel::refresh,
        onOpenOrder = onOpenOrder,
        onStartNewOrder = onStartNewOrder,
        modifier = modifier,
    )
}

@Composable
fun MyOrdersContent(
    state: MyOrdersUiState,
    onRetry: () -> Unit,
    onOpenOrder: (String) -> Unit,
    onStartNewOrder: () -> Unit,
    modifier: Modifier = Modifier,
    nowEpochMs: () -> Long = System::currentTimeMillis,
) {
    val colors = MinyaTheme.colors
    val resources = LocalResources.current

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(colors.bg)
            .navigationBarsPadding()
            .testTag("my_orders_root"),
    ) {
        MinyaTopBar(
            title = stringResource(R.string.order_my_orders_title),
            onBack = null,
        )

        when {
            state.isLoading -> {
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .padding(MinyaSpacing.s24),
                    contentAlignment = Alignment.Center,
                ) {
                    RiderLoader(label = stringResource(R.string.order_my_orders_loading), modifier = Modifier.riseIn())
                }
            }

            state.error != null -> {
                Column(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .padding(MinyaSpacing.screenMargin),
                    verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s16),
                ) {
                    val msg = OrderCopy.mapApiError(resources, state.error)
                    StatusMessageBanner(
                        tone = if (msg.isOffline) MessageTone.OFFLINE else MessageTone.ERROR,
                        title = msg.title,
                        body = msg.body,
                        modifier = Modifier.testTag("my_orders_error_banner"),
                    )
                    PrimaryButton(
                        text = stringResource(R.string.order_retry),
                        onClick = onRetry,
                        modifier = Modifier.testTag("my_orders_retry_button"),
                    )
                }
            }

            state.orders.isEmpty() -> {
                Column(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .padding(MinyaSpacing.s24)
                        .testTag("my_orders_empty"),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center,
                ) {
                    OtherIllustration(modifier = Modifier.size(96.dp))
                    Text(
                        text = stringResource(R.string.order_my_orders_empty_title),
                        style = MinyaTheme.typography.screenQuestion,
                        color = colors.ink,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.padding(top = MinyaSpacing.s16),
                    )
                    Text(
                        text = stringResource(R.string.order_my_orders_empty_body),
                        style = MinyaTheme.typography.body,
                        color = colors.ink2,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.padding(top = MinyaSpacing.s8, bottom = MinyaSpacing.s24),
                    )
                    PrimaryButton(
                        text = stringResource(R.string.order_write_order),
                        onClick = onStartNewOrder,
                        modifier = Modifier.testTag("my_orders_new_order_button"),
                    )
                }
            }

            else -> {
                LazyColumn(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth(),
                    contentPadding = PaddingValues(
                        horizontal = MinyaSpacing.screenMargin,
                        vertical = MinyaSpacing.s12,
                    ),
                    verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
                ) {
                    val now = nowEpochMs()
                    val (past, live) = state.orders.partition { it.state.isTerminal }
                    if (live.isNotEmpty()) {
                        item(key = "live_header") { GroupTitle(stringResource(R.string.order_my_orders_live)) }
                        items(live, key = { it.id }) { item ->
                            LiveOrderCard(order = item, now = now, onClick = { onOpenOrder(item.id) })
                        }
                    }
                    if (past.isNotEmpty()) {
                        if (live.isNotEmpty()) item(key = "past_header") { GroupTitle(stringResource(R.string.order_my_orders_past)) }
                        items(past, key = { it.id }) { item ->
                            PastOrderRow(order = item, now = now, onClick = { onOpenOrder(item.id) })
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun GroupTitle(text: String) {
    Text(text, style = MinyaTheme.typography.bodyBold, color = MinyaTheme.colors.ink2, modifier = Modifier.padding(top = MinyaSpacing.s4))
}

private fun dateLabel(time: ArabicTime, createdAt: String, now: Long): String =
    ArabicTime.parseIso(createdAt)?.let { time.dayAndTime(it, now) }.orEmpty()

/** The running order: a card with its state, what was asked, and when. */
@Composable
private fun LiveOrderCard(
    order: OrderSummary,
    now: Long,
    onClick: () -> Unit,
) {
    val colors = MinyaTheme.colors
    val resources = LocalResources.current
    val presentation = OrderCopy.statePresentation(resources, order)
    val date = dateLabel(rememberArabicTime(), order.createdAt, now)

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(MinyaRadii.card))
            .background(colors.yellow)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(MinyaSpacing.s16)
            .testTag("order_history_item_${order.id}"),
        verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            StateBadge(label = presentation.badge, tone = presentation.tone)
            Text(
                text = MoneyFormatter.formatEgp(order.displayTotalPiastres),
                style = MinyaTheme.typography.tabularBody,
                color = colors.onYellow,
                maxLines = 1,
                softWrap = false,
            )
        }
        Text(
            text = order.requestText,
            style = MinyaTheme.typography.bodyBold,
            color = colors.onYellow,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
        if (date.isNotBlank()) {
            Text(text = date, style = MinyaTheme.typography.secondaryTabular, color = colors.onYellow)
        }
    }
}

/** A finished order on one short row: what, when, and how it ended with the amount. */
@Composable
private fun PastOrderRow(
    order: OrderSummary,
    now: Long,
    onClick: () -> Unit,
) {
    val colors = MinyaTheme.colors
    val resources = LocalResources.current
    val presentation = OrderCopy.statePresentation(resources, order)
    val date = dateLabel(rememberArabicTime(), order.createdAt, now)

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 72.dp)
            .clip(RoundedCornerShape(MinyaRadii.control))
            .background(colors.paper)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = MinyaSpacing.s16, vertical = MinyaSpacing.s12)
            .testTag("order_history_item_${order.id}"),
        horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                text = order.requestText,
                style = MinyaTheme.typography.bodyBold,
                color = colors.ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (date.isNotBlank()) {
                Text(text = date, style = MinyaTheme.typography.secondaryTabular, color = colors.ink2)
            }
        }
        Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s4)) {
            StateBadge(label = presentation.badge, tone = presentation.tone)
            if (order.state != OrderState.CANCELLED) {
                Text(
                    text = MoneyFormatter.formatEgp(order.displayTotalPiastres),
                    style = MinyaTheme.typography.secondaryTabular,
                    color = colors.ink2,
                    maxLines = 1,
                    softWrap = false,
                )
            }
        }
    }
}
