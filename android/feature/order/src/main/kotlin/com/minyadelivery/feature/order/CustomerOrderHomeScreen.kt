package com.minyadelivery.feature.order

import com.minyadelivery.core.designsystem.components.SpotIllustration
import com.minyadelivery.core.designsystem.components.Spot
import com.minyadelivery.core.designsystem.components.riseIn
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.minyadelivery.core.designsystem.components.FoodIllustration
import com.minyadelivery.core.designsystem.components.GroceryIllustration
import com.minyadelivery.core.designsystem.components.MessageTone
import com.minyadelivery.core.designsystem.components.OtherIllustration
import com.minyadelivery.core.designsystem.components.PapersIllustration
import com.minyadelivery.core.designsystem.components.PartsIllustration
import com.minyadelivery.core.designsystem.components.PrimaryButton
import com.minyadelivery.core.designsystem.components.SecondaryButton
import com.minyadelivery.core.designsystem.components.StateBadge
import com.minyadelivery.core.designsystem.components.StatusMessageBanner
import com.minyadelivery.core.designsystem.components.TealSoftButton
import com.minyadelivery.core.designsystem.components.YellowHeaderField
import com.minyadelivery.core.designsystem.components.BellButton
import com.minyadelivery.core.designsystem.components.BellButton
import com.minyadelivery.core.designsystem.theme.MinyaRadii
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.OrderSummary

/**
 * Category hints ONLY pre-fill the placeholder on Request Step 1; never sent as data to the server.
 */
enum class HomeCategoryPrompt(
    @StringRes val titleRes: Int,
    @StringRes val hintRes: Int,
    val testTag: String,
) {
    FOOD(
        titleRes = R.string.order_home_cat_food_title,
        hintRes = R.string.order_home_cat_food_hint,
        testTag = "category_food",
    ),
    GROCERY(
        titleRes = R.string.order_home_cat_grocery_title,
        hintRes = R.string.order_home_cat_grocery_hint,
        testTag = "category_grocery",
    ),
    PARTS(
        titleRes = R.string.order_home_cat_parts_title,
        hintRes = R.string.order_home_cat_parts_hint,
        testTag = "category_parts",
    ),
    PAPERS(
        titleRes = R.string.order_home_cat_papers_title,
        hintRes = R.string.order_home_cat_papers_hint,
        testTag = "category_papers",
    ),
    OTHER(
        titleRes = R.string.order_home_cat_other_title,
        hintRes = R.string.order_home_cat_other_hint,
        testTag = "category_other",
    ),
}

@Composable
fun CustomerOrderHomeScreen(
    viewModel: CustomerOrderHomeViewModel,
    onWriteOrder: () -> Unit,
    onSelectCategory: (HomeCategoryPrompt) -> Unit,
    onOpenAddressPicker: () -> Unit,
    onOpenMyOrders: () -> Unit,
    onOpenAccount: () -> Unit = {},
    onOpenOrderDetail: (String) -> Unit,
    onOrderAgain: (OrderSummary) -> Unit,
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
        onOpenMyOrders = onOpenMyOrders,
        onOpenOrderDetail = onOpenOrderDetail,
        onOrderAgain = onOrderAgain,
        onRetry = viewModel::refresh,
        onOpenAccount = onOpenAccount,
        closedNotice = closedNotice,
        unreadNotifications = unreadNotifications,
        onOpenNotifications = onOpenNotifications,
        modifier = modifier,
    )
}

