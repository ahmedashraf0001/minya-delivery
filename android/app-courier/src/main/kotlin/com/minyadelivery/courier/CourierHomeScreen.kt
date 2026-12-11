package com.minyadelivery.courier

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.minyadelivery.core.designsystem.components.PrimaryButton
import com.minyadelivery.core.designsystem.components.SecondaryButton
import com.minyadelivery.core.designsystem.components.YellowHeaderField
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.courier.CourierPhotoKind
import com.minyadelivery.core.map.MinyaTrackingMap
import java.io.File
import kotlinx.coroutines.launch

/** The signed-in courier: off shift, waiting, an offer, or an active order. */
@Composable
fun CourierHomeScreen(viewModel: CourierHomeViewModel, modifier: Modifier = Modifier) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    val permissions = remember {
        buildList {
            add(Manifest.permission.ACCESS_FINE_LOCATION)
            add(Manifest.permission.ACCESS_COARSE_LOCATION)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) add(Manifest.permission.POST_NOTIFICATIONS)
        }.toTypedArray()
    }
    val permissionLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        val granted = DeviceLocationSource.hasPermission(context)
        viewModel.onLocationPermission(granted)
        if (granted && viewModel.uiState.value.work.phase == CourierPhase.ON_SHIFT) {
            CourierLocationService.start(context)
        }
    }

    // The shot being taken and what it is for, kept across the camera's own screen.
    var capturePath by rememberSaveable { mutableStateOf<String?>(null) }
    var captureKind by rememberSaveable { mutableStateOf<CourierPhotoKind?>(null) }
    val cameraLauncher = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { saved ->
        val path = capturePath
        val kind = captureKind
        capturePath = null
        captureKind = null
        if (!saved || path == null || kind == null) return@rememberLauncherForActivityResult
        scope.launch {
            val file = File(path)
            val photo = CourierPhotos.compress(context, Uri.fromFile(file))
            runCatching { file.delete() }
            when (kind) {
                CourierPhotoKind.PRICE -> viewModel.onPricePhoto(photo)
                CourierPhotoKind.RECEIPT -> viewModel.onReceiptPhoto(photo)
            }
        }
    }
    val takePhoto: (CourierPhotoKind) -> Unit = { kind ->
        val file = CourierPhotos.newCaptureFile(context)
        capturePath = file.absolutePath
        captureKind = kind
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        runCatching { cameraLauncher.launch(uri) }
    }
    val call: (String) -> Unit = { phone ->
        runCatching {
            context.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:$phone")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
    }

    val phase = state.work.phase
    LaunchedEffect(phase) {
        val granted = DeviceLocationSource.hasPermission(context)
        viewModel.onLocationPermission(granted)
        if (phase == CourierPhase.ON_SHIFT) {
            if (granted) CourierLocationService.start(context) else permissionLauncher.launch(permissions)
        }
    }

    val work = state.work
    when {
        phase == CourierPhase.LOADING -> CourierLoadingContent(
            problem = work.problem,
            onRetry = viewModel::onRefresh,
            modifier = modifier,
        )
        phase == CourierPhase.OFF_SHIFT -> CourierOffShiftContent(
            state = state.account,
            onSignOut = viewModel::onSignOut,
            onStartShift = viewModel::onStartShift,
            startingShift = work.pending == CourierPending.START_SHIFT,
            problem = work.problem,
            onDismissProblem = viewModel::onDismissProblem,
            modifier = modifier,
        )
        work.order != null -> CourierOrderContent(
            state = state,
            onPrimary = viewModel::onPrimary,
            onResendPrice = viewModel::onResendPrice,
            onPriceChange = viewModel::onPriceChange,
            onTakePhoto = takePhoto,
            onCall = call,
            onDismissProblem = viewModel::onDismissProblem,
            modifier = modifier,
        )
        work.offer != null -> CourierOfferContent(
            offer = work.offer,
            busy = work.pending != null,
            problem = work.problem,
            onAccept = viewModel::onAcceptOffer,
            onDecline = viewModel::onDeclineOffer,
            onExpired = viewModel::onOfferExpired,
            onDismissProblem = viewModel::onDismissProblem,
            modifier = modifier,
        )
        else -> CourierWaitingContent(
            state = state,
            onEndShift = viewModel::onEndShift,
            onAllowLocation = { permissionLauncher.launch(permissions) },
            onDismissProblem = viewModel::onDismissProblem,
            modifier = modifier,
        )
    }
}

