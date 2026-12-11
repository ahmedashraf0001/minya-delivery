package com.minyadelivery.feature.order

import com.minyadelivery.core.designsystem.theme.OnYellow
import com.minyadelivery.core.media.PhotoProcessor
import android.graphics.BitmapFactory
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.minyadelivery.core.designsystem.components.MessageTone
import com.minyadelivery.core.designsystem.components.MinyaMultilineTextField
import com.minyadelivery.core.designsystem.components.MinyaTextField
import com.minyadelivery.core.designsystem.components.PrimaryButton
import com.minyadelivery.core.designsystem.components.SecondaryButton
import com.minyadelivery.core.designsystem.components.SelectableOptionCard
import com.minyadelivery.core.designsystem.components.StatusMessageBanner
import com.minyadelivery.core.designsystem.components.TealSoftButton
import com.minyadelivery.core.designsystem.components.YellowStepHeader
import com.minyadelivery.core.designsystem.theme.MinyaMotion
import com.minyadelivery.core.designsystem.theme.MinyaRadii
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.DraftAttachment
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.MoneyFormatter
import com.minyadelivery.core.domain.PaymentMethod
import com.minyadelivery.core.domain.UploadStatus
import com.minyadelivery.core.map.BundledMapStyle
import com.minyadelivery.core.map.MapPinKind
import com.minyadelivery.core.map.MinyaPointPickerMap
import java.io.File
import kotlinx.coroutines.delay

@Composable
fun OrderRequestScreen(
    viewModel: OrderRequestViewModel,
    onExitToHome: () -> Unit,
    onOpenAddressPicker: () -> Unit,
    onOrderCreated: (orderId: String, editKeptAsNewDraft: Boolean) -> Unit,
    modifier: Modifier = Modifier,
) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val appContext = context.applicationContext
    // Survives the app being closed behind the camera, which happens on phones with little memory.
    var pendingCameraPath by rememberSaveable { mutableStateOf<String?>(null) }

    val handleBack = {
        if (!viewModel.onPreviousStep()) {
            onExitToHome()
        }
    }
    BackHandler(onBack = handleBack)

    // System Photo Picker (zero storage permissions needed)
    val photoPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickVisualMedia(),
    ) { uri: Uri? ->
        if (uri != null) viewModel.onPhotoTaken { PhotoProcessor.processUri(appContext, uri) }
    }

    // Camera capture via FileProvider
    val cameraLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.TakePicture(),
    ) { saved ->
        val file = pendingCameraPath?.let(::File)
        pendingCameraPath = null
        if (saved && file != null && file.exists()) {
            viewModel.onPhotoTaken {
                try {
                    PhotoProcessor.processUri(appContext, Uri.fromFile(file))
                } finally {
                    file.delete()
                }
            }
        } else {
            file?.delete()
        }
    }

    // "Request sent" moment (< 900 ms, respects reduced motion, never blocks input)
    val sentId = state.sentOrderId
    if (sentId != null) {
        RequestSentMoment(
            onContinue = { onOrderCreated(sentId, state.editKeptAsNewDraft) },
            modifier = modifier,
        )
        return
    }

    OrderRequestContent(
        state = state,
        onBack = handleBack,
        onRequestTextChanged = viewModel::onRequestTextChanged,
        onPickGalleryPhoto = {
            photoPickerLauncher.launch(
                PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly),
            )
        },
        onTakeCameraPhoto = {
            val file = PhotoProcessor.createTempCameraFile(context)
            pendingCameraPath = file.path
            val authority = "${context.packageName}.fileprovider"
            val uri = FileProvider.getUriForFile(context, authority, file)
            cameraLauncher.launch(uri)
        },
        onRemoveAttachment = viewModel::onRemoveAttachment,
        onRetryAttachment = viewModel::onRetryAttachment,
        onPurchasePlaceTextChanged = viewModel::onPurchasePlaceTextChanged,
        onSelectAnyNearby = viewModel::onSelectAnyNearby,
        onToggleMapPicker = viewModel::onToggleStep2MapPicker,
        onPurchasePointPicked = viewModel::onPurchasePointPicked,
        onClearPurchasePoint = viewModel::onClearPurchasePoint,
        onBudgetStep = viewModel::onBudgetStep,
        onBudgetTextChanged = viewModel::onBudgetTextChanged,
        onSelectPaymentMethod = viewModel::onPaymentMethodSelected,
        onOpenAddressPicker = onOpenAddressPicker,
        onRetryConfig = viewModel::loadConfig,
        onNextStep = viewModel::onNextStep,
        onSubmitOrder = viewModel::onSubmitOrder,
        modifier = modifier,
    )
}

