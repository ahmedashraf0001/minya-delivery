package com.minyadelivery.feature.order

import com.minyadelivery.core.domain.AppConfig
import com.minyadelivery.core.domain.AppConfigApi
import com.minyadelivery.core.designsystem.components.MessageScreen
import com.minyadelivery.core.designsystem.components.Spot
import androidx.activity.compose.BackHandler
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.minyadelivery.core.domain.SessionState
import com.minyadelivery.core.domain.PhoneRules
import com.minyadelivery.core.designsystem.theme.ThemeChoice
import com.minyadelivery.core.media.PhotoProcessor
import androidx.compose.ui.platform.LocalContext
import android.os.SystemClock
import androidx.compose.animation.AnimatedContent
import com.minyadelivery.core.designsystem.components.minyaScreenTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import com.minyadelivery.core.designsystem.components.MinyaBottomTabs
import com.minyadelivery.core.designsystem.components.MinyaTab
import com.minyadelivery.core.designsystem.components.TabIcon
import com.minyadelivery.core.designsystem.theme.MinyaMotion
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.window.Dialog
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewmodel.compose.viewModel
import com.minyadelivery.core.designsystem.components.PrimaryButton
import com.minyadelivery.core.designsystem.components.SecondaryButton
import com.minyadelivery.core.designsystem.theme.MinyaRadii
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.AuthRepository
import com.minyadelivery.core.domain.CustomerAddress
import com.minyadelivery.core.domain.OrderApi
import com.minyadelivery.core.domain.OrderCategory
import com.minyadelivery.core.domain.OrderDetail
import com.minyadelivery.core.domain.OrderDraft
import com.minyadelivery.core.domain.OrderDraftStore
import com.minyadelivery.core.domain.tracking.OrderLive
import com.minyadelivery.core.map.BundledTown
import java.util.UUID

/** [depth] says which way a move goes: deeper slides forward, shallower slides back. Depth 0 are the three tabs. */
private enum class OrderRoute(val depth: Int) {
    HOME(0),
    REQUEST(1),
    ADDRESS(2),
    MY_ORDERS(0),
    ORDER_DETAIL(2),
    ACCOUNT(0),
    NOTIFICATIONS(1),
}

/** The bottom tabs (design/v6): اطلب, طلباتي, حسابي. They hide inside flows (request, address, an order, the inbox). */
private val TAB_ROUTES = listOf(OrderRoute.HOME, OrderRoute.MY_ORDERS, OrderRoute.ACCOUNT)

