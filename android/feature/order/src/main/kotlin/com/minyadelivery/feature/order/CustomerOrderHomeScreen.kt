package com.minyadelivery.feature.order

import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.minyadelivery.core.designsystem.components.BellButton
import com.minyadelivery.core.designsystem.components.FoodIllustration
import com.minyadelivery.core.designsystem.components.GroceryIllustration
import com.minyadelivery.core.designsystem.components.MessageTone
import com.minyadelivery.core.designsystem.components.PapersIllustration
import com.minyadelivery.core.designsystem.components.PartsIllustration
import com.minyadelivery.core.designsystem.components.PrimaryButton
import com.minyadelivery.core.designsystem.components.SceneHouse
import com.minyadelivery.core.designsystem.components.ScenePhone
import com.minyadelivery.core.designsystem.components.SceneReceipt
import com.minyadelivery.core.designsystem.components.SceneRider
import com.minyadelivery.core.designsystem.components.SceneRoad
import com.minyadelivery.core.designsystem.components.SceneWritingNote
import com.minyadelivery.core.designsystem.components.SecondaryButton
import com.minyadelivery.core.designsystem.components.SetupField
import com.minyadelivery.core.designsystem.components.Spot
import com.minyadelivery.core.designsystem.components.SpotIllustration
import com.minyadelivery.core.designsystem.components.StatusMessageBanner
import com.minyadelivery.core.designsystem.components.TextLinkButton
import com.minyadelivery.core.designsystem.components.riseIn
import com.minyadelivery.core.designsystem.theme.MinyaRadii
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.MoneyFormatter
import com.minyadelivery.core.domain.OrderAction
import com.minyadelivery.core.domain.OrderCategory
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.OrderSummary

/**
 * Category hints ONLY pre-fill the placeholder on Request Step 1; never sent as data to the server.
 */
enum class HomeCategoryPrompt(
    @StringRes val titleRes: Int,
    @StringRes val hintRes: Int,
    val testTag: String,
    /** Shapes step 1 of the request (design/v7). */
    val category: OrderCategory,
) {
    FOOD(R.string.order_home_cat_food_title, R.string.order_req_food_hint, "category_food", OrderCategory.FOOD),
    GROCERY(R.string.order_home_cat_grocery_title, R.string.order_home_cat_grocery_hint, "category_grocery", OrderCategory.GROCERY),
    PARTS(R.string.order_home_cat_parts_title, R.string.order_req_part_name_hint, "category_parts", OrderCategory.PARTS),
    PAPERS(R.string.order_home_cat_papers_title, R.string.order_req_papers_hint, "category_papers", OrderCategory.PAPERS),
}

@Composable
fun CustomerOrderHomeScreen(
    viewModel: CustomerOrderHomeViewModel,
    onWriteOrder: () -> Unit,
    onSelectCategory: (HomeCategoryPrompt) -> Unit,
    onOpenAddressPicker: () -> Unit,
    onOpenOrderDetail: (String) -> Unit,
    modifier: Modifier = Modifier,
    closedNotice: String? = null,
    unreadNotifications: Int = 0,
    onOpenNotifications: (() -> Unit)? = null,
) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    CustomerOrderHomeContent(
        state = state,
        onWriteOrder = onWriteOrder,
        onSelectCategory = onSelectCategory,
        onOpenAddressPicker = onOpenAddressPicker,
        onOpenOrderDetail = onOpenOrderDetail,
        onRetry = viewModel::refresh,
        closedNotice = closedNotice,
        unreadNotifications = unreadNotifications,
        onOpenNotifications = onOpenNotifications,
        modifier = modifier,
    )
}

/**
 * Home (design/v6 home, home-live): with an order running, that order is the whole screen and the field opens it;
 * otherwise the question and the categories, which are the only way in. The bell is the only round thing on the yellow.
 */
