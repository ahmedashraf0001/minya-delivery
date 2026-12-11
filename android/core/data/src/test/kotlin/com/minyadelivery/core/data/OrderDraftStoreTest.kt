package com.minyadelivery.core.data

import com.minyadelivery.core.domain.DraftAttachment
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.OrderDraft
import com.minyadelivery.core.domain.PaymentMethod
import com.minyadelivery.core.domain.UploadStatus
import java.io.File
import java.nio.file.Files
import com.minyadelivery.core.domain.CreateOrderRequest
import org.junit.Assert.assertFalse
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test

class OrderDraftStoreTest {

    private lateinit var tempDir: File

    @Before
    fun setUp() {
        tempDir = Files.createTempDirectory("minya_draft_test").toFile()
    }

    @After
    fun tearDown() {
        tempDir.deleteRecursively()
    }

    @Test
    fun draftSurvivesProcessDeathAndCloseUntilCleared() {
        val store1 = FileOrderDraftStore(tempDir)
        assertNull(store1.load())

        val draft = OrderDraft(
            idempotencyKey = "550e8400-e29b-41d4-a716-446655440000",
            step = 3,
            requestText = "فلتر زيت موتور + بوجيهين",
            anyNearbyPlace = false,
            purchasePlaceText = "محل قطع غيار الترعة",
            purchasePoint = GeoPoint(30.511, 31.345),
            budgetPiastres = 12_000L,
            paymentMethod = PaymentMethod.CASH,
            selectedAddressId = "addr-1",
            attachments = listOf(
                DraftAttachment(
                    localId = "p1",
                    localFilePath = "/tmp/p1.jpg",
                    sizeBytes = 123_456L,
                    remotePath = "orders/o1/p1.jpg",
                    status = UploadStatus.UPLOADED,
                    progress = 1f,
                ),
            ),
        )
        store1.save(draft)

        // Simulate process death / app reopen with a brand-new store instance
        val store2 = FileOrderDraftStore(tempDir)
        assertEquals(draft, store2.load())

        store2.replace(store2.load()!!.idempotencyKey, null)
        val store3 = FileOrderDraftStore(tempDir)
        assertNull(store3.load())
    }

    private fun draft(key: String, text: String) = OrderDraft(idempotencyKey = key, requestText = text)

    @Test
    fun sentBodiesSurviveProcessDeath() {
        val sent = CreateOrderRequest("c", "a", "text", 500L, PaymentMethod.CASH, "shop", GeoPoint(1.0, 2.0), listOf("p"))
        FileOrderDraftStore(tempDir).save(draft("k", "t").copy(sentRequests = listOf(sent)))
        assertEquals(listOf(sent), FileOrderDraftStore(tempDir).load()?.sentRequests)
    }

    @Test
    fun savingReturnsBeforeTheDiskAndTheLastValueWins() {
        val waiting = ArrayDeque<Runnable>()
        val store = FileOrderDraftStore(tempDir, writer = { waiting += it })
        store.save(draft("k", "a"))
        store.save(draft("k", "ab"))
        store.save(draft("k", "abc"))
        assertEquals("abc", store.load()?.requestText)
        assertNull(FileOrderDraftStore(tempDir).load())
        assertEquals(1, waiting.size)

        waiting.removeFirst().run()
        assertEquals("abc", FileOrderDraftStore(tempDir).load()?.requestText)
    }

    @Test
    fun aLateWriterCannotReplaceANewerDraft() {
        val store = FileOrderDraftStore(tempDir)
        store.save(draft("new", "new"))
        assertFalse(store.update(draft("old", "old")))
        assertEquals("new", store.load()?.requestText)
    }

    @Test
    fun clearAllRemovesDraftAddressAndPhotosAtOnce() {
        val photos = File(tempDir, "photos").apply { mkdirs() }
        File(photos, "p.jpg").writeText("x")
        val store = FileOrderDraftStore(tempDir, listOf(photos), writer = { })
        store.save(draft("k", "t"))
        store.saveSelectedAddressId("a1")
        store.flush()

        store.clearAll()
        assertNull(store.load())
        assertNull(store.loadSelectedAddressId())
        assertEquals(emptyList<File>(), tempDir.walk().filter(File::isFile).toList())
    }

    @Test
    fun workOfASignedOutUserLeavesNothingForTheNextOne() {
        val store = FileOrderDraftStore(tempDir)
        val first = store.forSession()
        first.save(draft("a", "first user's text"))

        store.clearAll()
        first.save(draft("a", "late"))
        first.saveSelectedAddressId("first-user-address")
        assertFalse(first.update(draft("a", "late")))
        assertNull(first.load())

        val second = store.forSession()
        assertNull(second.load())
        assertNull(second.loadSelectedAddressId())
        second.save(draft("b", "second"))
        assertFalse(first.replace("b", null))
        assertEquals("second", FileOrderDraftStore(tempDir).load()?.requestText)
    }
}
