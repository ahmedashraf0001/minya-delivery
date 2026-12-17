package com.minyadelivery.feature.order

import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import com.minyadelivery.core.designsystem.components.SecondaryButton
import com.minyadelivery.core.domain.ApiError
import kotlinx.coroutines.launch
import android.content.Intent
import android.graphics.BitmapFactory
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import com.minyadelivery.core.domain.PhotoSource
import android.net.Uri
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.minyadelivery.core.designsystem.components.MinyaTopBar
import com.minyadelivery.core.designsystem.components.TextLinkButton
import com.minyadelivery.core.designsystem.components.riseIn
import com.minyadelivery.core.designsystem.theme.MinyaMotion
import com.minyadelivery.core.designsystem.theme.MinyaRadii
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.designsystem.theme.ThemeChoice

/**
 * The account screen: who is signed in, the theme, help, and signing out. Deleting the account comes with its server
 * endpoint (phase 2), so it is not shown yet.
 */
@Composable
fun AccountScreen(
    phone: String,
    theme: ThemeChoice,
    onThemeChange: (ThemeChoice) -> Unit,
    supportPhone: String?,
    signingOut: Boolean,
    onAddresses: () -> Unit,
    onSignOut: () -> Unit,
    modifier: Modifier = Modifier,
    /** Deletes the account on the server; null hides the item. On success the app signs out. */
    onDeleteAccount: (suspend () -> Result<Unit>)? = null,
    /** The profile photo couriers see; null keeps the plain person and no photo controls. */
    photo: ProfilePhotoUiState? = null,
    onPickPhoto: (Uri) -> Unit = {},
    onRemovePhoto: () -> Unit = {},
) {
    val colors = MinyaTheme.colors
    val context = LocalContext.current
    var askDelete by remember { mutableStateOf(false) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) onPickPhoto(uri)
    }
    val pick = { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }
    Column(modifier.fillMaxSize().background(colors.bg).testTag("account_root")) {
        MinyaTopBar(
            title = stringResource(R.string.account_title),
            onBack = null,
        )
        Column(
            Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = MinyaSpacing.screenMargin)
                .navigationBarsPadding(),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s16),
        ) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .riseIn(0)
                    .clip(RoundedCornerShape(MinyaRadii.card))
                    .background(colors.paper)
                    .padding(MinyaSpacing.s16),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
            ) {
                ProfileFace(
                    photo = photo,
                    onClick = if (photo != null && !photo.busy) pick else null,
                )
                Column(Modifier.weight(1f)) {
                    Text(stringResource(R.string.account_signed_in_as), style = MinyaTheme.typography.secondary, color = colors.ink2)
                    Text("\u2066$phone\u2069", style = MinyaTheme.typography.titleButton, color = colors.ink)
                }
            }

            if (photo != null) {
                PhotoControls(photo, onPick = pick, onRemove = onRemovePhoto, modifier = Modifier.riseIn(1))
            }

            Group(Modifier.riseIn(1)) {
                Item(stringResource(R.string.account_addresses), onAddresses, "account_addresses")
                if (!supportPhone.isNullOrBlank()) {
                    Divider()
                    Item(stringResource(R.string.account_help), {
                        val digits = supportPhone.filter(Char::isDigit)
                        runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://wa.me/$digits"))) }
                    }, "account_help")
                }
            }

            Column(Modifier.riseIn(2), verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8)) {
                Text(stringResource(R.string.account_theme), style = MinyaTheme.typography.body, color = colors.ink)
                ThemePicker(theme, onThemeChange)
            }

            Group(Modifier.riseIn(3)) {
                Item(
                    stringResource(if (signingOut) R.string.order_home_signing_out else R.string.order_home_sign_out),
                    { if (!signingOut) onSignOut() },
                    "sign_out_button",
                    arrow = false,
                )
            }

            if (onDeleteAccount != null) {
                Spacer(Modifier.height(MinyaSpacing.s32))
                TextLinkButton(
                    stringResource(R.string.account_delete),
                    { askDelete = true },
                    Modifier.fillMaxWidth().testTag("account_delete"),
                    destructive = true,
                )
                Spacer(Modifier.height(MinyaSpacing.s16))
            }
        }
    }
    if (askDelete && onDeleteAccount != null) {
        DeleteSheet(onDelete = onDeleteAccount, onDone = { askDelete = false; onSignOut() }, onDismiss = { askDelete = false })
    }
}