@Composable
fun CustomerOrderHomeContent(
    state: CustomerOrderHomeUiState,
    onWriteOrder: () -> Unit,
    onSelectCategory: (HomeCategoryPrompt) -> Unit,
    onOpenAddressPicker: () -> Unit,
    onOpenOrderDetail: (String) -> Unit,
    onRetry: () -> Unit,
    modifier: Modifier = Modifier,
    /** The closed card text (string closed_card) while outside the opening hours. */
    closedNotice: String? = null,
    unreadNotifications: Int = 0,
    onOpenNotifications: (() -> Unit)? = null,
) {
    val addressLabel = state.currentAddress?.let { addr ->
        addr.zoneName?.let { "$it · ${addr.street}" } ?: addr.street
    } ?: stringResource(R.string.order_home_select_address)
    val address: @Composable () -> Unit = { HomeAddress(addressLabel, onOpenAddressPicker) }
    val bell: (@Composable () -> Unit)? = onOpenNotifications?.let { open ->
        {
            BellButton(
                unread = unreadNotifications,
                label = if (unreadNotifications > 0) stringResource(R.string.notifications_open_unread, unreadNotifications) else stringResource(R.string.notifications_open),
                onClick = open,
                modifier = Modifier.testTag("home_notifications_button"),
            )
        }
    }
    val running = state.runningOrder
    if (running != null) {
        RunningOrderHome(running, address, bell, onOpenOrderDetail, onWriteOrder, modifier)
    } else {
        StartHome(state, address, bell, closedNotice, onWriteOrder, onSelectCategory, onRetry, modifier)
    }
}

