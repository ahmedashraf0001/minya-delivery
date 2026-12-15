package com.minyadelivery.feature.order

import com.minyadelivery.core.designsystem.theme.OnYellow
import com.minyadelivery.core.media.PhotoProcessor
import android.graphics.BitmapFactory
import android.net.Uri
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
import com.minyadelivery.core.designsystem.components.GroceryIllustration
import com.minyadelivery.core.designsystem.components.MinyaTopBar
import com.minyadelivery.core.designsystem.components.SceneRider
import com.minyadelivery.core.designsystem.components.SceneRoad
import com.minyadelivery.core.designsystem.components.SceneShop
import com.minyadelivery.core.designsystem.components.SceneTick
import com.minyadelivery.core.designsystem.components.SceneWritingNote
import com.minyadelivery.core.designsystem.components.SetupField
import com.minyadelivery.core.designsystem.components.SetupProgress
import com.minyadelivery.core.designsystem.components.SetupSkip
import com.minyadelivery.core.designsystem.components.Spot
import com.minyadelivery.core.designsystem.components.SpotIllustration
import com.minyadelivery.core.designsystem.components.TextLinkButton
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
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
    val still = MinyaTheme.reducedMotion
    // The rider sets off along the road while the tick draws itself; the whole moment stays under 900 ms.
    val ride = remember { Animatable(0f) }
    LaunchedEffect(Unit) {
        if (still) {
            delay(180L)
        } else {
            ride.animateTo(1f, tween(durationMillis = 850, easing = MinyaMotion.emphasizedEasing))
        }
        onContinue()
    }

    Box(
        modifier = modifier
            .fillMaxSize()
            .background(MinyaTheme.colors.yellow)
            .clickable(role = Role.Button, onClick = onContinue)
            .testTag("request_sent_moment"),
    ) {
        OnYellow {
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s16),
                modifier = Modifier.align(Alignment.Center).padding(MinyaSpacing.s24).padding(bottom = 120.dp),
            ) {
                SceneTick()
                Text(
                    text = stringResource(R.string.order_request_sent_title),
                    style = MinyaTheme.typography.homeQuestion,
                    color = MinyaTheme.colors.ink,
                    textAlign = TextAlign.Center,
                )
                Text(
                    text = stringResource(R.string.order_request_sent_body),
                    style = MinyaTheme.typography.body,
                    color = MinyaTheme.colors.ink2,
                    textAlign = TextAlign.Center,
                )
            }
            Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(160.dp).navigationBarsPadding()) {
                SceneRoad()
                SceneRider(0.62f, Modifier.graphicsLayer { translationX = -ride.value * size.width * 2.4f })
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

    // The shop on step 2 is picked on a map that fills the screen, not inside the scroll.
    if (step == 2 && state.showMapPickerInStep2) {
        ShopMapPicker(
            point = state.draft.purchasePoint,
            onPicked = onPurchasePointPicked,
            onDone = { onToggleMapPicker(false) },
            onClear = {
                onClearPurchasePoint()
                onToggleMapPicker(false)
            },
            modifier = modifier,
        )
        return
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
        Column(
            modifier = Modifier
                .weight(1f)
                .verticalScroll(scroll),
        ) {
        // The rider rides one stop further per step: the note, the shop, the receipt (design/v6 req-1..3).
        SetupField(
            leading = {
                SetupSkip(
                    text = "→ " + stringResource(R.string.order_request_back),
                    onClick = onBack,
                    modifier = Modifier.testTag("request_back_button"),
                )
            },
            trailing = {
                Text(
                    stringResource(R.string.order_request_step_of, step, 3),
                    style = MinyaTheme.typography.secondaryTabular,
                    color = MinyaTheme.colors.ink2,
                )
            },
            sceneHeight = 150.dp,
        ) {
            when (step) {
                1 -> SceneWritingNote(Modifier.align(AbsoluteAlignment.BottomRight).padding(end = 40.dp, bottom = 36.dp))
                2 -> SceneShop(open = true, modifier = Modifier.align(AbsoluteAlignment.BottomRight).padding(end = 44.dp, bottom = 26.dp))
                else -> SpotIllustration(Spot.RECEIPT, Modifier.align(AbsoluteAlignment.BottomRight).padding(end = 44.dp, bottom = 26.dp), size = 104.dp)
            }
            SceneRoad()
            SceneRider(
                when (step) {
                    1 -> 0.08f
                    2 -> 0.4f
                    else -> 0.5f
                },
            )
        }
        Column(
            modifier = Modifier
                .padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s20),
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
        }

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s12),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
        ) {
            // The fee and the total once, above the send button (only the number lives in the budget card).
            val fee = state.selectedAddress?.deliveryFeePiastres
            val budget = state.draft.budgetPiastres
            if (step == 3 && fee != null && budget > 0L) {
                Text(
                    stringResource(R.string.order_request_totals, MoneyFormatter.formatEgp(fee), MoneyFormatter.formatEgp(budget + fee)),
                    style = MinyaTheme.typography.secondaryTabular,
                    color = colors.ink2,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth().testTag("request_delivery_fee_text"),
                )
            }
            SetupProgress(position = (step - 1).toFloat(), count = 3)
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

    // One photo tile with a camera picture (NO voice button!); the count shows only after the first photo.
    val count = state.draft.attachments.size
    RowLink(
        text = stringResource(R.string.order_request_photo_tile),
        end = if (count == 0) {
            stringResource(R.string.order_request_photo_optional)
        } else {
            stringResource(R.string.order_request_photo_count, count, MoneyFormatter.MAX_ATTACHMENTS)
        },
        onClick = onTakeCameraPhoto,
        enabled = canAddMore,
        modifier = Modifier.testTag("request_camera_button"),
    ) { CameraMark() }
    if (canAddMore) {
        TextLinkButton(
            stringResource(R.string.order_request_photo_gallery),
            onPickGalleryPhoto,
            Modifier.fillMaxWidth().testTag("request_pick_photo_button"),
        )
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

    // Two choices, one picture and one word each; the second opens the name and the map.
    val nearby = state.draft.anyNearbyPlace
    ChoiceCard(
        title = stringResource(R.string.order_any_nearby_place),
        line = stringResource(R.string.order_request_any_nearby_sub),
        selected = nearby,
        onClick = { onSelectAnyNearby(true) },
        modifier = Modifier.testTag("request_any_nearby_option"),
    ) { GroceryIllustration(it) }
    ChoiceCard(
        title = stringResource(R.string.order_request_specific_shop),
        line = stringResource(R.string.order_request_specific_shop_sub),
        selected = !nearby,
        onClick = { onSelectAnyNearby(false) },
        modifier = Modifier.testTag("request_specific_shop_option"),
    ) { SceneShop(open = true, modifier = it) }

    if (!nearby) {
        MinyaTextField(
            value = state.draft.purchasePlaceText,
            onValueChange = onPurchasePlaceTextChanged,
            label = stringResource(R.string.order_request_place_label),
            placeholder = stringResource(R.string.order_request_place_placeholder),
            inputModifier = Modifier.testTag("request_place_input"),
        )
        RowLink(
            text = stringResource(if (state.draft.purchasePoint != null) R.string.order_request_map_set else R.string.order_request_open_map),
            end = if (state.draft.purchasePoint != null) stringResource(R.string.order_request_change) else null,
            onClick = { onToggleMapPicker(true) },
            modifier = Modifier.testTag("request_open_map_button"),
        ) { SpotIllustration(Spot.PIN, size = 36.dp) }
    }
}

/** The shop on the town map, full screen: move the map under the pin, then confirm. */
@Composable
private fun ShopMapPicker(
    point: GeoPoint?,
    onPicked: (GeoPoint) -> Unit,
    onDone: () -> Unit,
    onClear: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = MinyaTheme.colors
    BackHandler(onBack = onDone)
    Column(modifier.fillMaxSize().background(colors.bg).navigationBarsPadding().testTag("request_map_picker")) {
        MinyaTopBar(title = stringResource(R.string.order_request_map_hint), onBack = onDone)
        MinyaPointPickerMap(
            initialPoint = point ?: BundledMapStyle.MINYA_CENTER,
            pinKind = MapPinKind.SHOP,
            onCenterChanged = onPicked,
            modifier = Modifier.weight(1f).fillMaxWidth(),
        )
        Column(
            Modifier.fillMaxWidth().padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s12),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s4),
        ) {
            PrimaryButton(stringResource(R.string.order_request_map_done), onDone, Modifier.fillMaxWidth().testTag("request_map_done"))
            TextLinkButton(stringResource(R.string.order_request_clear_point), onClear, Modifier.fillMaxWidth().testTag("request_clear_map_point"))
        }
    }
}

