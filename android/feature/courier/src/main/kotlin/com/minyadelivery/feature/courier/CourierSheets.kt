package com.minyadelivery.feature.courier

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import com.minyadelivery.core.designsystem.components.MinyaTextField
import com.minyadelivery.core.designsystem.components.PrimaryButton
import com.minyadelivery.core.designsystem.components.SecondaryButton
import com.minyadelivery.core.designsystem.components.TextLinkButton
import com.minyadelivery.core.designsystem.theme.MinyaRadii
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.ShopCategory
import com.minyadelivery.core.domain.ShopPlace
import androidx.compose.foundation.text.KeyboardOptions

/** What the courier can report from the «فيه مشكلة؟» sheet. Every one sends a report; none blocks the courier. */
internal enum class Problem(val title: Int) {
    SHOP_CLOSED(R.string.courier_problem_shop_closed),
    ITEM_MISSING(R.string.courier_problem_item_missing),
    BOUGHT_ELSEWHERE(R.string.courier_problem_elsewhere),
    NO_ANSWER(R.string.courier_problem_no_answer),
    NO_RECEIPT(R.string.courier_problem_no_receipt),
    CUSTOMER_ABSENT(R.string.courier_problem_absent),
    ADDRESS_CHANGED(R.string.courier_problem_address),
    CUSTOMER_REFUSED(R.string.courier_problem_refused),
    OTHER(R.string.courier_problem_other),
    ;

    /** These two end the order, so they are asked about first. */
    val closesOrder: Boolean get() = this == SHOP_CLOSED || this == ITEM_MISSING
}

/** The rows for the step the courier is at. «حاجة تانية» is always last. */
internal fun problemsFor(stop: TrackerStop, waitingForPrice: Boolean): List<Problem> = when (stop) {
    TrackerStop.SHOP -> listOf(Problem.SHOP_CLOSED, Problem.ITEM_MISSING, Problem.BOUGHT_ELSEWHERE)
    TrackerStop.PRICE -> listOfNotNull(
        Problem.NO_ANSWER.takeIf { waitingForPrice },
        Problem.SHOP_CLOSED, Problem.ITEM_MISSING, Problem.BOUGHT_ELSEWHERE,
    )
    TrackerStop.PURCHASE -> listOf(Problem.NO_RECEIPT, Problem.BOUGHT_ELSEWHERE)
    TrackerStop.CUSTOMER, TrackerStop.COLLECT ->
        listOf(Problem.CUSTOMER_ABSENT, Problem.ADDRESS_CHANGED, Problem.CUSTOMER_REFUSED)
} + Problem.OTHER

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ProblemSheet(rows: List<Problem>, officePhone: String?, onPick: (Problem, String?) -> Unit, onClose: () -> Unit) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val colors = MinyaTheme.colors
    var closing by rememberSaveable { mutableStateOf<Problem?>(null) }
    var writing by rememberSaveable { mutableStateOf(false) }
    var note by rememberSaveable { mutableStateOf("") }
    ModalBottomSheet(onDismissRequest = onClose, containerColor = colors.surface, scrimColor = colors.scrim) {
        Column(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = MinyaSpacing.screenMargin)
                .padding(bottom = MinyaSpacing.betweenGroups)
                .imePadding()
                .verticalScroll(rememberScrollState())
                .testTag("courier_problem_sheet"),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.inGroup),
        ) {
            val asking = closing
            when {
                asking != null -> {
                    Text(stringResource(R.string.courier_problem_close_title), style = MinyaTheme.typography.cardHeadline, color = colors.ink)
                    Text(stringResource(R.string.courier_problem_close_body, stringResource(asking.title)), style = MinyaTheme.typography.cardBody, color = colors.ink2)
                    PrimaryButton(
                        stringResource(R.string.courier_problem_close_yes),
                        { onPick(asking, null) },
                        Modifier.fillMaxWidth().testTag("courier_problem_close_yes"),
                    )
                    SecondaryButton(stringResource(R.string.courier_back), { closing = null }, Modifier.fillMaxWidth())
                }
                writing -> {
                    Text(stringResource(R.string.courier_problem_other), style = MinyaTheme.typography.cardHeadline, color = colors.ink)
                    MinyaTextField(
                        value = note,
                        onValueChange = { note = it.take(200) },
                        label = stringResource(R.string.courier_problem_note),
                        placeholder = stringResource(R.string.courier_problem_note_hint),
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                        modifier = Modifier.fillMaxWidth(),
                        inputModifier = Modifier.testTag("courier_problem_note"),
                    )
                    PrimaryButton(
                        stringResource(R.string.courier_problem_send),
                        { onPick(Problem.OTHER, note) },
                        Modifier.fillMaxWidth().testTag("courier_problem_send"),
                        enabled = note.isNotBlank(),
                    )
                }
                else -> {
                    Text(stringResource(R.string.courier_problem), style = MinyaTheme.typography.cardHeadline, color = colors.ink)
                    for (row in rows) {
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .heightIn(min = MinyaSpacing.minTouchTarget)
                                .clip(RoundedCornerShape(MinyaRadii.control))
                                .clickable {
                                    when {
                                        row.closesOrder -> closing = row
                                        row == Problem.OTHER -> writing = true
                                        else -> onPick(row, null)
                                    }
                                }
                                .padding(vertical = MinyaSpacing.s8)
                                .testTag("courier_problem_${row.name.lowercase()}"),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(stringResource(row.title), style = MinyaTheme.typography.cardBody, color = colors.ink, modifier = Modifier.weight(1f))
                            Text("‹", style = MinyaTheme.typography.cardHeadline, color = colors.ink2)
                        }
                    }
                    if (officePhone != null) {
                        PrimaryButton(
                            stringResource(R.string.courier_call_office),
                            {
                                onClose()
                                try {
                                    context.startActivity(android.content.Intent(android.content.Intent.ACTION_DIAL, android.net.Uri.fromParts("tel", officePhone, null)))
                                } catch (_: android.content.ActivityNotFoundException) {
                                    // No dialer on this device.
                                }
                            },
                            Modifier.fillMaxWidth().testTag("courier_problem_call"),
                        )
                    }
                }
            }
        }
    }
}