/** The delivery address on the yellow: plain words after a teal dot; a tap opens the picker. */
@Composable
private fun HomeAddress(label: String, onClick: () -> Unit) {
    val colors = MinyaTheme.colors
    Row(
        Modifier
            .heightIn(min = MinyaSpacing.minTouchTarget)
            .clip(RoundedCornerShape(MinyaRadii.control))
            .clickable(role = Role.Button, onClick = onClick)
            .padding(end = MinyaSpacing.s8)
            .testTag("home_address_pill"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
    ) {
        Box(Modifier.size(8.dp).clip(CircleShape).background(colors.teal))
        Text(label, style = MinyaTheme.typography.bodyBold, color = colors.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun StartHome(
    state: CustomerOrderHomeUiState,
    address: @Composable () -> Unit,
    bell: (@Composable () -> Unit)?,
    closedNotice: String?,
    onWriteOrder: () -> Unit,
    onSelectCategory: (HomeCategoryPrompt) -> Unit,
    onRetry: () -> Unit,
    modifier: Modifier,
) {
    val colors = MinyaTheme.colors
    val resources = LocalResources.current
    val large = LocalDensity.current.fontScale > 1.35f
    Column(
        modifier
            .fillMaxSize()
            .background(colors.bg)
            .verticalScroll(rememberScrollState())
            .testTag("customer_home_root"),
    ) {
        SetupField(
            leading = address,
            trailing = bell,
            title = stringResource(R.string.order_home_question),
            titleStyle = MinyaTheme.typography.homeQuestion,
            sceneHeight = 150.dp,
        ) {
            SceneRoad()
            SceneRider(0.5f)
        }
        Column(
            Modifier.fillMaxWidth().padding(MinyaSpacing.screenMargin),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
        ) {
            if (closedNotice != null) {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .riseIn(0)
                        .clip(RoundedCornerShape(MinyaRadii.card))
                        .background(colors.paper)
                        .padding(MinyaSpacing.s12)
                        .testTag("home_closed"),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
                ) {
                    SpotIllustration(Spot.MOON, size = 56.dp)
                    Text(closedNotice, style = MinyaTheme.typography.body, color = colors.ink, modifier = Modifier.weight(1f))
                }
            }
            state.dueFinePiastres?.let { due ->
                Text(
                    stringResource(R.string.order_home_fine_notice, MoneyFormatter.formatEgp(due)),
                    style = MinyaTheme.typography.body,
                    color = colors.ink,
                    modifier = Modifier
                        .fillMaxWidth()
                        .riseIn(0)
                        .clip(RoundedCornerShape(MinyaRadii.card))
                        .background(colors.paper)
                        .padding(MinyaSpacing.s16)
                        .testTag("home_fine_notice"),
                )
            }
            if (state.error != null) {
                val msg = OrderCopy.mapApiError(resources, state.error)
                StatusMessageBanner(
                    tone = if (msg.isOffline) MessageTone.OFFLINE else MessageTone.ERROR,
                    title = msg.title,
                    body = msg.body,
                    modifier = Modifier.testTag("home_error_banner"),
                )
                SecondaryButton(
                    text = stringResource(R.string.order_retry),
                    onClick = onRetry,
                    modifier = Modifier.fillMaxWidth().testTag("home_retry_button"),
                )
            }
            val cards = HomeCategoryPrompt.entries
            if (large) {
                cards.forEachIndexed { i, c -> CategoryCard(c, i, onSelectCategory, Modifier.fillMaxWidth()) }
            } else {
                cards.chunked(2).forEachIndexed { row, pair ->
                    Row(horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12)) {
                        pair.forEachIndexed { k, c -> CategoryCard(c, row * 2 + k, onSelectCategory, Modifier.weight(1f)) }
                    }
                }
            }
            WriteOtherCard(
                text = stringResource(if (state.hasSavedDraft) R.string.order_home_continue_draft else R.string.order_home_write_other),
                onClick = onWriteOrder,
                modifier = Modifier.riseIn(cards.size),
            )
        }
    }
}

/** One word and one picture standing on the card's lower edge. The middle two are teal-soft, like the mockup. */
@Composable
private fun CategoryCard(category: HomeCategoryPrompt, index: Int, onSelect: (HomeCategoryPrompt) -> Unit, modifier: Modifier) {
    val colors = MinyaTheme.colors
    Box(
        modifier
            .riseIn(index)
            .heightIn(min = 104.dp)
            .clip(RoundedCornerShape(MinyaRadii.card))
            .background(if (index == 1 || index == 2) colors.tealSoft else colors.paper)
            .clickable(role = Role.Button) { onSelect(category) }
            .testTag(category.testTag),
    ) {
        Text(
            stringResource(category.titleRes),
            style = MinyaTheme.typography.bodyBold,
            color = colors.ink,
            modifier = Modifier.align(Alignment.TopStart).padding(start = 14.dp, top = MinyaSpacing.s12, end = 14.dp, bottom = 64.dp),
        )
        val art = Modifier.align(Alignment.BottomEnd).padding(end = MinyaSpacing.s12).offset(y = 4.dp).size(64.dp)
        when (category) {
            HomeCategoryPrompt.FOOD -> FoodIllustration(art)
            HomeCategoryPrompt.GROCERY -> GroceryIllustration(art)
            HomeCategoryPrompt.PARTS -> PartsIllustration(art)
            HomeCategoryPrompt.PAPERS -> PapersIllustration(art)
        }
    }
}

/** Anything else: a dashed card that opens the request with no hint. */
@Composable
private fun WriteOtherCard(text: String, onClick: () -> Unit, modifier: Modifier) {
    val colors = MinyaTheme.colors
    val dash = colors.paperPress
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = 72.dp)
            .clip(RoundedCornerShape(MinyaRadii.card))
            .background(colors.surface)
            .drawBehind {
                val w = 2.dp.toPx()
                drawRoundRect(
                    dash,
                    topLeft = androidx.compose.ui.geometry.Offset(w / 2, w / 2),
                    size = androidx.compose.ui.geometry.Size(size.width - w, size.height - w),
                    cornerRadius = CornerRadius(MinyaRadii.card.toPx()),
                    style = Stroke(w, pathEffect = PathEffect.dashPathEffect(floatArrayOf(8.dp.toPx(), 6.dp.toPx()))),
                )
            }
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = MinyaSpacing.s16, vertical = MinyaSpacing.s12)
            .testTag("home_write_order_button"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(text, style = MinyaTheme.typography.bodyBold, color = colors.ink, modifier = Modifier.weight(1f))
        ChevronEnd()
    }
}

/** States in which a courier is on the way and the map has something to follow. */
private val ON_MAP = setOf(
    OrderState.ACCEPTED,
    OrderState.AT_SOURCE,
    OrderState.PRICE_PENDING,
    OrderState.PURCHASED,
    OrderState.ON_THE_WAY,
    OrderState.ARRIVED,
)