@Composable
fun RequestSentMoment(
    onContinue: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val colors = MinyaTheme.colors
    val reducedMotion = remember(context) {
        val scale = runCatching {
            Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f)
        }.getOrDefault(1f)
        scale == 0f
    }
    val progress = remember { Animatable(if (reducedMotion) 1f else 0f) }

    LaunchedEffect(Unit) {
        if (!reducedMotion) {
            progress.animateTo(
                targetValue = 1f,
                animationSpec = tween(durationMillis = 420, easing = MinyaMotion.standardEasing),
            )
            delay(360L)
        } else {
            delay(180L)
        }
        onContinue()
    }

    Box(
        modifier = modifier
            .fillMaxSize()
            .background(colors.yellow)
            .clickable(role = Role.Button, onClick = onContinue)
            .padding(MinyaSpacing.s24)
            .testTag("request_sent_moment"),
        contentAlignment = Alignment.Center,
    ) {
        OnYellow {
        @Suppress("NAME_SHADOWING") val colors = MinyaTheme.colors
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s16),
            modifier = Modifier
                .alpha(progress.value)
                .graphicsLayer {
                    val s = 0.92f + 0.08f * progress.value
                    scaleX = s
                    scaleY = s
                },
        ) {
            Box(
                modifier = Modifier
                    .size(72.dp)
                    .clip(CircleShape)
                    .background(colors.ink),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = "✓",
                    style = MinyaTheme.typography.homeQuestion,
                    color = colors.onPrimary,
                )
            }
            Text(
                text = stringResource(R.string.order_request_sent_title),
                style = MinyaTheme.typography.homeQuestion,
                color = colors.ink,
                textAlign = TextAlign.Center,
            )
            Text(
                text = stringResource(R.string.order_request_sent_body),
                style = MinyaTheme.typography.body,
                color = colors.ink,
                textAlign = TextAlign.Center,
            )
        }
    }
}
}

