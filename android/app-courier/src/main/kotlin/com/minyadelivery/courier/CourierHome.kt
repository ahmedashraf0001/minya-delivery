package com.minyadelivery.courier

import kotlinx.coroutines.flow.distinctUntilChangedBy
import kotlinx.coroutines.flow.map
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.Lifecycle
import androidx.compose.runtime.DisposableEffect
import android.content.Context
import android.content.Intent
import android.os.PowerManager
import android.provider.Settings
import androidx.activity.compose.BackHandler
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import com.minyadelivery.core.designsystem.components.SceneRider
import com.minyadelivery.core.designsystem.components.SceneRoad
import com.minyadelivery.core.designsystem.components.SceneSpot
import com.minyadelivery.core.designsystem.components.SetupMessageScreen
import androidx.compose.ui.unit.dp
import com.minyadelivery.core.designsystem.components.Spot
import android.Manifest
import android.os.Build
import android.os.SystemClock
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewmodel.CreationExtras
import androidx.lifecycle.viewmodel.compose.viewModel
import com.minyadelivery.feature.courier.CourierWorkScreen
import com.minyadelivery.feature.courier.CourierWorkViewModel

/** Signed in as a courier: off shift until they start it, then the work screen. */
@Composable
fun CourierHome(container: CourierAppDependencies, homeViewModel: CourierHomeViewModel) {
    val context = LocalContext.current.applicationContext
    val work: CourierWorkViewModel = viewModel(
        factory = object : ViewModelProvider.Factory {
            @Suppress("UNCHECKED_CAST")
            override fun <T : ViewModel> create(modelClass: Class<T>, extras: CreationExtras): T =
                CourierWorkViewModel(
                    api = container.courierApi,
                    session = container.session,
                    streets = container.town::streets,
                    steadyClockMs = SystemClock::elapsedRealtime,
                    onShiftChanged = { on -> if (on) ShiftLocationService.start(context) else ShiftLocationService.stop(context) },
                ) as T
        },
    )
    var locationRefused by remember { mutableStateOf(false) }
    val askLocationNow = remember { mutableStateOf(false) }
    // Phones that save battery stop the shift's service with the screen off: ask once, before the first shift.
    val prefs = remember { context.getSharedPreferences("minya_courier", Context.MODE_PRIVATE) }
    var explainBattery by remember { mutableStateOf(false) }
    val batteryFree = { context.getSystemService(PowerManager::class.java)?.isIgnoringBatteryOptimizations(context.packageName) ?: true }
    val proceed: () -> Unit = {
        if (ShiftLocationService.hasFineLocation(context)) {
            work.startShift()
        } else {
            askLocationNow.value = true
        }
    }
    val askLocation = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        if (granted[Manifest.permission.ACCESS_FINE_LOCATION] == true) {
            locationRefused = false
            work.startShift()
        } else {
            locationRefused = true
        }
    }
    // The service may still run from before the app was closed: the shift goes on.
    LaunchedEffect(Unit) { if (ShiftLocationService.isRunning) work.resumeShift() }

    if (askLocationNow.value) {
        LaunchedEffect(Unit) {
            askLocationNow.value = false
            askLocation.launch(
                buildList {
                    add(Manifest.permission.ACCESS_FINE_LOCATION)
                    add(Manifest.permission.ACCESS_COARSE_LOCATION)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) add(Manifest.permission.POST_NOTIFICATIONS)
                }.toTypedArray(),
            )
        }
    }

    // Offers that arrive while the app is behind another one ring; coming back to the front clears the ring.
    val lifecycle = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(work, lifecycle) {
        work.uiState
            .map { it.offer }
            .distinctUntilChangedBy { it?.orderId }
            .collect { offer ->
                if (offer != null && !lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) {
                    OfferAlert.show(context, offer)
                } else {
                    OfferAlert.clear(context)
                }
            }
    }
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_RESUME) OfferAlert.clear(context) }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }

    // Offers ring as notifications: ask once, at the start, not hidden behind the location question.
    val askNotifications = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }
    var explainNotifications by remember {
        mutableStateOf(
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                !prefs.getBoolean("notifications_asked", false) &&
                androidx.core.content.ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
                android.content.pm.PackageManager.PERMISSION_GRANTED,
        )
    }
    if (explainNotifications) {
        val done = {
            prefs.edit().putBoolean("notifications_asked", true).apply()
            explainNotifications = false
        }
        BackHandler { done() }
        SetupMessageScreen(
            scene = {
                SceneSpot(Spot.BELL)
                SceneRoad(moving = false)
            },
            title = stringResource(R.string.courier_notify_title),
            body = stringResource(R.string.courier_notify_body),
            action = stringResource(R.string.courier_notify_allow),
            onAction = {
                done()
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
            },
            secondary = stringResource(R.string.courier_battery_later),
            onSecondary = done,
            modifier = Modifier.testTag("notify_why"),
        )
        return
    }

    if (explainBattery) {
        BackHandler { explainBattery = false }
        SetupMessageScreen(
            scene = {
                SceneSpot(Spot.BATTERY)
                SceneRoad()
                SceneRider(position = 1f, width = 120.dp)
            },
            title = stringResource(R.string.courier_battery_title),
            body = stringResource(R.string.courier_battery_body),
            action = stringResource(R.string.courier_battery_allow),
            onAction = {
                prefs.edit().putBoolean("battery_asked", true).apply()
                explainBattery = false
                runCatching { context.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            },
            secondary = stringResource(R.string.courier_battery_later),
            onSecondary = {
                prefs.edit().putBoolean("battery_asked", true).apply()
                explainBattery = false
                proceed()
            },
            modifier = Modifier.testTag("battery_why"),
        )
        return
    }

    CourierWorkScreen(
        viewModel = work,
        town = container.town,
        adminPhone = BuildConfig.ADMIN_PHONE.ifBlank { null },
        offShift = { starting, notice, onStart ->
            CourierOffShiftScreen(
                viewModel = homeViewModel,
                starting = starting,
                notice = notice ?: if (locationRefused) stringResource(R.string.courier_location_needed) else null,
                onStartShift = {
                    if (!batteryFree() && !prefs.getBoolean("battery_asked", false)) {
                        explainBattery = true
                    } else if (ShiftLocationService.hasFineLocation(context)) {
                        onStart()
                    } else {
                        askLocation.launch(
                            buildList {
                                add(Manifest.permission.ACCESS_FINE_LOCATION)
                                add(Manifest.permission.ACCESS_COARSE_LOCATION)
                                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) add(Manifest.permission.POST_NOTIFICATIONS)
                            }.toTypedArray(),
                        )
                    }
                },
            )
        },
    )
}