@Composable
fun CustomerOrderFlow(
    authRepository: AuthRepository,
    orderApi: OrderApi,
    orderLive: OrderLive,
    town: BundledTown,
    draftStore: OrderDraftStore,
    modifier: Modifier = Modifier,
    theme: ThemeChoice = ThemeChoice.SYSTEM,
    onThemeChange: (ThemeChoice) -> Unit = {},
    supportPhone: String? = null,
    /** Opening hours; null (tests) means always open. */
    appConfigApi: AppConfigApi? = null,
    allowDebugBypass: Boolean = false,
    /** An order was just sent (the app may ask for notifications then). */
    onOrderSent: () -> Unit = {},
    /** An order to open now (a tapped notification); [onOpenOrderHandled] is called once it is shown. */
    openOrderId: String? = null,
    onOpenOrderHandled: () -> Unit = {},
) {
    val resources = LocalResources.current
    var route by rememberSaveable { mutableStateOf(OrderRoute.HOME) }
    var addressReturnRoute by rememberSaveable { mutableStateOf(OrderRoute.HOME) }
    var detailReturnRoute by rememberSaveable { mutableStateOf(OrderRoute.HOME) }
    var activeOrderId by rememberSaveable { mutableStateOf<String?>(null) }
    var requestSessionKey by rememberSaveable { mutableIntStateOf(1) }
    var requestHint by rememberSaveable { mutableStateOf<String?>(null) }
    var requestCategory by rememberSaveable { mutableStateOf<String?>(null) }
    var detailNotice by rememberSaveable { mutableStateOf<OrderNotice?>(null) }
    var pickedAddress by remember { mutableStateOf<CustomerAddress?>(null) }
    var reorderWaiting by remember { mutableStateOf<OrderDraft?>(null) }

    val homeViewModel: CustomerOrderHomeViewModel = viewModel(
        key = "customer_order_home",
        factory = object : ViewModelProvider.Factory {
            @Suppress("UNCHECKED_CAST")
            override fun <T : ViewModel> create(modelClass: Class<T>): T =
                CustomerOrderHomeViewModel(
                    authRepository = authRepository,
                    orderApi = orderApi,
                    draftStore = draftStore,
                ) as T
        },
    )

    // Opening hours, read again whenever home shows. Closed: home says so and a new order explains instead of opening.
    var appConfig by remember { mutableStateOf<AppConfig?>(null) }
    var showClosed by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(route == OrderRoute.HOME, appConfigApi) {
        if (route == OrderRoute.HOME && appConfigApi != null) appConfigApi.getAppConfig().onSuccess { appConfig = it }
    }
    val closed = if (allowDebugBypass) null else appConfig?.takeIf { !it.openNow }

    // Unread notifications for the bell, read again whenever home shows.
    var unreadNotifications by remember { mutableIntStateOf(0) }
    LaunchedEffect(route == OrderRoute.HOME) {
        if (route == OrderRoute.HOME) orderApi.listNotifications().onSuccess { unreadNotifications = it.unread }
    }
    LaunchedEffect(openOrderId) {
        val id = openOrderId ?: return@LaunchedEffect
        activeOrderId = id
        detailNotice = null
        detailReturnRoute = OrderRoute.HOME
        route = OrderRoute.ORDER_DETAIL
        onOpenOrderHandled()
    }

    /** Opens the request; an empty draft takes [category] (null: anything else), a draft with content goes on as it was. */
    val openRequest: (String?, OrderCategory?) -> Unit = openRequest@{ hint, category ->
        if (closed != null) {
            showClosed = true
            return@openRequest
        }
        requestHint = hint
        requestCategory = category?.wireValue
        requestSessionKey += 1
        route = OrderRoute.REQUEST
    }

    val replaceDraft: (OrderDraft) -> Unit = { draft ->
        draftStore.load()?.attachments?.forEach { PhotoProcessor.cleanupFile(it.localFilePath) }
        draftStore.save(draft)
        openRequest(null, null)
    }

    val startReorder: (OrderDraft) -> Unit = { draft ->
        if (draftStore.load()?.hasContent == true) reorderWaiting = draft else replaceDraft(draft)
    }

    val startReorderFromDetail: (OrderDetail) -> Unit = { detail ->
        startReorder(
            OrderDraft(
                idempotencyKey = UUID.randomUUID().toString(),
                step = 1,
                requestText = detail.requestText,
                anyNearbyPlace = detail.purchasePlaceText.isNullOrBlank() && detail.purchasePoint == null,
                purchasePlaceText = detail.purchasePlaceText.orEmpty(),
                purchasePoint = detail.purchasePoint,
                budgetPiastres = detail.budgetPiastres,
                paymentMethod = detail.paymentMethod,
                selectedAddressId = detail.addressId.takeIf { it.isNotBlank() },
            ),
        )
    }

    val reducedMotion = MinyaTheme.reducedMotion
    val tabIndex = TAB_ROUTES.indexOf(route)
    Column(Modifier.fillMaxSize()) {
    Box(
        Modifier
            .weight(1f)
            // Above the tabs the screens must not leave room for the navigation bar: the tabs take it.
            .then(if (tabIndex >= 0) Modifier.consumeWindowInsets(WindowInsets.navigationBars) else Modifier),
    ) {
    AnimatedContent(
        targetState = route,
        transitionSpec = {
            if (initialState in TAB_ROUTES && targetState in TAB_ROUTES) {
                fadeIn(tween(if (reducedMotion) 0 else MinyaMotion.durationSmallMs)) togetherWith
                    fadeOut(tween(if (reducedMotion) 0 else MinyaMotion.durationSmallMs))
            } else {
                minyaScreenTransition(forward = targetState.depth >= initialState.depth, reducedMotion = reducedMotion)
            }
        },
        label = "order_route",
    ) { shown ->
    when (shown) {
        OrderRoute.HOME -> {
            CustomerOrderHomeScreen(
                viewModel = homeViewModel,
                onWriteOrder = { openRequest(null, null) },
                onSelectCategory = { openRequest(resources.getString(it.hintRes), it.category) },
                onOpenAddressPicker = {
                    addressReturnRoute = OrderRoute.HOME
                    route = OrderRoute.ADDRESS
                },
                onOpenOrderDetail = { id ->
                    activeOrderId = id
                    detailNotice = null
                    detailReturnRoute = OrderRoute.HOME
                    route = OrderRoute.ORDER_DETAIL
                },
                unreadNotifications = unreadNotifications,
                onOpenNotifications = { route = OrderRoute.NOTIFICATIONS },
                closedNotice = closed?.let { c -> spokenOpening(resources, c)?.let { resources.getString(R.string.closed_card, it) } ?: resources.getString(R.string.closed_title) },
                modifier = modifier,
            )
        }

        OrderRoute.NOTIFICATIONS -> {
            val notificationsVm: NotificationsViewModel = viewModel(
                key = "notifications",
                factory = object : ViewModelProvider.Factory {
                    @Suppress("UNCHECKED_CAST")
                    override fun <T : ViewModel> create(modelClass: Class<T>): T = NotificationsViewModel(orderApi) as T
                },
            )
            NotificationsScreen(
                viewModel = notificationsVm,
                onBack = {
                    unreadNotifications = 0
                    route = OrderRoute.HOME
                },
                onOpenOrder = { id ->
                    activeOrderId = id
                    detailNotice = null
                    detailReturnRoute = OrderRoute.NOTIFICATIONS
                    route = OrderRoute.ORDER_DETAIL
                },
                modifier = modifier,
            )
        }

        OrderRoute.ACCOUNT -> {
            val homeState by homeViewModel.uiState.collectAsStateWithLifecycle()
            val session by authRepository.sessionState.collectAsStateWithLifecycle()
            val phone = (session as? SessionState.SignedIn)?.session?.phone.orEmpty()
            BackHandler { route = OrderRoute.HOME }
            val photoVm: ProfilePhotoViewModel = viewModel(
                key = "profile_photo",
                factory = object : ViewModelProvider.Factory {
                    @Suppress("UNCHECKED_CAST")
                    override fun <T : ViewModel> create(modelClass: Class<T>): T = ProfilePhotoViewModel(orderApi) as T
                },
            )
            val photo by photoVm.state.collectAsStateWithLifecycle()
            val photoContext = LocalContext.current.applicationContext
            AccountScreen(
                phone = if (phone.isNotBlank()) PhoneRules.formatForDisplay(phone) else "",
                theme = theme,
                onThemeChange = onThemeChange,
                supportPhone = supportPhone,
                signingOut = homeState.isSigningOut,
                onAddresses = {
                    addressReturnRoute = OrderRoute.ACCOUNT
                    route = OrderRoute.ADDRESS
                },
                onSignOut = homeViewModel::onSignOut,
                onDeleteAccount = { orderApi.deleteAccount() },
                photo = photo,
                onPickPhoto = { uri -> photoVm.onPicked { PhotoProcessor.processAvatar(photoContext, uri) } },
                onRemovePhoto = photoVm::remove,
                modifier = modifier,
            )
        }

        OrderRoute.REQUEST -> {
            val reqVm: OrderRequestViewModel = viewModel(
                key = "order_request_$requestSessionKey",
                factory = object : ViewModelProvider.Factory {
                    @Suppress("UNCHECKED_CAST")
                    override fun <T : ViewModel> create(modelClass: Class<T>): T =
                        OrderRequestViewModel(
                            orderApi = orderApi,
                            draftStore = draftStore,
                            initialHint = requestHint,
                            categoryChosen = true,
                            initialCategory = OrderCategory.fromWire(requestCategory),
                            labels = RequestLabels.from(resources),
                        ) as T
                },
            )
            LaunchedEffect(pickedAddress) {
                pickedAddress?.let(reqVm::onAddressChosen)
                pickedAddress = null
            }
            OrderRequestScreen(
                viewModel = reqVm,
                onExitToHome = {
                    homeViewModel.refresh()
                    route = OrderRoute.HOME
                },
                onOpenAddressPicker = {
                    addressReturnRoute = OrderRoute.REQUEST
                    route = OrderRoute.ADDRESS
                },
                onOrderCreated = { orderId, editKept ->
                    onOrderSent()
                    activeOrderId = orderId
                    detailNotice = if (editKept) OrderNotice.EDIT_KEPT_AS_DRAFT else null
                    detailReturnRoute = OrderRoute.HOME
                    homeViewModel.refresh()
                    route = OrderRoute.ORDER_DETAIL
                },
                modifier = modifier,
            )
        }

        OrderRoute.ADDRESS -> {
            val geoContext = LocalContext.current.applicationContext
            val addrVm: DeliveryAddressViewModel = viewModel(
                key = "delivery_address_${addressReturnRoute.name}",
                factory = object : ViewModelProvider.Factory {
                    @Suppress("UNCHECKED_CAST")
                    override fun <T : ViewModel> create(modelClass: Class<T>): T =
                        DeliveryAddressViewModel(
                            orderApi = orderApi,
                            draftStore = draftStore,
                            streetAt = { point -> DeviceLocationHelper.reverseGeocode(geoContext, point).first },
                        ) as T
                },
            )
            DeliveryAddressScreen(
                viewModel = addrVm,
                onAddressSelected = { chosen ->
                    homeViewModel.onAddressSelected(chosen)
                    if (addressReturnRoute == OrderRoute.REQUEST) pickedAddress = chosen
                    route = addressReturnRoute
                },
                onBack = {
                    route = addressReturnRoute
                },
                allowDebugBypass = allowDebugBypass,
                modifier = modifier,
            )
        }

        OrderRoute.MY_ORDERS -> {
            val ordersVm: MyOrdersViewModel = viewModel(
                key = "my_orders_list",
                factory = object : ViewModelProvider.Factory {
                    @Suppress("UNCHECKED_CAST")
                    override fun <T : ViewModel> create(modelClass: Class<T>): T =
                        MyOrdersViewModel(orderApi = orderApi) as T
                },
            )
            MyOrdersScreen(
                viewModel = ordersVm,
                onBack = {
                    homeViewModel.refresh()
                    route = OrderRoute.HOME
                },
                onOpenOrder = { id ->
                    activeOrderId = id
                    detailNotice = null
                    detailReturnRoute = OrderRoute.MY_ORDERS
                    route = OrderRoute.ORDER_DETAIL
                },
                onStartNewOrder = { openRequest(null, null) },
                modifier = modifier,
            )
        }

        OrderRoute.ORDER_DETAIL -> {
            val id = activeOrderId
            if (id == null) {
                route = OrderRoute.HOME
            } else {
                val detailVm: OrderDetailViewModel = viewModel(
                    key = "order_detail_$id",
                    factory = object : ViewModelProvider.Factory {
                        @Suppress("UNCHECKED_CAST")
                        override fun <T : ViewModel> create(modelClass: Class<T>): T =
                            OrderDetailViewModel(
                                orderId = id,
                                orderApi = orderApi,
                                initialNotice = detailNotice,
                            ) as T
                    },
                )
                val trackingVm: OrderTrackingViewModel = viewModel(
                    key = "order_tracking_$id",
                    factory = object : ViewModelProvider.Factory {
                        @Suppress("UNCHECKED_CAST")
                        override fun <T : ViewModel> create(modelClass: Class<T>): T =
                            OrderTrackingViewModel(
                                orderId = id,
                                orderLive = orderLive,
                                courierSpeedKmh = { orderApi.getService().getOrNull()?.courierSpeedKmh },
                                streets = town::streets,
                                steadyClockMs = SystemClock::elapsedRealtime,
                            ) as T
                    },
                )
                OrderDetailScreen(
                    viewModel = detailVm,
                    trackingViewModel = trackingVm,
                    town = town,
                    onBack = {
                        homeViewModel.refresh()
                        route = detailReturnRoute
                    },
                    onOrderAgain = startReorderFromDetail,
                    modifier = modifier,
                )
            }
        }
    }

    }
    }
    if (tabIndex >= 0) {
        MinyaBottomTabs(
            tabs = listOf(
                MinyaTab(stringResource(R.string.order_tab_order), TabIcon.ORDER, "tab_order"),
                MinyaTab(stringResource(R.string.order_my_orders_title), TabIcon.ORDERS, "tab_orders"),
                MinyaTab(stringResource(R.string.account_title), TabIcon.ACCOUNT, "tab_account"),
            ),
            selected = tabIndex,
            onSelect = { i ->
                if (TAB_ROUTES[i] == OrderRoute.HOME) homeViewModel.refresh()
                route = TAB_ROUTES[i]
            },
        )
    }
    }

    if (showClosed && closed != null) {
        BackHandler { showClosed = false }
        MessageScreen(
            spot = Spot.MOON,
            title = stringResource(R.string.closed_title),
            body = closedBody(resources, closed),
            action = stringResource(R.string.closed_ok),
            onAction = { showClosed = false },
            modifier = Modifier.testTag("closed_screen"),
        )
    }

    reorderWaiting?.let { draft ->
        ReplaceDraftDialog(
            onKeep = {
                reorderWaiting = null
                openRequest(null, null)
            },
            onReplace = {
                reorderWaiting = null
                replaceDraft(draft)
            },
            onDismiss = { reorderWaiting = null },
        )
    }
}

@Composable
private fun ReplaceDraftDialog(
    onKeep: () -> Unit,
    onReplace: () -> Unit,
    onDismiss: () -> Unit,
) {
    Dialog(onDismissRequest = onDismiss) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(MinyaRadii.card))
                .background(MinyaTheme.colors.surface)
                .padding(MinyaSpacing.s20)
                .testTag("replace_draft_dialog"),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s16),
        ) {
            Text(
                text = stringResource(R.string.order_flow_replace_draft_title),
                style = MinyaTheme.typography.titleButton,
                color = MinyaTheme.colors.ink,
            )
            PrimaryButton(
                text = stringResource(R.string.order_flow_replace_draft_keep),
                onClick = onKeep,
                modifier = Modifier.fillMaxWidth().testTag("replace_draft_keep_button"),
            )
            SecondaryButton(
                text = stringResource(R.string.order_flow_replace_draft_replace),
                onClick = onReplace,
                destructive = true,
                modifier = Modifier.fillMaxWidth().testTag("replace_draft_replace_button"),
            )
        }
    }
}