@Composable
fun OrderRequestContent(
    state: OrderRequestUiState,
    onBack: () -> Unit,
    onRequestTextChanged: (String) -> Unit,
    onPickGalleryPhoto: () -> Unit,
    onTakeCameraPhoto: () -> Unit,
    onRemoveAttachment: (String) -> Unit,
    onRetryAttachment: (String) -> Unit,
    onPurchasePlaceTextChanged: (String) -> Unit,
    onSelectAnyNearby: (Boolean) -> Unit,
    onToggleMapPicker: (Boolean) -> Unit,
    onPurchasePointPicked: (GeoPoint) -> Unit,
    onClearPurchasePoint: () -> Unit,
    onBudgetStep: (Int) -> Unit,
    onBudgetTextChanged: (String) -> Unit,
    onSelectPaymentMethod: (PaymentMethod) -> Unit,
    onOpenAddressPicker: () -> Unit,
    onRetryConfig: () -> Unit,
    onNextStep: () -> Unit,
    onSubmitOrder: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = MinyaTheme.colors
    val step = state.draft.step
    val whereSummary = when {
        state.draft.anyNearbyPlace -> stringResource(R.string.order_any_nearby_place)
        state.draft.purchasePlaceText.isNotBlank() -> state.draft.purchasePlaceText.trim()
        state.draft.purchasePoint != null -> stringResource(R.string.order_request_point_on_map)
        else -> stringResource(R.string.order_any_nearby_place)
    }
    val headerSummary = when (step) {
        2 -> stringResource(R.string.order_request_summary_prefix, state.draft.requestText.trim())
        3 -> "${state.draft.requestText.trim()} · $whereSummary"
        else -> null
    }

    // Every step opens at its top, wherever the one before it was scrolled to.
    val scroll = key(step) { rememberScrollState() }

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(colors.bg)
            .navigationBarsPadding()
            .imePadding()
            .testTag("order_request_root_step_$step"),
    ) {
        YellowStepHeader(
            step = step,
            totalSteps = 3,
            onBack = onBack,
            summaryText = headerSummary,
            backButtonModifier = Modifier.testTag("request_back_button"),
        )

        Column(
            modifier = Modifier
                .weight(1f)
                .verticalScroll(scroll)
                .padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s16),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s16),
        ) {
            when (step) {
                1 -> Step1WhatSection(
                    state = state,
                    onRequestTextChanged = onRequestTextChanged,
                    onPickGalleryPhoto = onPickGalleryPhoto,
                    onTakeCameraPhoto = onTakeCameraPhoto,
                    onRemoveAttachment = onRemoveAttachment,
                    onRetryAttachment = onRetryAttachment,
                )

                2 -> Step2WhereSection(
                    state = state,
                    onPurchasePlaceTextChanged = onPurchasePlaceTextChanged,
                    onSelectAnyNearby = onSelectAnyNearby,
                    onToggleMapPicker = onToggleMapPicker,
                    onPurchasePointPicked = onPurchasePointPicked,
                    onClearPurchasePoint = onClearPurchasePoint,
                )

                else -> Step3BudgetSection(
                    state = state,
                    onBudgetStep = onBudgetStep,
                    onBudgetTextChanged = onBudgetTextChanged,
                    onSelectPaymentMethod = onSelectPaymentMethod,
                    onOpenAddressPicker = onOpenAddressPicker,
                    onRetryConfig = onRetryConfig,
                    onRetryAttachment = onRetryAttachment,
                    onRemoveAttachment = onRemoveAttachment,
                )
            }
        }

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s12),
        ) {
            if (step < 3) {
                PrimaryButton(
                    text = stringResource(R.string.order_request_next),
                    onClick = onNextStep,
                    enabled = if (step == 1) state.canProceedStep1 else true,
                    modifier = Modifier.testTag("request_next_button"),
                )
            } else {
                PrimaryButton(
                    text = stringResource(
                        if (state.isSubmitting) R.string.order_request_submitting else R.string.order_request_submit,
                    ),
                    onClick = onSubmitOrder,
                    enabled = state.canSubmit,
                    loading = state.isSubmitting,
                    modifier = Modifier.testTag("request_submit_button"),
                )
            }
        }
    }
}