/** The customer's face in a circle: their photo, or a plain person on yellow. A tap picks a new one. */
@Composable
private fun ProfileFace(photo: ProfilePhotoUiState?, onClick: (() -> Unit)?) {
    val colors = MinyaTheme.colors
    val image = remember(photo?.image) {
        photo?.image?.let { runCatching { BitmapFactory.decodeByteArray(it, 0, it.size)?.asImageBitmap() }.getOrNull() }
    }
    val changeLabel = stringResource(R.string.account_photo_change)
    Box(
        Modifier
            .size(64.dp)
            .clip(CircleShape)
            .background(colors.yellow)
            .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClickLabel = changeLabel, onClick = onClick) else Modifier)
            .testTag("account_photo"),
        contentAlignment = Alignment.Center,
    ) {
        if (image != null) {
            Image(image, contentDescription = stringResource(R.string.account_photo_cd), contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        } else {
            // A plain person: head and shoulders.
            val ink = colors.onYellow
            Canvas(Modifier.size(32.dp)) {
                val w = size.width
                drawCircle(ink, radius = w * 0.2f, center = Offset(w / 2, w * 0.3f))
                drawRoundRect(ink, topLeft = Offset(w * 0.18f, w * 0.58f), size = Size(w * 0.64f, w * 0.38f), cornerRadius = CornerRadius(w * 0.3f))
            }
        }
        if (photo?.busy == true) {
            Box(Modifier.fillMaxSize().background(colors.scrim), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(Modifier.size(24.dp), color = colors.onPrimary, strokeWidth = 2.dp)
            }
        }
    }
}

/** Who sees the photo, and the two things to do with it. */
@Composable
private fun PhotoControls(photo: ProfilePhotoUiState, onPick: () -> Unit, onRemove: () -> Unit, modifier: Modifier = Modifier) {
    val colors = MinyaTheme.colors
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8)) {
        if (photo.source != PhotoSource.NONE) {
            Text(
                stringResource(if (photo.source == PhotoSource.UPLOADED) R.string.account_photo_uploaded else R.string.account_photo_google),
                style = MinyaTheme.typography.secondary,
                color = colors.ink2,
            )
        }
        photo.problem?.let { problem ->
            Text(
                stringResource(
                    when (problem) {
                        PhotoProblem.BAD_PICTURE -> R.string.account_photo_bad
                        PhotoProblem.OFFLINE -> R.string.account_photo_offline
                        PhotoProblem.FAILED -> R.string.account_photo_failed
                    },
                ),
                style = MinyaTheme.typography.secondary,
                color = colors.red,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("account_photo_problem"),
            )
        }
        Group {
            Item(
                stringResource(if (photo.source == PhotoSource.UPLOADED) R.string.account_photo_change else R.string.account_photo_add),
                { if (!photo.busy && !photo.loading) onPick() },
                "account_photo_pick",
            )
            if (photo.source != PhotoSource.NONE) {
                Divider()
                Item(stringResource(R.string.account_photo_remove), { if (!photo.busy) onRemove() }, "account_photo_remove", red = true)
            }
        }
    }
}

@Composable
private fun Group(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Column(
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(MinyaRadii.card))
            .background(MinyaTheme.colors.surface),
    ) { content() }
}

@Composable
private fun Divider() = HorizontalDivider(color = MinyaTheme.colors.divider)