/** A big choice: a picture, a word and a line; chosen is teal with a tick (the tick says it, not only the colour). */
@Composable
private fun ChoiceCard(
    title: String,
    line: String,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    picture: @Composable (Modifier) -> Unit,
) {
    val colors = MinyaTheme.colors
    val ink = if (selected) colors.onTeal else colors.ink
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = 84.dp)
            .clip(RoundedCornerShape(MinyaRadii.card))
            .background(if (selected) colors.teal else colors.paper)
            .selectable(selected = selected, role = Role.RadioButton, onClick = onClick)
            .padding(14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        picture(Modifier.size(56.dp))
        Column(Modifier.weight(1f)) {
            Text(title, style = MinyaTheme.typography.titleButton, color = ink)
            Text(line, style = MinyaTheme.typography.secondary, color = ink.copy(alpha = 0.8f))
        }
        if (selected) Text("✓", style = MinyaTheme.typography.titleButton, color = ink)
    }
}

/** A short tappable row on the surface: a small picture, the words, and a teal word at the end. */
@Composable
private fun RowLink(
    text: String,
    end: String?,
    /** Null: a plain fact, not a button. */
    onClick: (() -> Unit)?,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    icon: @Composable () -> Unit,
) {
    val colors = MinyaTheme.colors
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .clip(RoundedCornerShape(MinyaRadii.control))
            .background(colors.surface)
            .then(if (onClick != null) Modifier.clickable(enabled = enabled, role = Role.Button, onClick = onClick) else Modifier)
            .padding(horizontal = 14.dp, vertical = MinyaSpacing.s8)
            .alpha(if (enabled) 1f else 0.5f),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
    ) {
        icon()
        Text(text, style = MinyaTheme.typography.body, color = colors.ink, modifier = Modifier.weight(1f))
        if (end != null) Text(end, style = MinyaTheme.typography.secondary.copy(fontWeight = FontWeight.SemiBold), color = colors.teal)
    }
}