@Composable
private fun Step1WhatSection(
    state: OrderRequestUiState,
    onRequestTextChanged: (String) -> Unit,
    onPickGalleryPhoto: () -> Unit,
    onTakeCameraPhoto: () -> Unit,
    onRemoveAttachment: (String) -> Unit,
    onRetryAttachment: (String) -> Unit,
) {
    val colors = MinyaTheme.colors
    val isLargeFont = LocalDensity.current.fontScale > 1.35f
    val canAddMore = state.draft.attachments.size < MoneyFormatter.MAX_ATTACHMENTS && !state.isProcessingPhoto

    Text(
        text = stringResource(R.string.order_request_step1_question),
        style = MinyaTheme.typography.screenQuestion,
        color = colors.ink,
    )

    MinyaMultilineTextField(
        value = state.draft.requestText,
        onValueChange = onRequestTextChanged,
        placeholder = state.hintText ?: stringResource(R.string.order_home_cat_parts_hint),
        maxChars = MoneyFormatter.MAX_REQUEST_TEXT_LENGTH,
        inputModifier = Modifier.testTag("request_text_input"),
    )

    // Photo picker & camera controls (NO voice button!)
    if (isLargeFont) {
        Column(verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8)) {
            TealSoftButton(
                text = stringResource(
                    R.string.order_request_gallery_large,
                    state.draft.attachments.size,
                    MoneyFormatter.MAX_ATTACHMENTS,
                ),
                onClick = onPickGalleryPhoto,
                enabled = canAddMore,
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("request_pick_photo_button"),
            )
            SecondaryButton(
                text = stringResource(R.string.order_request_camera_large),
                onClick = onTakeCameraPhoto,
                enabled = canAddMore,
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("request_camera_button"),
            )
        }
    } else {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
        ) {
            TealSoftButton(
                text = stringResource(
                    R.string.order_request_gallery,
                    state.draft.attachments.size,
                    MoneyFormatter.MAX_ATTACHMENTS,
                ),
                onClick = onPickGalleryPhoto,
                enabled = canAddMore,
                modifier = Modifier
                    .weight(1f)
                    .testTag("request_pick_photo_button"),
            )
            SecondaryButton(
                text = stringResource(R.string.order_request_camera),
                onClick = onTakeCameraPhoto,
                enabled = canAddMore,
                modifier = Modifier
                    .weight(1f)
                    .testTag("request_camera_button"),
            )
        }
    }

    if (state.isProcessingPhoto) {
        Text(
            text = stringResource(R.string.order_request_processing_photo),
            style = MinyaTheme.typography.secondary,
            color = colors.teal,
        )
    }

    if (state.photoProcessingFailed) {
        StatusMessageBanner(
            tone = MessageTone.ERROR,
            title = stringResource(R.string.order_request_photo_failed_title),
            body = stringResource(R.string.order_request_photo_failed_body),
        )
    }

    if (state.draft.attachments.isNotEmpty()) {
        AttachmentListSection(
            attachments = state.draft.attachments,
            onRemove = onRemoveAttachment,
            onRetry = onRetryAttachment,
        )
    }
}

@Composable
private fun Step2WhereSection(
    state: OrderRequestUiState,
    onPurchasePlaceTextChanged: (String) -> Unit,
    onSelectAnyNearby: (Boolean) -> Unit,
    onToggleMapPicker: (Boolean) -> Unit,
    onPurchasePointPicked: (GeoPoint) -> Unit,
    onClearPurchasePoint: () -> Unit,
) {
    val colors = MinyaTheme.colors

    Text(
        text = stringResource(R.string.order_request_step2_question),
        style = MinyaTheme.typography.screenQuestion,
        color = colors.ink,
    )

    MinyaTextField(
        value = state.draft.purchasePlaceText,
        onValueChange = onPurchasePlaceTextChanged,
        label = stringResource(R.string.order_request_place_label),
        placeholder = stringResource(R.string.order_request_place_placeholder),
        inputModifier = Modifier.testTag("request_place_input"),
    )

    SelectableOptionCard(
        text = stringResource(R.string.order_any_nearby_place),
        selected = state.draft.anyNearbyPlace,
        onClick = { onSelectAnyNearby(!state.draft.anyNearbyPlace) },
        modifier = Modifier.testTag("request_any_nearby_option"),
    )

    if (!state.showMapPickerInStep2) {
        TealSoftButton(
            text = stringResource(R.string.order_request_open_map),
            onClick = { onToggleMapPicker(true) },
            modifier = Modifier
                .fillMaxWidth()
                .testTag("request_open_map_button"),
        )
    } else {
        Column(verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = stringResource(R.string.order_request_map_hint),
                    style = MinyaTheme.typography.secondary,
                    color = colors.ink2,
                    modifier = Modifier.weight(1f),
                )
                SecondaryButton(
                    text = stringResource(R.string.order_request_clear_point),
                    onClick = onClearPurchasePoint,
                    modifier = Modifier.testTag("request_clear_map_point"),
                )
            }
            MinyaPointPickerMap(
                initialPoint = state.draft.purchasePoint ?: BundledMapStyle.MINYA_CENTER,
                pinKind = MapPinKind.SHOP,
                onCenterChanged = onPurchasePointPicked,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(250.dp)
                    .clip(RoundedCornerShape(MinyaRadii.card)),
            )
        }
    }
}

