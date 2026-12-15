package com.minyadelivery.feature.order

import android.content.res.Resources
import com.minyadelivery.core.domain.ErrandKind
import com.minyadelivery.core.domain.MoneyFormatter
import com.minyadelivery.core.domain.OrderCategory
import com.minyadelivery.core.domain.OrderDraft
import com.minyadelivery.core.domain.Substitution

/** The words that frame a category's parts inside the request text. */
data class RequestLabels(
    /** "%1$s — %2$s": item, quantity. */
    val itemLine: String,
    val substitutionNearest: String,
    val substitutionCallFirst: String,
    /** "%1$s" is the vehicle. */
    val vehicleLine: String,
    val partInPhoto: String,
    /** "%1$s" is where the errand goes. */
    val errandLine: String,
    val errandKinds: Map<ErrandKind, String>,
) {
    companion object {
        fun from(res: Resources) = RequestLabels(
            itemLine = res.getString(R.string.order_req_item_line),
            substitutionNearest = res.getString(R.string.order_req_sub_nearest),
            substitutionCallFirst = res.getString(R.string.order_req_sub_call),
            vehicleLine = res.getString(R.string.order_req_vehicle_line),
            partInPhoto = res.getString(R.string.order_req_part_in_photo),
            errandLine = res.getString(R.string.order_req_errand_line),
            errandKinds = ErrandKind.entries.associateWith { res.getString(errandKindRes(it)) },
        )
    }
}

fun errandKindRes(kind: ErrandKind): Int = when (kind) {
    ErrandKind.PRINT -> R.string.order_errand_print
    ErrandKind.POST -> R.string.order_errand_post
    ErrandKind.SHIPPING -> R.string.order_errand_shipping
    ErrandKind.OTHER -> R.string.order_errand_other
}

/**
 * The one text the office and the courier read. The server keeps only the request text for now, so each category's
 * parts (grocery lines and what to do when something is missing, the vehicle, where the errand goes) are written into
 * it as plain lines. A food order's restaurant goes to the purchase place instead. Same draft, same text.
 */
fun composeRequestText(draft: OrderDraft, labels: RequestLabels?): String {
    val words = draft.requestText.trim()
    if (labels == null) return words
    val lines = when (draft.category) {
        OrderCategory.GROCERY -> {
            val items = draft.groceryItems.filter { it.name.isNotBlank() }.map { item ->
                val qty = item.quantity.trim()
                if (qty.isEmpty()) item.name.trim() else labels.itemLine.format(item.name.trim(), qty)
            }
            val rule = if (draft.substitution == Substitution.CALL_FIRST) labels.substitutionCallFirst else labels.substitutionNearest
            items + listOfNotNull(words.takeIf { it.isNotEmpty() }) + rule
        }
        OrderCategory.PARTS -> listOfNotNull(
            draft.vehicle.trim().takeIf { it.isNotEmpty() }?.let { labels.vehicleLine.format(it) },
            words.takeIf { it.isNotEmpty() } ?: labels.partInPhoto.takeIf { draft.attachments.isNotEmpty() },
        )
        OrderCategory.PAPERS -> listOfNotNull(
            draft.errandKind?.let { labels.errandKinds[it] }?.let { labels.errandLine.format(it) },
            words.takeIf { it.isNotEmpty() },
        )
        OrderCategory.FOOD, null -> listOf(words)
    }
    return lines.joinToString("\n").take(MoneyFormatter.MAX_REQUEST_TEXT_LENGTH)
}
