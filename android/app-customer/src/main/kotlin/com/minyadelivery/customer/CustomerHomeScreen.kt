package com.minyadelivery.customer

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.minyadelivery.core.domain.AuthRepository
import com.minyadelivery.core.domain.OrderApi
import com.minyadelivery.core.domain.OrderDraftStore
import com.minyadelivery.core.domain.tracking.CourierTracker
import com.minyadelivery.core.domain.tracking.StreetRouterSource
import com.minyadelivery.feature.order.CustomerOrderFlow

@Composable
fun CustomerHomeScreen(
    authRepository: AuthRepository,
    orderApi: OrderApi,
    draftStore: OrderDraftStore,
    modifier: Modifier = Modifier,
    courierTracker: CourierTracker? = null,
    streetRouterSource: StreetRouterSource? = null,
) {
    CustomerOrderFlow(
        authRepository = authRepository,
        orderApi = orderApi,
        draftStore = draftStore,
        modifier = modifier,
        courierTracker = courierTracker,
        streetRouterSource = streetRouterSource,
    )
}
