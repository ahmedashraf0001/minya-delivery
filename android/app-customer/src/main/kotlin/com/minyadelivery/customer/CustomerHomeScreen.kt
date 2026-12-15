package com.minyadelivery.customer

import androidx.compose.foundation.layout.fillMaxSize
import com.minyadelivery.core.designsystem.components.Spot
import com.minyadelivery.core.designsystem.components.SceneRoad
import com.minyadelivery.core.designsystem.components.SceneSpot
import com.minyadelivery.core.designsystem.components.SetupMessageScreen
import androidx.core.content.ContextCompat
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.platform.LocalContext
import androidx.compose.runtime.setValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.foundation.layout.Box
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.compose.rememberLauncherForActivityResult
import android.os.Build
import android.content.pm.PackageManager
import android.Manifest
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
    prefs: AppPrefs? = null,
    openOrderId: String? = null,
    onOpenOrderHandled: () -> Unit = {},
) {
    val context = LocalContext.current
    var askNotifications by remember { mutableStateOf(false) }
    val notificationPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }
    val needsPermission = {
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
    }
    // Part of setup: right after signing in, why we would like to notify, then the phone's own question.
    LaunchedEffect(Unit) {
        if (prefs != null && !prefs.notificationsAsked && needsPermission()) askNotifications = true
    }
    Box(modifier) {
    CustomerOrderFlow(
        theme = theme,
        onThemeChange = onThemeChange,
        supportPhone = BuildConfig.SUPPORT_PHONE.ifBlank { null },
        appConfigApi = appConfigApi,
        allowDebugBypass = BuildConfig.DEBUG,
        modifier = Modifier.fillMaxSize(),
        authRepository = authRepository,
        orderApi = orderApi,
        orderLive = orderLive,
        town = town,
        draftStore = draftStore,
        openOrderId = openOrderId,
        onOpenOrderHandled = onOpenOrderHandled,
        // Said "later" during setup: one more time after the first order.
        onOrderSent = {
            if (prefs != null && !prefs.notificationsAskedAfterOrder && needsPermission()) {
                prefs.notificationsAskedAfterOrder = true
                askNotifications = true
            }
        },
    )
    if (askNotifications) {
        SetupMessageScreen(
            scene = {
                SceneSpot(Spot.BELL)
                SceneRoad(moving = false)
            },
            title = stringResource(R.string.notify_why_title),
            body = stringResource(R.string.notify_why_body),
            action = stringResource(R.string.notify_why_ok),
            onAction = {
                prefs?.notificationsAsked = true
                askNotifications = false
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
                }
            },
            secondary = stringResource(R.string.notify_why_later),
            onSecondary = {
                prefs?.notificationsAsked = true
                askNotifications = false
            },
            modifier = Modifier.testTag("notify_why"),
        )
    }
    }
}