@Composable
fun CourierLoadingContent(problem: CourierProblem?, onRetry: () -> Unit, modifier: Modifier = Modifier) {
    Box(
        modifier = modifier
            .fillMaxSize()
            .background(MinyaTheme.colors.bg)
            .padding(MinyaSpacing.screenMargin)
            .testTag("courier_loading_root"),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s16),
        ) {
            if (problem == null) {
                Text(
                    text = stringResource(R.string.courier_loading),
                    style = MinyaTheme.typography.body,
                    color = MinyaTheme.colors.ink2,
                )
            } else {
                CourierProblemBanner(problem = problem, onDismiss = onRetry)
                SecondaryButton(
                    text = stringResource(R.string.courier_retry),
                    onClick = onRetry,
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("courier_retry"),
                )
            }
        }
    }
}

/** On shift without an order: the courier's own spot on the map, waiting for an offer. */
@Composable
fun CourierWaitingContent(
    state: CourierHomeUiState,
    onEndShift: () -> Unit,
    onAllowLocation: () -> Unit,
    onDismissProblem: () -> Unit,
    modifier: Modifier = Modifier,
    showMap: Boolean = true,
) {
    val colors = MinyaTheme.colors
    val work = state.work
    Column(
        modifier = modifier
            .fillMaxSize()
            .background(colors.bg)
            .navigationBarsPadding()
            .testTag("courier_waiting_root"),
    ) {
        Column(
            modifier = Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState()),
        ) {
            YellowHeaderField(
                badgeText = stringResource(R.string.courier_on_shift_badge),
                title = stringResource(R.string.courier_on_shift_title),
                titleStyle = MinyaTheme.typography.screenQuestion,
                showRider = true,
            )
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s16),
                verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
            ) {
                CourierProblemBanner(problem = work.problem, onDismiss = onDismissProblem)
                if (!state.locationAllowed) {
                    CourierCard(modifier = Modifier.testTag("courier_location_needed")) {
                        Text(
                            text = stringResource(R.string.courier_location_needed_title),
                            style = MinyaTheme.typography.titleButton,
                            color = colors.ink,
                        )
                        Text(
                            text = stringResource(R.string.courier_location_needed_body),
                            style = MinyaTheme.typography.body,
                            color = colors.ink2,
                        )
                        PrimaryButton(
                            text = stringResource(R.string.courier_location_allow),
                            onClick = onAllowLocation,
                            modifier = Modifier
                                .fillMaxWidth()
                                .testTag("courier_location_allow"),
                        )
                    }
                }
                Text(
                    text = stringResource(R.string.courier_on_shift_body),
                    style = MinyaTheme.typography.body,
                    color = colors.ink2,
                )
                CourierLinkNote(link = work.link)
                if (showMap && work.fixes.isNotEmpty()) {
                    MinyaTrackingMap(
                        model = courierMapModel(work, CourierRoute()),
                        followLabel = stringResource(R.string.courier_follow_me),
                        playbackDelayMs = 1_500L,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(260.dp)
                            .testTag("courier_waiting_map"),
                    )
                }
            }
        }
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s12),
        ) {
            val ending = work.pending == CourierPending.END_SHIFT
            SecondaryButton(
                text = stringResource(if (ending) R.string.courier_ending_shift else R.string.courier_end_shift),
                onClick = onEndShift,
                enabled = work.pending == null,
                destructive = true,
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("courier_end_shift"),
            )
        }
    }
}