@Composable
fun CustomerOrderHomeContent(
    state: CustomerOrderHomeUiState,
    onWriteOrder: () -> Unit,
    onSelectCategory: (HomeCategoryPrompt) -> Unit,
    onOpenAddressPicker: () -> Unit,
    onOpenMyOrders: () -> Unit,
    onOpenOrderDetail: (String) -> Unit,
    onOrderAgain: (OrderSummary) -> Unit,
    onRetry: () -> Unit,
    onOpenAccount: () -> Unit,
    modifier: Modifier = Modifier,
    /** The closed card text (string closed_card) while outside the opening hours. */
    closedNotice: String? = null,
    unreadNotifications: Int = 0,
    onOpenNotifications: (() -> Unit)? = null,
) {
    val colors = MinyaTheme.colors
    val resources = LocalResources.current
    val isLargeFont = LocalDensity.current.fontScale > 1.35f
    val addressLabel = state.currentAddress?.let { addr ->
        addr.zoneName?.let { "$it · ${addr.street}" } ?: addr.street
    } ?: stringResource(R.string.order_home_select_address)

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(colors.bg)
            .navigationBarsPadding()
            .verticalScroll(rememberScrollState())
            .testTag("customer_home_root"),
    ) {
        YellowHeaderField(
            badgeText = addressLabel,
            title = stringResource(R.string.order_home_question),
            titleStyle = MinyaTheme.typography.homeQuestion,
            showRider = true,
            onBadgeClick = onOpenAddressPicker,
            badgeModifier = Modifier.testTag("home_address_pill"),
            trailingActionText = stringResource(R.string.order_my_orders_title),
            onTrailingActionClick = onOpenMyOrders,
            trailingActionModifier = Modifier.testTag("home_my_orders_button"),
            endAction = onOpenNotifications?.let { open ->
                {
                    BellButton(
                        unread = unreadNotifications,
                        label = if (unreadNotifications > 0) stringResource(R.string.notifications_open_unread, unreadNotifications) else stringResource(R.string.notifications_open),
                        onClick = open,
                        modifier = Modifier.testTag("home_notifications_button"),
                    )
                }
            },
        )

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s16),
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
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("home_retry_button"),
                )
            }

            PrimaryButton(
                text = stringResource(
                    if (state.hasSavedDraft) R.string.order_home_continue_draft else R.string.order_write_order,
                ),
                onClick = onWriteOrder,
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("home_write_order_button"),
            )

            // Five category cards matching design/explore/shots/a-01-home.png
            CategoryCard(
                category = HomeCategoryPrompt.FOOD,
                useTealSoft = false,
                wide = true,
                onClick = { onSelectCategory(HomeCategoryPrompt.FOOD) },
            ) {
                FoodIllustration(modifier = Modifier.size(if (isLargeFont) 76.dp else 94.dp))
            }

            if (isLargeFont) {
                CategoryCard(
                    category = HomeCategoryPrompt.GROCERY,
                    useTealSoft = true,
                    wide = true,
                    onClick = { onSelectCategory(HomeCategoryPrompt.GROCERY) },
                ) { GroceryIllustration(modifier = Modifier.size(76.dp)) }

                CategoryCard(
                    category = HomeCategoryPrompt.PARTS,
                    useTealSoft = false,
                    wide = true,
                    onClick = { onSelectCategory(HomeCategoryPrompt.PARTS) },
                ) { PartsIllustration(modifier = Modifier.size(76.dp)) }

                CategoryCard(
                    category = HomeCategoryPrompt.PAPERS,
                    useTealSoft = true,
                    wide = true,
                    onClick = { onSelectCategory(HomeCategoryPrompt.PAPERS) },
                ) { PapersIllustration(modifier = Modifier.size(76.dp)) }

                CategoryCard(
                    category = HomeCategoryPrompt.OTHER,
                    useTealSoft = false,
                    wide = true,
                    onClick = { onSelectCategory(HomeCategoryPrompt.OTHER) },
                ) { OtherIllustration(modifier = Modifier.size(76.dp)) }
            } else {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
                ) {
                    CategoryCard(
                        category = HomeCategoryPrompt.GROCERY,
                        useTealSoft = true,
                        wide = false,
                        onClick = { onSelectCategory(HomeCategoryPrompt.GROCERY) },
                        modifier = Modifier.weight(1f),
                    ) { GroceryIllustration(modifier = Modifier.size(84.dp)) }

                    CategoryCard(
                        category = HomeCategoryPrompt.PARTS,
                        useTealSoft = false,
                        wide = false,
                        onClick = { onSelectCategory(HomeCategoryPrompt.PARTS) },
                        modifier = Modifier.weight(1f),
                    ) { PartsIllustration(modifier = Modifier.size(84.dp)) }
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
                ) {
                    CategoryCard(
                        category = HomeCategoryPrompt.PAPERS,
                        useTealSoft = true,
                        wide = false,
                        onClick = { onSelectCategory(HomeCategoryPrompt.PAPERS) },
                        modifier = Modifier.weight(1f),
                    ) { PapersIllustration(modifier = Modifier.size(84.dp)) }

                    CategoryCard(
                        category = HomeCategoryPrompt.OTHER,
                        useTealSoft = false,
                        wide = false,
                        onClick = { onSelectCategory(HomeCategoryPrompt.OTHER) },
                        modifier = Modifier.weight(1f),
                    ) { OtherIllustration(modifier = Modifier.size(84.dp)) }
                }
            }

            // Running order replaces the last-order row with its state and opens it
            val running = state.runningOrder
            val lastFinished = state.lastFinishedOrder
            if (running != null) {
                val pres = OrderCopy.statePresentation(resources, running)
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(MinyaRadii.card))
                        .background(colors.tealSoft)
                        .clickable(role = Role.Button) { onOpenOrderDetail(running.id) }
                        .padding(MinyaSpacing.s16)
                        .testTag("home_running_order_row"),
                    verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        StateBadge(label = pres.badge, tone = pres.tone)
                        Text(
                            text = stringResource(R.string.order_home_track_order),
                            style = MinyaTheme.typography.secondary,
                            color = colors.tealDark,
                        )
                    }
                    Text(
                        text = pres.title,
                        style = MinyaTheme.typography.bodyBold,
                        color = colors.ink,
                    )
                    Text(
                        text = running.requestText,
                        style = MinyaTheme.typography.secondary,
                        color = colors.ink2,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            } else if (lastFinished != null) {
                if (isLargeFont) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(top = MinyaSpacing.s4)
                            .testTag("home_last_order_row"),
                        verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
                    ) {
                        Text(
                            text = stringResource(R.string.order_home_last_order, lastFinished.requestText),
                            style = MinyaTheme.typography.secondary,
                            color = colors.ink2,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                        )
                        TealSoftButton(
                            text = stringResource(R.string.order_again),
                            onClick = { onOrderAgain(lastFinished) },
                            modifier = Modifier
                                .fillMaxWidth()
                                .testTag("home_order_again_button"),
                        )
                    }
                } else {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(top = MinyaSpacing.s4)
                            .testTag("home_last_order_row"),
                        horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = stringResource(R.string.order_home_last_order, lastFinished.requestText),
                            style = MinyaTheme.typography.secondary,
                            color = colors.ink2,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f),
                        )
                        TealSoftButton(
                            text = stringResource(R.string.order_again),
                            onClick = { onOrderAgain(lastFinished) },
                            modifier = Modifier.testTag("home_order_again_button"),
                        )
                    }
                }
            }

            SecondaryButton(
                text = stringResource(R.string.account_title),
                onClick = onOpenAccount,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = MinyaSpacing.s8)
                    .testTag("home_account_button"),
            )
        }
    }
}

@Composable
private fun CategoryCard(
    category: HomeCategoryPrompt,
    useTealSoft: Boolean,
    wide: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    illustration: @Composable () -> Unit,
) {
    val colors = MinyaTheme.colors
    val bg = if (useTealSoft) colors.tealSoft else colors.paper
    val shape = RoundedCornerShape(MinyaRadii.card)

    Box(
        modifier = modifier
            .fillMaxWidth()
            .heightIn(min = if (wide) 124.dp else 132.dp)
            .clip(shape)
            .background(bg)
            .clickable(role = Role.Button, onClick = onClick)
            .testTag(category.testTag),
    ) {
        Text(
            text = stringResource(category.titleRes),
            style = MinyaTheme.typography.titleButton,
            color = colors.ink,
            modifier = Modifier
                .align(Alignment.TopStart)
                .padding(start = MinyaSpacing.s16, top = MinyaSpacing.s16, end = MinyaSpacing.s16),
        )
        Box(
            modifier = Modifier
                .align(Alignment.BottomEnd)
                .padding(end = MinyaSpacing.s8, top = MinyaSpacing.s24),
        ) {
            illustration()
        }
    }
}