@Composable
private fun Step3BudgetSection(
    state: OrderRequestUiState,
    onBudgetStep: (Int) -> Unit,
    onBudgetTextChanged: (String) -> Unit,
    onSelectPaymentMethod: (PaymentMethod) -> Unit,
    onOpenAddressPicker: () -> Unit,
    onRetryConfig: () -> Unit,
    onRetryAttachment: (String) -> Unit,
    onRemoveAttachment: (String) -> Unit,
) {
    val colors = MinyaTheme.colors
    val resources = LocalResources.current
    val svc = state.serviceInfo
    val addr = state.selectedAddress

    Text(
        text = stringResource(R.string.order_request_step3_title),
        style = MinyaTheme.typography.screenQuestion,
        color = colors.ink,
    )

    if (state.configError != null) {
        val msg = OrderCopy.mapApiError(resources, state.configError)
        StatusMessageBanner(
            tone = if (msg.isOffline) MessageTone.OFFLINE else MessageTone.ERROR,
            title = msg.title,
            body = msg.body,
            modifier = Modifier.testTag("request_config_error"),
        )
        SecondaryButton(
            text = stringResource(R.string.order_retry),
            onClick = onRetryConfig,
            modifier = Modifier
                .fillMaxWidth()
                .testTag("request_retry_config_button"),
        )
    }

    // Budget stepper card matching design/explore/shots/a-02c-req-budget.png
    val isLargeFont = LocalDensity.current.fontScale > 1.35f
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(MinyaRadii.card))
            .background(colors.paper)
            .padding(MinyaSpacing.s20),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
    ) {
        if (isLargeFont) {
            // Stack editable number above -/+ row at large system font so nothing clips at 360dp
            Row(
                verticalAlignment = Alignment.Bottom,
                horizontalArrangement = Arrangement.Center,
                modifier = Modifier.fillMaxWidth(),
            ) {
                BasicTextField(
                    value = state.budgetText,
                    onValueChange = onBudgetTextChanged,
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    textStyle = MinyaTheme.typography.screenQuestion.copy(
                        fontFeatureSettings = "tnum",
                        color = if (state.isBudgetAboveLimit) colors.red else colors.ink,
                        textAlign = TextAlign.Center,
                    ),
                    cursorBrush = SolidColor(colors.teal),
                    decorationBox = { field -> BudgetField(isEmpty = state.budgetText.isEmpty(), field = field) },
                    modifier = Modifier
                        .widthIn(min = 72.dp, max = 180.dp)
                        .testTag("budget_input"),
                )
                Text(
                    text = stringResource(R.string.order_currency_egp),
                    style = MinyaTheme.typography.titleButton,
                    color = colors.ink,
                    modifier = Modifier.padding(bottom = 4.dp),
                )
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
            ) {
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .defaultMinSize(minHeight = MinyaSpacing.primaryButtonHeight)
                        .clip(RoundedCornerShape(MinyaRadii.control))
                        .background(colors.surface)
                        .clickable(role = Role.Button) { onBudgetStep(-1) }
                        .testTag("budget_minus_button"),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(text = "- 5", style = MinyaTheme.typography.titleButton, color = colors.ink)
                }
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .defaultMinSize(minHeight = MinyaSpacing.primaryButtonHeight)
                        .clip(RoundedCornerShape(MinyaRadii.control))
                        .background(colors.surface)
                        .clickable(role = Role.Button) { onBudgetStep(+1) }
                        .testTag("budget_plus_button"),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(text = "+ 5", style = MinyaTheme.typography.titleButton, color = colors.ink)
                }
            }
        } else {
            // RTL layout matches a-02c-req-budget.png: [-] on right, 120 EGP centered, [+] on left
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Box(
                    modifier = Modifier
                        .size(56.dp)
                        .clip(RoundedCornerShape(MinyaRadii.control))
                        .background(colors.surface)
                        .clickable(role = Role.Button) { onBudgetStep(-1) }
                        .testTag("budget_minus_button"),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = "-",
                        style = MinyaTheme.typography.screenQuestion,
                        color = colors.ink,
                    )
                }

                Row(
                    verticalAlignment = Alignment.Bottom,
                    horizontalArrangement = Arrangement.Center,
                    modifier = Modifier
                        .weight(1f)
                        .padding(horizontal = MinyaSpacing.s8),
                ) {
                    BasicTextField(
                        value = state.budgetText,
                        onValueChange = onBudgetTextChanged,
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        textStyle = MinyaTheme.typography.largeNumber.copy(
                            color = if (state.isBudgetAboveLimit) colors.red else colors.ink,
                            textAlign = TextAlign.Center,
                        ),
                        cursorBrush = SolidColor(colors.teal),
                        decorationBox = { field -> BudgetField(isEmpty = state.budgetText.isEmpty(), field = field) },
                        modifier = Modifier
                            .widthIn(min = 60.dp, max = 124.dp)
                            .testTag("budget_input"),
                    )
                    Text(
                        text = stringResource(R.string.order_currency_egp),
                        style = MinyaTheme.typography.titleButton,
                        color = colors.ink,
                        modifier = Modifier.padding(bottom = 8.dp),
                    )
                }

                Box(
                    modifier = Modifier
                        .size(56.dp)
                        .clip(RoundedCornerShape(MinyaRadii.control))
                        .background(colors.surface)
                        .clickable(role = Role.Button) { onBudgetStep(+1) }
                        .testTag("budget_plus_button"),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = "+",
                        style = MinyaTheme.typography.screenQuestion,
                        color = colors.ink,
                    )
                }
            }
        }

        val feePiastres = addr?.deliveryFeePiastres
        if (feePiastres != null) {
            Text(
                text = stringResource(R.string.order_request_delivery_fee, MoneyFormatter.formatEgp(feePiastres)),
                style = MinyaTheme.typography.secondaryTabular,
                color = colors.ink2,
                modifier = Modifier.testTag("request_delivery_fee_text"),
            )
        }
        if (svc != null) {
            Text(
                text = stringResource(R.string.order_request_max_budget, MoneyFormatter.formatEgp(svc.maxBudgetPiastres)),
                style = MinyaTheme.typography.secondaryTabular,
                color = if (state.isBudgetAboveLimit) colors.red else colors.ink2,
                modifier = Modifier.testTag("request_max_budget_text"),
            )
        }
    }

    if (state.isBudgetAboveLimit && svc != null) {
        StatusMessageBanner(
            tone = MessageTone.ERROR,
            title = stringResource(R.string.order_err_budget_exceeds_title),
            body = stringResource(
                R.string.order_request_max_budget_body,
                MoneyFormatter.formatEgp(svc.maxBudgetPiastres),
            ),
            modifier = Modifier.testTag("budget_limit_error"),
        )
    }

    // Delivery address summary row
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(MinyaRadii.card))
            .background(colors.paper)
            .clickable(role = Role.Button, onClick = onOpenAddressPicker)
            .padding(MinyaSpacing.s16)
            .testTag("request_address_row"),
        horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s4),
        ) {
            Text(
                text = stringResource(R.string.order_delivery_address_title),
                style = MinyaTheme.typography.secondary,
                color = colors.ink2,
            )
            Text(
                text = addr?.let { "${it.street}${it.landmark?.let { l -> " · $l" }.orEmpty()}" }
                    ?: stringResource(R.string.order_request_select_address_prompt),
                style = MinyaTheme.typography.bodyBold,
                color = if (addr == null || !addr.isInsideServiceArea) colors.red else colors.ink,
            )
        }
        TealSoftButton(
            text = stringResource(if (addr == null) R.string.order_request_choose else R.string.order_request_change),
            onClick = onOpenAddressPicker,
        )
    }

    // Payment methods strictly from server
    if (svc != null && svc.paymentMethods.isNotEmpty()) {
        Column(verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8)) {
            svc.paymentMethods.forEach { method ->
                SelectableOptionCard(
                    text = OrderCopy.paymentMethodLabel(resources, method),
                    selected = state.draft.paymentMethod == method,
                    onClick = { onSelectPaymentMethod(method) },
                    modifier = Modifier.testTag("payment_method_${method.wireValue}"),
                )
            }
        }
    }

    if (state.draft.attachments.isNotEmpty()) {
        AttachmentListSection(
            attachments = state.draft.attachments,
            onRemove = onRemoveAttachment,
            onRetry = onRetryAttachment,
        )
    }

    if (state.submitError != null) {
        val msg = OrderCopy.mapApiError(resources, state.submitError)
        StatusMessageBanner(
            tone = if (msg.isOffline) MessageTone.OFFLINE else MessageTone.ERROR,
            title = msg.title,
            body = msg.body,
            modifier = Modifier.testTag("request_submit_error"),
        )
    }
}

