package com.minyadelivery.core.data

import android.content.Context
import com.minyadelivery.core.domain.CreateOrderRequest
import com.minyadelivery.core.domain.DraftAttachment
import com.minyadelivery.core.domain.DraftPhotoFolders
import com.minyadelivery.core.domain.ErrandKind
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.GroceryItem
import com.minyadelivery.core.domain.OrderCategory
import com.minyadelivery.core.domain.Substitution
import com.minyadelivery.core.domain.OrderDraft
import com.minyadelivery.core.domain.OrderDraftStore
import com.minyadelivery.core.domain.PaymentMethod
import com.minyadelivery.core.domain.UploadStatus
import com.minyadelivery.core.domain.UserLocalData
import java.io.File
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@Serializable
private data class GeoPointRecord(
    val lat: Double,
    val lng: Double,
)

@Serializable
private data class DraftAttachmentRecord(
    val localId: String,
    val localFilePath: String,
    val sizeBytes: Long,
    val remotePath: String? = null,
    val status: String = UploadStatus.PENDING.name,
)

@Serializable
private data class SentRequestRecord(
    val cityId: String,
    val addressId: String,
    val requestText: String,
    val budgetPiastres: Long,
    val paymentMethod: String,
    val purchasePlaceText: String? = null,
    val purchasePoint: GeoPointRecord? = null,
    val attachmentPaths: List<String> = emptyList(),
)

@Serializable
private data class GroceryItemRecord(val name: String = "", val quantity: String = "")

@Serializable
private data class OrderDraftRecord(
    val idempotencyKey: String,
    val category: String? = null,
    val groceryItems: List<GroceryItemRecord> = emptyList(),
    val substitution: String? = null,
    val vehicle: String = "",
    val errandKind: String? = null,
    val step: Int = 1,
    val requestText: String = "",
    val anyNearbyPlace: Boolean = false,
    val purchasePlaceText: String = "",
    val purchasePoint: GeoPointRecord? = null,
    val budgetPiastres: Long = 0L,
    val paymentMethod: String = PaymentMethod.CASH.wireValue,
    val selectedAddressId: String? = null,
    val attachments: List<DraftAttachmentRecord> = emptyList(),
    val sentRequests: List<SentRequestRecord> = emptyList(),
)

/**
 * The active order draft and the last selected address, kept until sent or cleared.
 *
 * Memory is the truth while the app runs; [writer] brings the latest value to disk, so a slow disk never
 * holds up typing and an older value never overwrites a newer one.
 */