@Composable
private fun Item(text: String, onClick: () -> Unit, tag: String, red: Boolean = false, arrow: Boolean = !red) {
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = MinyaSpacing.s16)
            .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text,
            style = MinyaTheme.typography.body,
            color = if (red) MinyaTheme.colors.red else MinyaTheme.colors.ink,
            modifier = Modifier.weight(1f),
        )
        if (arrow) ChevronEnd(MinyaTheme.colors.ink2)
    }
}

/** Three segments; the chosen one slides to teal. The change applies at once. */
@Composable
private fun ThemePicker(theme: ThemeChoice, onChange: (ThemeChoice) -> Unit) {
    val colors = MinyaTheme.colors
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(MinyaRadii.control))
            .background(colors.paper)
            .padding(4.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        listOf(
            ThemeChoice.SYSTEM to R.string.account_theme_system,
            ThemeChoice.LIGHT to R.string.account_theme_light,
            ThemeChoice.DARK to R.string.account_theme_dark,
        ).forEach { (choice, label) ->
            val on = choice == theme
            val bg by animateColorAsState(if (on) colors.teal else colors.paper, tween(MinyaMotion.durationLargeMs), label = "seg")
            val fg by animateColorAsState(if (on) colors.onTeal else colors.ink, tween(MinyaMotion.durationLargeMs), label = "seg_text")
            Box(
                Modifier
                    .weight(1f)
                    .heightIn(min = 48.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(bg)
                    .clickable(role = Role.RadioButton) { onChange(choice) }
                    .semantics { selected = on }
                    .testTag("theme_${choice.name.lowercase()}"),
                contentAlignment = Alignment.Center,
            ) {
                Text(stringResource(label), style = MinyaTheme.typography.secondary, color = fg)
            }
        }
    }
}

/** The last question before deleting: what goes, that it cannot be undone, and the two answers. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DeleteSheet(onDelete: suspend () -> Result<Unit>, onDone: () -> Unit, onDismiss: () -> Unit) {
    val colors = MinyaTheme.colors
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<Int?>(null) }
    ModalBottomSheet(onDismissRequest = { if (!busy) onDismiss() }, containerColor = colors.surface, scrimColor = colors.scrim) {
        Column(
            Modifier.fillMaxWidth().padding(horizontal = MinyaSpacing.screenMargin).padding(bottom = MinyaSpacing.s24).testTag("account_delete_sheet"),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
        ) {
            Text(stringResource(R.string.account_delete_title), style = MinyaTheme.typography.screenQuestion, color = colors.ink, modifier = Modifier.riseIn(0))
            Text(stringResource(R.string.account_delete_body), style = MinyaTheme.typography.body, color = colors.ink2, modifier = Modifier.riseIn(1))
            Text(stringResource(R.string.account_delete_warning), style = MinyaTheme.typography.body, color = colors.ink, modifier = Modifier.riseIn(1))
            error?.let { Text(stringResource(it), style = MinyaTheme.typography.secondary, color = colors.red) }
            SecondaryButton(
                text = stringResource(R.string.account_delete_confirm),
                onClick = {
                    if (busy) return@SecondaryButton
                    busy = true
                    error = null
                    scope.launch {
                        val result = onDelete()
                        busy = false
                        result.fold(
                            onSuccess = { onDone() },
                            onFailure = { err ->
                                error = if ((err as? ApiError.GuardFailed)?.reason?.contains("order_open") == true) {
                                    R.string.account_delete_order_open
                                } else {
                                    R.string.account_delete_failed
                                }
                            },
                        )
                    }
                },
                enabled = !busy,
                destructive = true,
                modifier = Modifier.fillMaxWidth().riseIn(2).testTag("account_delete_confirm"),
            )
            SecondaryButton(
                text = stringResource(R.string.account_delete_back),
                onClick = onDismiss,
                enabled = !busy,
                modifier = Modifier.fillMaxWidth().riseIn(2),
            )
        }
    }
}