@Composable
private fun BudgetField(isEmpty: Boolean, field: @Composable () -> Unit) {
    Box(contentAlignment = Alignment.Center) {
        if (isEmpty) {
            Text(text = "0", style = MinyaTheme.typography.largeNumber, color = MinyaTheme.colors.ink2)
        }
        field()
    }
}

@Composable
private fun AttachmentListSection(
    attachments: List<DraftAttachment>,
    onRemove: (String) -> Unit,
    onRetry: (String) -> Unit,
) {
    val colors = MinyaTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8)) {
        attachments.forEach { att ->
            val bitmap = remember(att.localFilePath) {
                runCatching {
                    val opts = BitmapFactory.Options().apply { inSampleSize = 4 }
                    BitmapFactory.decodeFile(att.localFilePath, opts)?.asImageBitmap()
                }.getOrNull()
            }
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(MinyaRadii.control))
                    .background(colors.paper)
                    .padding(MinyaSpacing.s12)
                    .testTag("attachment_row_${att.localId}"),
                horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    modifier = Modifier
                        .size(52.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(colors.paperPress),
                    contentAlignment = Alignment.Center,
                ) {
                    if (bitmap != null) {
                        Image(
                            bitmap = bitmap,
                            contentDescription = stringResource(R.string.order_request_attached_photo_cd),
                            contentScale = ContentScale.Crop,
                            modifier = Modifier.fillMaxSize(),
                        )
                    } else {
                        Text(
                            text = stringResource(R.string.order_photo_fallback),
                            style = MinyaTheme.typography.secondary,
                            color = colors.ink2,
                        )
                    }
                }

                Column(
                    modifier = Modifier.weight(1f),
                    verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s4),
                ) {
                    val statusLabel = when (att.status) {
                        UploadStatus.PENDING -> stringResource(R.string.order_request_upload_pending)
                        UploadStatus.UPLOADING -> stringResource(
                            R.string.order_request_upload_progress,
                            (att.progress * 100).toInt(),
                        )
                        UploadStatus.UPLOADED -> stringResource(R.string.order_request_upload_done)
                        UploadStatus.FAILED -> stringResource(R.string.order_request_upload_failed)
                    }
                    Text(
                        text = statusLabel,
                        style = MinyaTheme.typography.secondaryTabular,
                        color = when (att.status) {
                            UploadStatus.FAILED -> colors.red
                            UploadStatus.UPLOADED -> colors.teal
                            else -> colors.ink
                        },
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    if (att.status == UploadStatus.UPLOADING) {
                        LinearProgressIndicator(
                            progress = { att.progress },
                            color = colors.teal,
                            trackColor = colors.paperPress,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                }

                if (att.status == UploadStatus.FAILED) {
                    TealSoftButton(
                        text = stringResource(R.string.order_request_retry_upload),
                        onClick = { onRetry(att.localId) },
                        modifier = Modifier.testTag("attachment_retry_${att.localId}"),
                    )
                }

                Box(
                    modifier = Modifier
                        .defaultMinSize(minWidth = MinyaSpacing.minTouchTarget, minHeight = MinyaSpacing.minTouchTarget)
                        .clip(RoundedCornerShape(12.dp))
                        .background(colors.paperPress)
                        .clickable(role = Role.Button) { onRemove(att.localId) }
                        .testTag("attachment_remove_${att.localId}"),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = stringResource(R.string.order_request_remove_upload),
                        style = MinyaTheme.typography.secondary,
                        color = colors.red,
                    )
                }
            }
        }
    }
}