class FileOrderDraftStore(
    private val storageDir: File,
    private val photoDirs: List<File> = emptyList(),
    private val writer: Executor = Executor { it.run() },
) : OrderDraftStore, UserLocalData {

    constructor(context: Context) : this(
        storageDir = context.noBackupFilesDir,
        photoDirs = listOf(
            File(context.filesDir, DraftPhotoFolders.IN_FILES_DIR),
            File(context.cacheDir, DraftPhotoFolders.IN_CACHE_DIR),
        ),
        writer = Executors.newSingleThreadExecutor(),
    )

    // Order when both are needed: diskLock, then lock.
    private val diskLock = Any()
    private val lock = Any()
    private val draftFile = File(storageDir, DRAFT_FILE_NAME)
    private val addressFile = File(storageDir, SELECTED_ADDRESS_FILE_NAME)

    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    private var draft: OrderDraft? = readDraft()
    private var addressId: String? = readAddressId()
    private var dirty = false

    /** Raised by [clearAll]; a session's store works only in the epoch it was opened in. */
    private var epoch = 0

    override fun load(): OrderDraft? = synchronized(lock) { draft }

    override fun save(draft: OrderDraft) {
        change { this.draft = draft }
    }

    override fun replace(idempotencyKey: String, draft: OrderDraft?): Boolean =
        change({ this.draft?.idempotencyKey == idempotencyKey }) { this.draft = draft }

    override fun loadSelectedAddressId(): String? = synchronized(lock) { addressId }

    override fun saveSelectedAddressId(addressId: String?) {
        change { this.addressId = cleaned(addressId) }
    }

    override fun forSession(): OrderDraftStore = SessionStore(synchronized(lock) { epoch })

    override fun clearAll() {
        synchronized(lock) {
            epoch += 1
            draft = null
            addressId = null
            dirty = true
        }
        flush()
        photoDirs.forEach { it.deleteRecursively() }
    }

    private fun cleaned(addressId: String?): String? = addressId?.trim()?.takeIf { it.isNotEmpty() }

    /** Checks and edits in one step; false when [allowed] said no. */
    private fun change(allowed: () -> Boolean = { true }, edit: () -> Unit): Boolean {
        val schedule = synchronized(lock) {
            if (!allowed()) return false
            edit()
            !dirty.also { dirty = true }
        }
        if (schedule) writer.execute(::flush)
        return true
    }

    private inner class SessionStore(private val openedIn: Int) : OrderDraftStore {
        private val store = this@FileOrderDraftStore
        private val isOpen get() = store.epoch == openedIn

        override fun load(): OrderDraft? = synchronized(lock) { if (isOpen) store.draft else null }

        override fun save(draft: OrderDraft) {
            change({ isOpen }) { store.draft = draft }
        }

        override fun replace(idempotencyKey: String, draft: OrderDraft?): Boolean =
            change({ isOpen && store.draft?.idempotencyKey == idempotencyKey }) { store.draft = draft }

        override fun flush() = store.flush()

        override fun loadSelectedAddressId(): String? = synchronized(lock) { if (isOpen) store.addressId else null }

        override fun saveSelectedAddressId(addressId: String?) {
            change({ isOpen }) { store.addressId = cleaned(addressId) }
        }

        override fun forSession(): OrderDraftStore = this
    }

    override fun flush() {
        synchronized(diskLock) {
            val (currentDraft, currentAddress) = synchronized(lock) {
                if (!dirty) return
                dirty = false
                draft to addressId
            }
            // A full disk costs persistence, never the running order.
            runCatching { writeOrDelete(draftFile, currentDraft?.let { json.encodeToString(toRecord(it)) }) }
            runCatching { writeOrDelete(addressFile, currentAddress) }
        }
    }

    private fun readAddressId(): String? =
        runCatching { addressFile.readText(Charsets.UTF_8).trim() }.getOrNull()?.takeIf { it.isNotEmpty() }

    private fun readDraft(): OrderDraft? {
        val text = runCatching { draftFile.readText(Charsets.UTF_8) }.getOrNull() ?: return null
        val rec = runCatching { json.decodeFromString<OrderDraftRecord>(text) }.getOrNull() ?: return null
        return OrderDraft(
            idempotencyKey = rec.idempotencyKey,
            category = OrderCategory.fromWire(rec.category),
            groceryItems = rec.groceryItems.map { GroceryItem(it.name, it.quantity) },
            substitution = Substitution.fromWire(rec.substitution),
            vehicle = rec.vehicle,
            errandKind = ErrandKind.fromWire(rec.errandKind),
            step = rec.step.coerceIn(1, 3),
            requestText = rec.requestText,
            anyNearbyPlace = rec.anyNearbyPlace,
            purchasePlaceText = rec.purchasePlaceText,
            purchasePoint = rec.purchasePoint?.let { GeoPoint(lat = it.lat, lng = it.lng) },
            budgetPiastres = rec.budgetPiastres,
            paymentMethod = PaymentMethod.fromWire(rec.paymentMethod) ?: PaymentMethod.CASH,
            selectedAddressId = rec.selectedAddressId,
            attachments = rec.attachments.map { att ->
                val status = runCatching { UploadStatus.valueOf(att.status) }.getOrDefault(UploadStatus.PENDING)
                // If process died mid-upload, resume as PENDING so user can retry cleanly
                val restoredStatus = if (status == UploadStatus.UPLOADING) UploadStatus.PENDING else status
                DraftAttachment(
                    localId = att.localId,
                    localFilePath = att.localFilePath,
                    sizeBytes = att.sizeBytes,
                    remotePath = att.remotePath,
                    status = restoredStatus,
                    progress = if (restoredStatus == UploadStatus.UPLOADED) 1f else 0f,
                )
            },
            sentRequests = rec.sentRequests.mapNotNull { sent ->
                val method = PaymentMethod.fromWire(sent.paymentMethod) ?: return@mapNotNull null
                CreateOrderRequest(
                    cityId = sent.cityId,
                    addressId = sent.addressId,
                    requestText = sent.requestText,
                    budgetPiastres = sent.budgetPiastres,
                    paymentMethod = method,
                    purchasePlaceText = sent.purchasePlaceText,
                    purchasePoint = sent.purchasePoint?.let { GeoPoint(lat = it.lat, lng = it.lng) },
                    attachmentPaths = sent.attachmentPaths,
                )
            },
        )
    }

    private fun toRecord(draft: OrderDraft): OrderDraftRecord =
        OrderDraftRecord(
            idempotencyKey = draft.idempotencyKey,
            category = draft.category?.wireValue,
            groceryItems = draft.groceryItems.map { GroceryItemRecord(it.name, it.quantity) },
            substitution = draft.substitution.wireValue,
            vehicle = draft.vehicle,
            errandKind = draft.errandKind?.wireValue,
            step = draft.step.coerceIn(1, 3),
            requestText = draft.requestText,
            anyNearbyPlace = draft.anyNearbyPlace,
            purchasePlaceText = draft.purchasePlaceText,
            purchasePoint = draft.purchasePoint?.let { GeoPointRecord(lat = it.lat, lng = it.lng) },
            budgetPiastres = draft.budgetPiastres,
            paymentMethod = draft.paymentMethod.wireValue,
            selectedAddressId = draft.selectedAddressId,
            attachments = draft.attachments.map { att ->
                DraftAttachmentRecord(
                    localId = att.localId,
                    localFilePath = att.localFilePath,
                    sizeBytes = att.sizeBytes,
                    remotePath = att.remotePath,
                    status = att.status.name,
                )
            },
            sentRequests = draft.sentRequests.map { sent ->
                SentRequestRecord(
                    cityId = sent.cityId,
                    addressId = sent.addressId,
                    requestText = sent.requestText,
                    budgetPiastres = sent.budgetPiastres,
                    paymentMethod = sent.paymentMethod.wireValue,
                    purchasePlaceText = sent.purchasePlaceText,
                    purchasePoint = sent.purchasePoint?.let { GeoPointRecord(lat = it.lat, lng = it.lng) },
                    attachmentPaths = sent.attachmentPaths,
                )
            },
        )

    private fun writeOrDelete(target: File, content: String?) {
        if (content == null) {
            target.delete()
            File(storageDir, "${target.name}.tmp").delete()
        } else {
            storageDir.mkdirs()
            writeAtomic(target, content)
        }
    }

    private fun writeAtomic(target: File, content: String) {
        val tmp = File(target.parentFile, "${target.name}.tmp")
        tmp.writeText(content, Charsets.UTF_8)
        if (!tmp.renameTo(target)) {
            target.writeText(content, Charsets.UTF_8)
            tmp.delete()
        }
    }

    private companion object {
        const val DRAFT_FILE_NAME = "minya_order_draft.json"
        const val SELECTED_ADDRESS_FILE_NAME = "minya_selected_address.txt"
    }
}
