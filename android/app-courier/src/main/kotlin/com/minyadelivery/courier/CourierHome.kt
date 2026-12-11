package com.minyadelivery.courier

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

    CourierWorkScreen(
        viewModel = work,
        town = container.town,
        offShift = { starting, notice, onStart ->
            CourierOffShiftScreen(
                viewModel = homeViewModel,
                starting = starting,
                notice = notice ?: if (locationRefused) stringResource(R.string.courier_location_needed) else null,
                onStartShift = {
                    if (ShiftLocationService.hasFineLocation(context)) {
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