/** Why the courier cannot get to the shop: the office hears it with the position. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun FarReasonSheet(onSend: (String) -> Unit, onClose: () -> Unit) {
    val colors = MinyaTheme.colors
    val wrong = stringResource(R.string.courier_far_wrong_place)
    val moved = stringResource(R.string.courier_far_moved)
    val other = stringResource(R.string.courier_far_other)
    val options = listOf(FAR_WRONG to wrong, FAR_MOVED to moved, FAR_OTHER to other)
    var chosen by rememberSaveable { mutableStateOf<String?>(null) }
    var note by rememberSaveable { mutableStateOf("") }
    ModalBottomSheet(onDismissRequest = onClose, containerColor = colors.surface, scrimColor = colors.scrim) {
        Column(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = MinyaSpacing.screenMargin)
                .padding(bottom = MinyaSpacing.betweenGroups)
                .imePadding()
                .verticalScroll(rememberScrollState())
                .testTag("courier_far_sheet"),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.inGroup),
        ) {
            Text(stringResource(R.string.courier_far_title), style = MinyaTheme.typography.cardHeadline, color = colors.ink)
            for ((key, label) in options) {
                val on = key == chosen
                Row(
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = MinyaSpacing.minTouchTarget)
                        .clickable { chosen = key }
                        .padding(vertical = MinyaSpacing.s8)
                        .testTag("courier_far_$key"),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(label, style = MinyaTheme.typography.cardBody, color = colors.ink, modifier = Modifier.weight(1f))
                    Box(
                        Modifier
                            .size(22.dp)
                            .clip(CircleShape)
                            .background(if (on) colors.teal else colors.paperPress)
                            .semantics { if (on) contentDescription = "✓" },
                    )
                }
            }
            if (chosen == FAR_OTHER) {
                MinyaTextField(
                    value = note,
                    onValueChange = { note = it.take(200) },
                    label = stringResource(R.string.courier_problem_note),
                    placeholder = stringResource(R.string.courier_far_note_hint),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                    modifier = Modifier.fillMaxWidth(),
                    inputModifier = Modifier.testTag("courier_far_note"),
                )
            }
            PrimaryButton(
                stringResource(R.string.courier_far_send),
                { onSend(if (chosen == FAR_OTHER) "$FAR_OTHER: ${note.trim()}" else chosen.orEmpty()) },
                Modifier.fillMaxWidth().testTag("courier_far_send"),
                enabled = chosen != null && (chosen != FAR_OTHER || note.isNotBlank()),
            )
        }
    }
}

private const val FAR_WRONG = "map_wrong"
private const val FAR_MOVED = "shop_moved"
private const val FAR_OTHER = "other"

/** «وافق بالتليفون»: repeats the amount, then records how the customer said yes (or no). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PhoneAnswerSheet(
    customer: String,
    total: String,
    onApproved: (AnswerChannel) -> Unit,
    onRefused: () -> Unit,
    onClose: () -> Unit,
) {
    val colors = MinyaTheme.colors
    var refusing by rememberSaveable { mutableStateOf(false) }
    ModalBottomSheet(onDismissRequest = onClose, containerColor = colors.surface, scrimColor = colors.scrim) {
        Column(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = MinyaSpacing.screenMargin)
                .padding(bottom = MinyaSpacing.betweenGroups)
                .testTag("courier_phone_sheet"),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.inGroup),
        ) {
            if (!refusing) {
                Text(stringResource(R.string.courier_phone_confirm, customer, total), style = MinyaTheme.typography.cardHeadline, color = colors.ink)
                Text(stringResource(R.string.courier_price_approved_how), style = MinyaTheme.typography.cardBody, color = colors.ink2)
                PrimaryButton(stringResource(R.string.courier_price_by_phone), { onApproved(AnswerChannel.PHONE) }, Modifier.fillMaxWidth().testTag("courier_price_by_phone"))
                PrimaryButton(stringResource(R.string.courier_price_by_whatsapp), { onApproved(AnswerChannel.WHATSAPP) }, Modifier.fillMaxWidth().testTag("courier_price_by_whatsapp"))
                TextLinkButton(stringResource(R.string.courier_price_phone_no), { refusing = true }, Modifier.fillMaxWidth().testTag("courier_price_phone_no"), destructive = true)
            } else {
                Text(stringResource(R.string.courier_price_refuse_confirm), style = MinyaTheme.typography.cardHeadline, color = colors.ink, modifier = Modifier.testTag("courier_price_refuse_ask"))
                SecondaryButton(stringResource(R.string.courier_price_refuse_yes), onRefused, Modifier.fillMaxWidth().testTag("courier_price_refuse_yes"), destructive = true)
                SecondaryButton(stringResource(R.string.courier_back), { refusing = false }, Modifier.fillMaxWidth().testTag("courier_price_refuse_back"))
            }
        }
    }
}

/** «مبيردش»: the customer did not answer for five minutes; the courier gives the order up. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun NoAnswerSheet(onGiveUp: () -> Unit, onClose: () -> Unit) {
    val colors = MinyaTheme.colors
    ModalBottomSheet(onDismissRequest = onClose, containerColor = colors.surface, scrimColor = colors.scrim) {
        Column(
            Modifier.fillMaxWidth().padding(horizontal = MinyaSpacing.screenMargin).padding(bottom = MinyaSpacing.betweenGroups),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.inGroup),
        ) {
            Text(stringResource(R.string.courier_no_answer_title), style = MinyaTheme.typography.cardHeadline, color = colors.ink)
            Text(stringResource(R.string.courier_no_answer_body), style = MinyaTheme.typography.cardBody, color = colors.ink2)
            SecondaryButton(stringResource(R.string.courier_no_answer_yes), onGiveUp, Modifier.fillMaxWidth().testTag("courier_no_answer_yes"), destructive = true)
            SecondaryButton(stringResource(R.string.courier_back), onClose, Modifier.fillMaxWidth())
        }
    }
}

/**
 * Choosing the shop to buy from: a search box, the kinds as chips, the shops that match, and for the one picked a
 * card with «هشتري من هنا». The map behind shows the shops as labelled pins; a tap on a pin picks it too.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ShopPicker(
    shops: List<ShopPlace>,
    picked: ShopPlace?,
    onPick: (ShopPlace?) -> Unit,
    onBuyHere: (ShopPlace) -> Unit,
    onAddShop: () -> Unit,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = MinyaTheme.colors
    var query by rememberSaveable { mutableStateOf("") }
    var kind by rememberSaveable { mutableStateOf<ShopCategory?>(null) }
    val kindWords = ShopCategory.entries.associateWith { categoryLabel(it) }
    val found = remember(shops, query, kind, kindWords) { matchingShops(shops, query, kind, kindWords) }
    Column(modifier.testTag("courier_shop_picker"), verticalArrangement = Arrangement.spacedBy(MinyaSpacing.inGroup)) {
        if (picked != null) {
            Text(picked.name, style = MinyaTheme.typography.cardHeadline, color = colors.ink, modifier = Modifier.testTag("courier_shop_card_name"))
            Text(categoryLabel(picked.category), style = MinyaTheme.typography.cardBody, color = colors.ink2)
            PrimaryButton(stringResource(R.string.courier_buy_here), { onBuyHere(picked) }, Modifier.fillMaxWidth().testTag("courier_buy_here"))
            TextLinkButton(stringResource(R.string.courier_back), { onPick(null) }, Modifier.fillMaxWidth())
        } else {
            MinyaTextField(
                value = query,
                onValueChange = { query = it.take(40) },
                label = stringResource(R.string.courier_shop_search),
                placeholder = stringResource(R.string.courier_shop_search_hint),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                modifier = Modifier.fillMaxWidth(),
                inputModifier = Modifier.testTag("courier_shop_search"),
            )
            FlowRow(horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.inGroup), verticalArrangement = Arrangement.spacedBy(MinyaSpacing.inGroup)) {
                for ((option, word) in kindWords) {
                    val on = option == kind
                    Text(
                        word,
                        style = MinyaTheme.typography.cardBodyStrong,
                        color = colors.ink,
                        modifier = Modifier
                            .clip(RoundedCornerShape(18.dp))
                            .background(if (on) colors.yellow else colors.paper)
                            .clickable { kind = if (on) null else option }
                            .padding(horizontal = MinyaSpacing.s12, vertical = MinyaSpacing.s4)
                            .semantics { if (on) contentDescription = "✓" },
                    )
                }
            }
            Column(Modifier.heightIn(max = 220.dp).verticalScroll(rememberScrollState())) {
                for (shop in found) {
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .heightIn(min = MinyaSpacing.minTouchTarget)
                            .clickable { onPick(shop) }
                            .padding(vertical = MinyaSpacing.s4)
                            .testTag("courier_shop_result"),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(shop.name, style = MinyaTheme.typography.cardBody, color = colors.ink, modifier = Modifier.weight(1f), maxLines = 1)
                        Text(categoryLabel(shop.category), style = MinyaTheme.typography.cardBody, color = colors.ink2, maxLines = 1)
                    }
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12)) {
                TextLinkButton(stringResource(R.string.courier_add_shop), onAddShop, Modifier.weight(1f).testTag("courier_add_shop"))
                TextLinkButton(stringResource(R.string.courier_back), onClose, Modifier.weight(1f).testTag("courier_picker_close"))
            }
        }
    }
}

/** The shops whose name or kind has the words typed, at most [MAX_RESULTS]. */
internal fun matchingShops(
    shops: List<ShopPlace>,
    query: String,
    kind: ShopCategory?,
    kindWords: Map<ShopCategory, String>,
): List<ShopPlace> {
    val words = query.trim().split(' ').filter { it.isNotEmpty() }
    return shops
        .filter { kind == null || it.category == kind }
        .filter { shop -> words.all { w -> shop.name.contains(w, ignoreCase = true) || kindWords[shop.category]?.contains(w) == true } }
        .take(MAX_RESULTS)
}

internal const val MAX_RESULTS = 20
