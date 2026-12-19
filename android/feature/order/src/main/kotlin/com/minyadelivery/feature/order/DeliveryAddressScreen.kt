package com.minyadelivery.feature.order

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.minyadelivery.core.designsystem.components.ScenePinOnStreets
import com.minyadelivery.core.designsystem.components.SetupMessageScreen
import com.minyadelivery.core.designsystem.theme.MinyaMotion
import android.Manifest
import android.content.pm.PackageManager
import com.minyadelivery.core.designsystem.components.RiderLoader
import com.minyadelivery.core.designsystem.components.riseIn
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.minyadelivery.core.designsystem.components.FloatingMapControl
import com.minyadelivery.core.designsystem.components.MessageTone
import com.minyadelivery.core.designsystem.components.MinyaTextField
import com.minyadelivery.core.designsystem.components.MinyaTopBar
import com.minyadelivery.core.designsystem.components.PrimaryButton
import com.minyadelivery.core.designsystem.components.SecondaryButton
import com.minyadelivery.core.designsystem.components.StateBadge
import com.minyadelivery.core.designsystem.components.StateBadgeTone
import com.minyadelivery.core.designsystem.components.StatusMessageBanner
import com.minyadelivery.core.designsystem.components.TextLinkButton
import com.minyadelivery.core.designsystem.theme.MinyaRadii
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.CustomerAddress
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.MoneyFormatter
import com.minyadelivery.core.map.BundledMapStyle
import com.minyadelivery.core.map.MapPinKind
import com.minyadelivery.core.map.MinyaPointPickerMap
import kotlinx.coroutines.launch

@Composable
fun DeliveryAddressScreen(
    viewModel: DeliveryAddressViewModel,
    onAddressSelected: (CustomerAddress) -> Unit,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
    allowDebugBypass: Boolean = false,
) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    val handleBack = {
        if (!viewModel.onBackToList()) {
            onBack()
        }
    }
    BackHandler(onBack = handleBack)

    val fetchLocation = {
        scope.launch {
            viewModel.onLocationFetchStarted()
            val resolved = DeviceLocationHelper.fetchAndDescribeLocation(context)
            viewModel.onLocationResolved(resolved?.point, resolved?.street, resolved?.landmark)
        }
    }

    val permissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestMultiplePermissions(),
    ) { grants ->
        val granted = grants[Manifest.permission.ACCESS_FINE_LOCATION] == true ||
            grants[Manifest.permission.ACCESS_COARSE_LOCATION] == true
        if (granted) {
            fetchLocation()
        } else {
            viewModel.onLocationPermissionDenied()
        }
    }

    var explainLocation by rememberSaveable { mutableStateOf(false) }
    val onMyLocationClick: () -> Unit = {
        val hasFine = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACCESS_FINE_LOCATION,
        ) == PackageManager.PERMISSION_GRANTED
        val hasCoarse = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACCESS_COARSE_LOCATION,
        ) == PackageManager.PERMISSION_GRANTED
        if (hasFine || hasCoarse) {
            fetchLocation()
        } else {
            // Say why first; the phone's own question comes after the allow button.
            explainLocation = true
        }
    }

    val resources = context.resources
    val onDebugSnapToServiceArea: (() -> Unit)? = if (allowDebugBypass) {
        {
            viewModel.onLocationResolved(
                point = BundledMapStyle.MINYA_CENTER,
                street = resources.getString(R.string.order_address_debug_street),
                landmark = resources.getString(R.string.order_address_debug_landmark),
            )
        }
    } else {
        null
    }

    Box(modifier.fillMaxSize()) {
    DeliveryAddressContent(
            state = state,
            onBack = handleBack,
            onRetryLoad = viewModel::loadAddressesAndService,
            onOpenAddNew = viewModel::onOpenAddNew,
            onSelectSaved = { addr -> viewModel.onSelectSavedAddress(addr, onAddressSelected) },
            onMapCenterChanged = viewModel::onMapCenterChanged,
            onMyLocationClick = onMyLocationClick,
            onStreetChanged = viewModel::onStreetChanged,
            onEditStreet = viewModel::onEditStreet,
            onLandmarkChanged = viewModel::onLandmarkChanged,
            onSaveNewAddress = { viewModel.onSaveNewAddress(onAddressSelected) },
            onDebugSnapToServiceArea = onDebugSnapToServiceArea,
            modifier = Modifier,
        )
        AnimatedVisibility(
            visible = explainLocation,
            enter = fadeIn(tween(MinyaMotion.durationLargeMs)),
            exit = fadeOut(tween(MinyaMotion.durationSmallMs)),
        ) {
            BackHandler { explainLocation = false }
            SetupMessageScreen(
                scene = { ScenePinOnStreets() },
                title = stringResource(R.string.order_location_why_title),
                body = stringResource(R.string.order_location_why_body),
                action = stringResource(R.string.order_location_why_allow),
                onAction = {
                    explainLocation = false
                    permissionLauncher.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
                },
                secondary = stringResource(R.string.order_location_why_type),
                onSecondary = { explainLocation = false },
                modifier = Modifier.testTag("location_why"),
            )
        }
    }
}

