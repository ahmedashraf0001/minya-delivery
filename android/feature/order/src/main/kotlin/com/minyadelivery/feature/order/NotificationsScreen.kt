package com.minyadelivery.feature.order

import android.text.format.DateUtils
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.minyadelivery.core.designsystem.components.FullScreenLoader
import com.minyadelivery.core.designsystem.components.MessageTone
import com.minyadelivery.core.designsystem.components.MinyaTopBar
import com.minyadelivery.core.designsystem.components.SecondaryButton
import com.minyadelivery.core.designsystem.components.Spot
import com.minyadelivery.core.designsystem.components.SpotIllustration
import com.minyadelivery.core.designsystem.components.StatusMessageBanner
import com.minyadelivery.core.designsystem.components.riseIn
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.AppNotification
import com.minyadelivery.core.domain.OrderApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class NotificationsUiState(
    val loading: Boolean = true,
    val items: List<AppNotification> = emptyList(),
    val error: Throwable? = null,
)

/** The inbox: loads the list, then marks everything read (the dots stay until the next visit). */
class NotificationsViewModel(private val orderApi: OrderApi) : ViewModel() {
    private val _uiState = MutableStateFlow(NotificationsUiState())
    val uiState: StateFlow<NotificationsUiState> = _uiState.asStateFlow()

    fun load() {
        viewModelScope.launch {
            _uiState.update { it.copy(loading = true, error = null) }
            orderApi.listNotifications().fold(
                onSuccess = { page ->
                    _uiState.update { it.copy(loading = false, items = page.items) }
                    if (page.unread > 0) orderApi.readNotifications()
                },
                onFailure = { err -> _uiState.update { it.copy(loading = false, error = err) } },
            )
        }
    }
}

@Composable
fun NotificationsScreen(
    viewModel: NotificationsViewModel,
    onBack: () -> Unit,
    onOpenOrder: (String) -> Unit,
    modifier: Modifier = Modifier,
    nowEpochMs: () -> Long = System::currentTimeMillis,
) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    val colors = MinyaTheme.colors
    val resources = LocalResources.current
    BackHandler(onBack = onBack)
    LaunchedEffect(Unit) { viewModel.load() }
    Column(modifier.fillMaxSize().background(colors.bg).navigationBarsPadding().testTag("notifications")) {
        MinyaTopBar(title = stringResource(R.string.notifications_title), onBack = onBack)
        when {
            state.loading && state.items.isEmpty() ->
                FullScreenLoader(stringResource(R.string.notifications_loading), Modifier.weight(1f))

            state.error != null && state.items.isEmpty() -> {
                val msg = OrderCopy.mapApiError(resources, state.error!!)
                Column(
                    Modifier.fillMaxWidth().padding(MinyaSpacing.screenMargin),
                    verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
                ) {
                    StatusMessageBanner(
                        tone = if (msg.isOffline) MessageTone.OFFLINE else MessageTone.ERROR,
                        title = msg.title,
                        body = msg.body,
                    )
                    SecondaryButton(stringResource(R.string.notifications_retry), viewModel::load, Modifier.fillMaxWidth())
                }
            }

            state.items.isEmpty() -> Column(
                Modifier.fillMaxWidth().weight(1f).padding(MinyaSpacing.screenMargin),
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                SpotIllustration(Spot.BELL, Modifier.riseIn(0))
                Text(
                    stringResource(R.string.notifications_empty_title),
                    style = MinyaTheme.typography.screenQuestion,
                    color = colors.ink,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.padding(top = MinyaSpacing.s20).riseIn(1),
                )
                Text(
                    stringResource(R.string.notifications_empty_body),
                    style = MinyaTheme.typography.body,
                    color = colors.ink2,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.padding(top = MinyaSpacing.s8).riseIn(2),
                )
            }

            else -> LazyColumn(Modifier.weight(1f).padding(horizontal = MinyaSpacing.screenMargin)) {
                itemsIndexed(state.items, key = { _, n -> n.id }) { index, n ->
                    NotificationRow(
                        n,
                        whenText = DateUtils.getRelativeTimeSpanString(n.createdAtEpochMs, nowEpochMs(), DateUtils.MINUTE_IN_MILLIS).toString(),
                        onClick = n.orderId?.let { id -> { onOpenOrder(id) } },
                        modifier = Modifier.riseIn(minOf(index, 6)),
                    )
                    if (index < state.items.lastIndex) HorizontalDivider(color = colors.divider)
                }
            }
        }
    }
}

@Composable
private fun NotificationRow(n: AppNotification, whenText: String, onClick: (() -> Unit)?, modifier: Modifier = Modifier) {
    val colors = MinyaTheme.colors
    Row(
        modifier
            .fillMaxWidth()
            .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier)
            .padding(vertical = MinyaSpacing.s12)
            .testTag("notification_row"),
        horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
    ) {
        // Unread: a teal dot and a bold title; read: no dot. The word is said for screen readers too.
        Box(Modifier.padding(top = 9.dp).size(10.dp).clip(CircleShape).background(if (n.read) colors.bg else colors.teal))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                n.title,
                style = MinyaTheme.typography.body.copy(fontWeight = if (n.read) FontWeight.Normal else FontWeight.SemiBold),
                color = colors.ink,
            )
            Text(n.body, style = MinyaTheme.typography.secondary, color = colors.ink2)
            Text(
                if (n.read) whenText else "${stringResource(R.string.notifications_new)} · $whenText",
                style = MinyaTheme.typography.secondary,
                color = if (n.read) colors.ink2 else colors.teal,
            )
        }
    }
}