/** A camera on a paper tile, for the photo row. */
@Composable
private fun CameraMark() {
    val colors = MinyaTheme.colors
    val ill = MinyaTheme.illustrationColors
    Box(Modifier.size(36.dp).clip(RoundedCornerShape(10.dp)).background(colors.paper), contentAlignment = Alignment.Center) {
        Canvas(Modifier.size(22.dp)) {
            val w = size.width
            drawRoundRect(ill.case, Offset(w * 0.32f, w * 0.14f), Size(w * 0.36f, w * 0.2f), CornerRadius(w * 0.06f))
            drawRoundRect(ill.case, Offset(0f, w * 0.26f), Size(w, w * 0.62f), CornerRadius(w * 0.14f))
            drawCircle(ill.paper, w * 0.2f, Offset(w / 2, w * 0.57f))
            drawCircle(ill.body, w * 0.12f, Offset(w / 2, w * 0.57f))
        }
    }
}

/** A pin on a paper tile, for the address row. */
@Composable
private fun PinMark() {
    Box(
        Modifier.size(36.dp).clip(RoundedCornerShape(10.dp)).background(MinyaTheme.colors.paper),
        contentAlignment = Alignment.Center,
    ) { SpotIllustration(Spot.PIN, size = 28.dp) }
}

/** Cash: a teal note with a yellow coin on a paper tile, for the payment row. */
@Composable
private fun CashMark() {
    val ill = MinyaTheme.illustrationColors
    Box(
        Modifier.size(36.dp).clip(RoundedCornerShape(10.dp)).background(MinyaTheme.colors.paper),
        contentAlignment = Alignment.Center,
    ) {
        Canvas(Modifier.size(24.dp)) {
            val w = size.width / 24f
            drawRoundRect(ill.body, Offset(2f * w, 6f * w), Size(20f * w, 12f * w), CornerRadius(3f * w))
            drawCircle(ill.accent, 3f * w, Offset(12f * w, 12f * w))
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

    // The card holds only the number and its − and + (design/v6 req-3). Fee and total sit above the send button.
    val isLargeFont = LocalDensity.current.fontScale > 1.35f
    val numberStyle = if (isLargeFont) MinyaTheme.typography.screenQuestion.copy(fontFeatureSettings = "tnum") else MinyaTheme.typography.largeNumber
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(MinyaRadii.card))
            .background(colors.paper)
            .padding(MinyaSpacing.s16),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        BudgetStepButton("−", { onBudgetStep(-1) }, Modifier.testTag("budget_minus_button"))
        Row(
            verticalAlignment = Alignment.Bottom,
            horizontalArrangement = Arrangement.Center,
            modifier = Modifier.weight(1f).padding(horizontal = MinyaSpacing.s8),
        ) {
            BasicTextField(
                value = state.budgetText,
                onValueChange = onBudgetTextChanged,
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                textStyle = numberStyle.copy(
                    color = if (state.isBudgetAboveLimit) colors.red else colors.ink,
                    textAlign = TextAlign.Center,
                ),
                cursorBrush = SolidColor(colors.teal),
                decorationBox = { field -> BudgetField(isEmpty = state.budgetText.isEmpty(), style = numberStyle, field = field) },
                modifier = Modifier
                    .widthIn(min = 56.dp, max = 124.dp)
                    .testTag("budget_input"),
            )
            Text(
                text = stringResource(R.string.order_currency_egp),
                style = MinyaTheme.typography.titleButton,
                color = colors.ink,
                modifier = Modifier.padding(bottom = 6.dp),
            )
        }
        BudgetStepButton("+", { onBudgetStep(+1) }, Modifier.testTag("budget_plus_button"))
    }

    // The ceiling only when it is passed.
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

    // Address and payment: two short rows, each with a picture.
    RowLink(
        text = addr?.let { "${it.street}${it.landmark?.let { l -> "، $l" }.orEmpty()}" }
            ?: stringResource(R.string.order_request_select_address_prompt),
        end = stringResource(if (addr == null) R.string.order_request_choose else R.string.order_request_change),
        onClick = onOpenAddressPicker,
        modifier = Modifier.testTag("request_address_row"),
    ) { PinMark() }

    // Payment methods strictly from server: one is a plain row, more are choices.
    val methods = svc?.paymentMethods.orEmpty()
    if (methods.size == 1) {
        RowLink(
            text = OrderCopy.paymentMethodLabel(resources, methods.first()),
            end = null,
            onClick = null,
            modifier = Modifier.testTag("payment_method_${methods.first().wireValue}"),
        ) { CashMark() }
    } else if (methods.size > 1) {
        Column(verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8)) {
            methods.forEach { method ->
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
private fun BudgetField(isEmpty: Boolean, style: TextStyle, field: @Composable () -> Unit) {
    Box(contentAlignment = Alignment.Center) {
        if (isEmpty) {
            Text(text = "0", style = style, color = MinyaTheme.colors.ink2)
        }
        field()
    }
}

@Composable
private fun BudgetStepButton(sign: String, onClick: () -> Unit, modifier: Modifier = Modifier) {
    Box(
        modifier = modifier
            .size(56.dp)
            .clip(RoundedCornerShape(MinyaRadii.control))
            .background(MinyaTheme.colors.surface)
            .clickable(role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Text(text = sign, style = MinyaTheme.typography.screenQuestion, color = MinyaTheme.colors.ink)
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
