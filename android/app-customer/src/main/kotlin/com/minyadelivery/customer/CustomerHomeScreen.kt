package com.minyadelivery.customer

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.minyadelivery.core.domain.AuthRepository
import com.minyadelivery.core.domain.OrderApi
import com.minyadelivery.core.domain.OrderDraftStore
import com.minyadelivery.core.domain.tracking.OrderLive
import com.minyadelivery.core.map.BundledTown
import com.minyadelivery.feature.order.CustomerOrderFlow

@Composable
fun CustomerHomeScreen(
    authRepository: AuthRepository,
    orderApi: OrderApi,
    orderLive: OrderLive,
    town: BundledTown,
    draftStore: OrderDraftStore,
    modifier: Modifier = Modifier,
) {
    CustomerOrderFlow(
        authRepository = authRepository,
        orderApi = orderApi,
        orderLive = orderLive,
        town = town,
        draftStore = draftStore,
        modifier = modifier,
    )
}