@Composable
private fun RunningOrderHome(
    order: OrderSummary,
    address: @Composable () -> Unit,
    bell: (@Composable () -> Unit)?,
    onOpen: (String) -> Unit,
    onNewOrder: () -> Unit,
    modifier: Modifier,
) {
    val colors = MinyaTheme.colors
    val resources = LocalResources.current
    val pres = OrderCopy.statePresentation(resources, order)
    val courier = order.courierName?.takeIf { it.isNotBlank() } ?: stringResource(R.string.order_courier_default_name)
    val title = if (order.state == OrderState.ON_THE_WAY) stringResource(R.string.order_home_live_on_the_way, courier) else pres.title
    val summary = order.requestText.lineSequence().first()
    val amount = MoneyFormatter.formatEgp(order.displayTotalPiastres)
    val decide = order.state == OrderState.PRICE_PENDING && OrderAction.APPROVE_PRICE in order.allowedActions
    val onMap = order.state in ON_MAP && !decide
    val open = { onOpen(order.id) }
    Column(modifier.fillMaxSize().background(colors.bg).testTag("customer_home_root")) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
            SetupField(
                modifier = Modifier
                    .clip(RoundedCornerShape(bottomStart = MinyaRadii.yellowHeaderBottom, bottomEnd = MinyaRadii.yellowHeaderBottom))
                    .clickable(role = Role.Button, onClick = open)
                    .testTag("home_running_order_row"),
                leading = address,
                trailing = bell,
                title = title,
                titleStyle = MinyaTheme.typography.homeQuestion,
                sceneHeight = 170.dp,
            ) {
                RunningScene(order, decide)
            }
            Column(
                Modifier.fillMaxWidth().padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s20).riseIn(2),
                verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
            ) {
                Text(pres.subtitle, style = MinyaTheme.typography.body, color = colors.ink2)
                // What was asked and what it costs; the amount never wraps, so «ج.م» stays with its number.
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12), verticalAlignment = Alignment.CenterVertically) {
                    Text(summary, style = MinyaTheme.typography.bodyBold, color = colors.ink, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                    Text(amount.replace(' ', '\u00A0'), style = MinyaTheme.typography.tabularBody, color = colors.ink, maxLines = 1, softWrap = false)
                }
                PrimaryButton(
                    text = stringResource(if (onMap) R.string.order_home_live_track else R.string.order_home_live_open),
                    onClick = open,
                    modifier = Modifier.fillMaxWidth().testTag("home_open_running_order"),
                )
                TextLinkButton(stringResource(R.string.order_home_new_order), onNewOrder, Modifier.fillMaxWidth().testTag("home_new_order"))
            }
        }
    }
}

/** What the order is doing, as a scene on the road: the note under review, the phone asking, the receipt, the ride. */
@Composable
private fun BoxScope.RunningScene(order: OrderSummary, decide: Boolean) {
    when {
        decide -> {
            SceneReceipt(MoneyFormatter.formatEgp(order.quotedPricePiastres ?: 0L), Modifier.align(Alignment.BottomCenter).padding(bottom = 26.dp))
            SceneRoad(moving = false)
        }
        order.state == OrderState.SUBMITTED || order.state == OrderState.IN_REVIEW -> {
            if (order.needsClarification) {
                ScenePhone(Modifier.align(Alignment.BottomCenter).padding(bottom = 22.dp))
            } else {
                SceneWritingNote(Modifier.align(Alignment.BottomCenter).padding(bottom = 34.dp))
            }
            SceneRoad(moving = false)
        }
        order.state == OrderState.ARRIVED -> {
            SceneHouse(Modifier.align(AbsoluteAlignment.BottomLeft).padding(start = 18.dp, bottom = 28.dp))
            SceneRoad(moving = false)
            SceneRider(0.62f)
        }
        order.state in ON_MAP -> {
            SceneHouse(Modifier.align(AbsoluteAlignment.BottomLeft).padding(start = 18.dp, bottom = 28.dp))
            SceneRoad()
            SceneRider(0.85f)
        }
        else -> {
            SceneRoad()
            SceneRider(0.75f)
        }
    }
}