@Composable
fun DeliveryAddressContent(
    state: DeliveryAddressUiState,
    onBack: () -> Unit,
    onRetryLoad: () -> Unit,
    onOpenAddNew: () -> Unit,
    onSelectSaved: (CustomerAddress) -> Unit,
    onMapCenterChanged: (GeoPoint) -> Unit,
    onMyLocationClick: () -> Unit,
    onStreetChanged: (String) -> Unit,
    onLandmarkChanged: (String) -> Unit,
    onSaveNewAddress: () -> Unit,
    modifier: Modifier = Modifier,
    onDebugSnapToServiceArea: (() -> Unit)? = null,
    onEditStreet: () -> Unit = {},
) {
    val colors = MinyaTheme.colors
    val resources = LocalResources.current

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(colors.bg)
            .navigationBarsPadding()
            .imePadding()
            .testTag("delivery_address_root"),
    ) {
        MinyaTopBar(
            title = stringResource(
                if (state.mode == AddressScreenMode.LIST) {
                    R.string.order_delivery_address_title
                } else {
                    R.string.order_address_add_new
                },
            ),
            onBack = onBack,
            backButtonModifier = Modifier.testTag("address_back_button"),
        )

        if (state.isLoading) {
            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .padding(MinyaSpacing.s24),
                contentAlignment = Alignment.Center,
            ) {
                RiderLoader(label = stringResource(R.string.order_address_loading), modifier = Modifier.riseIn())
            }
            return
        }

        if (state.loadError != null) {
            Column(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .padding(MinyaSpacing.screenMargin),
                verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s16),
            ) {
                val msg = OrderCopy.mapApiError(resources, state.loadError)
                StatusMessageBanner(
                    tone = if (msg.isOffline) MessageTone.OFFLINE else MessageTone.ERROR,
                    title = msg.title,
                    body = msg.body,
                    modifier = Modifier.testTag("address_load_error"),
                )
                PrimaryButton(
                    text = stringResource(R.string.order_retry),
                    onClick = onRetryLoad,
                    modifier = Modifier.testTag("address_retry_button"),
                )
            }
            return
        }

        if (state.mode == AddressScreenMode.LIST) {
            Column(
                modifier = Modifier
                    .weight(1f)
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s8),
                verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
            ) {
                state.addresses.forEach { addr ->
                    val selected = addr.id == state.selectedAddressId && addr.isInsideServiceArea
                    val bg = if (selected) colors.teal else colors.paper
                    val fg = if (selected) colors.onTeal else colors.ink
                    val subFg = if (selected) colors.tealSoft else colors.ink2

                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(MinyaRadii.card))
                            .background(bg)
                            .clickable(enabled = addr.isInsideServiceArea, role = Role.Button) {
                                onSelectSaved(addr)
                            }
                            .padding(MinyaSpacing.s16)
                            .testTag("saved_address_${addr.id}"),
                        verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                text = addr.street,
                                style = MinyaTheme.typography.bodyBold,
                                color = fg,
                                modifier = Modifier.weight(1f),
                            )
                            if (selected) {
                                Text(
                                    text = "✓",
                                    style = MinyaTheme.typography.titleButton,
                                    color = colors.onTeal,
                                )
                            }
                        }

                        val landmark = addr.landmark
                        if (!landmark.isNullOrBlank()) {
                            Text(
                                text = landmark,
                                style = MinyaTheme.typography.secondary,
                                color = subFg,
                            )
                        }

                        val deliveryFee = addr.deliveryFeePiastres
                        if (addr.isInsideServiceArea && deliveryFee != null) {
                            Text(
                                text = stringResource(
                                    R.string.order_address_fee,
                                    MoneyFormatter.formatEgp(deliveryFee),
                                ),
                                style = MinyaTheme.typography.secondaryTabular,
                                color = if (selected) colors.onTeal else colors.teal,
                            )
                        } else {
                            StateBadge(
                                label = stringResource(R.string.order_address_outside_badge),
                                tone = StateBadgeTone.RED,
                            )
                        }
                    }
                }
            }

            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s12),
            ) {
                PrimaryButton(
                    text = stringResource(R.string.order_address_add_new),
                    onClick = onOpenAddNew,
                    modifier = Modifier.testTag("address_add_new_button"),
                )
            }
        } else {
            // ADD_NEW mode: 3D Map picker + outside check BEFORE street/landmark entry
            // The pin keeps its last shape while a check runs, so it does not flicker under the finger.
            var pinOutside by remember { mutableStateOf(false) }
            val isOutside = when (state.areaCheck) {
                is AreaCheckUiState.Outside -> true
                is AreaCheckUiState.Inside -> false
                else -> pinOutside
            }
            SideEffect { pinOutside = isOutside }
            Column(
                modifier = Modifier
                    .weight(1f)
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s8),
                verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(280.dp)
                        .clip(RoundedCornerShape(MinyaRadii.card)),
                ) {
                    MinyaPointPickerMap(
                        initialPoint = state.pickedPoint,
                        pinKind = MapPinKind.CUSTOMER,
                        isOutsideArea = isOutside,
                        moveToPoint = state.moveToPoint,
                        moveRequestKey = state.moveRequestKey,
                        onCenterChanged = onMapCenterChanged,
                        modifier = Modifier.fillMaxSize(),
                    )
                    FloatingMapControl(
                        text = stringResource(
                            if (state.isLocating) R.string.order_address_locating else R.string.order_address_my_location,
                        ),
                        onClick = onMyLocationClick,
                        enabled = !state.isLocating,
                        modifier = Modifier
                            .align(Alignment.TopEnd)
                            .padding(MinyaSpacing.s12)
                            .testTag("address_my_location_button"),
                    )
                }

                state.locationNotice?.let { noticeRes ->
                    Text(
                        text = stringResource(noticeRes),
                        style = MinyaTheme.typography.secondary,
                        color = colors.ink2,
                        modifier = Modifier.testTag("address_location_notice"),
                    )
                }

                when (val check = state.areaCheck) {
                    AreaCheckUiState.Idle,
                    AreaCheckUiState.Checking,
                    -> {
                        StateBadge(
                            label = stringResource(R.string.order_address_checking_area),
                            tone = StateBadgeTone.PAPER,
                        )
                    }

                    is AreaCheckUiState.Inside -> {
                        StateBadge(
                            label = stringResource(
                                R.string.order_address_inside_area,
                                check.zoneName,
                                MoneyFormatter.formatEgp(check.deliveryFeePiastres),
                            ),
                            tone = StateBadgeTone.TEAL,
                            modifier = Modifier.testTag("address_inside_badge"),
                        )

                        // The pin already named the street: one filled line, edited only when asked.
                        if (state.streetInput.isNotBlank() && !state.streetEditing) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(MinyaRadii.control))
                                    .background(colors.paper)
                                    .padding(start = MinyaSpacing.s16, end = MinyaSpacing.s4)
                                    .testTag("address_street_line"),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Column(Modifier.weight(1f).padding(vertical = MinyaSpacing.s8)) {
                                    Text(
                                        text = stringResource(R.string.order_address_street_label),
                                        style = MinyaTheme.typography.secondary,
                                        color = colors.ink2,
                                    )
                                    Text(text = state.streetInput, style = MinyaTheme.typography.bodyBold, color = colors.ink)
                                }
                                TextLinkButton(
                                    stringResource(R.string.order_address_street_edit),
                                    onEditStreet,
                                    Modifier.testTag("address_street_edit"),
                                )
                            }
                        } else {
                            MinyaTextField(
                                value = state.streetInput,
                                onValueChange = onStreetChanged,
                                label = stringResource(R.string.order_address_street_label),
                                placeholder = stringResource(R.string.order_address_street_placeholder),
                                inputModifier = Modifier.testTag("address_street_input"),
                            )
                        }

                        MinyaTextField(
                            value = state.landmarkInput,
                            onValueChange = onLandmarkChanged,
                            label = stringResource(R.string.order_address_landmark_label),
                            placeholder = stringResource(R.string.order_address_landmark_placeholder),
                            inputModifier = Modifier.testTag("address_landmark_input"),
                        )
                    }

                    AreaCheckUiState.Outside -> {
                        // Outside service area says so BEFORE the customer writes street/landmark
                        StatusMessageBanner(
                            tone = MessageTone.ERROR,
                            title = stringResource(R.string.order_address_outside_title),
                            body = stringResource(R.string.order_address_outside_body),
                            modifier = Modifier.testTag("address_outside_banner"),
                        )
                        if (onDebugSnapToServiceArea != null) {
                            SecondaryButton(
                                text = stringResource(R.string.order_address_debug_use_minya),
                                onClick = onDebugSnapToServiceArea,
                                modifier = Modifier.fillMaxWidth().testTag("address_debug_minya_button"),
                            )
                        }
                    }

                    is AreaCheckUiState.Error -> {
                        val msg = OrderCopy.mapApiError(resources, check.error)
                        StatusMessageBanner(
                            tone = if (msg.isOffline) MessageTone.OFFLINE else MessageTone.ERROR,
                            title = msg.title,
                            body = msg.body,
                            modifier = Modifier.testTag("address_check_error"),
                        )
                        SecondaryButton(
                            text = stringResource(R.string.order_address_recheck_area),
                            onClick = { onMapCenterChanged(state.pickedPoint) },
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                }

                if (state.saveError != null) {
                    val msg = OrderCopy.mapApiError(resources, state.saveError)
                    StatusMessageBanner(
                        tone = if (msg.isOffline) MessageTone.OFFLINE else MessageTone.ERROR,
                        title = msg.title,
                        body = msg.body,
                    )
                }
            }

            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s12),
            ) {
                PrimaryButton(
                    text = stringResource(
                        when {
                            state.areaCheck is AreaCheckUiState.Outside -> R.string.order_err_outside_zone_title
                            state.isSaving -> R.string.order_address_saving
                            else -> R.string.order_address_confirm_save
                        },
                    ),
                    onClick = onSaveNewAddress,
                    enabled = state.canSaveNewAddress,
                    loading = state.isSaving,
                    modifier = Modifier.testTag("address_save_button"),
                )
            }
        }
    }
}
