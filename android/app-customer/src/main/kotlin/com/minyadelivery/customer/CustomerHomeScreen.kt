package com.minyadelivery.customer

import com.minyadelivery.core.domain.AppConfigApi
import com.minyadelivery.core.designsystem.theme.ThemeChoice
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
    theme: ThemeChoice = ThemeChoice.SYSTEM,
    onThemeChange: (ThemeChoice) -> Unit = {},
    appConfigApi: AppConfigApi? = null,
) {
    CustomerOrderFlow(
        theme = theme,
        onThemeChange = onThemeChange,
        supportPhone = BuildConfig.SUPPORT_PHONE.ifBlank { null },
        appConfigApi = appConfigApi,
        authRepository = authRepository,
        orderApi = orderApi,
        orderLive = orderLive,
        town = town,
        draftStore = draftStore,
        modifier = modifier,
    )
}
