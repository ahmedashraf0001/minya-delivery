package com.minyadelivery.feature.order

import com.minyadelivery.core.data.FileOrderDraftStore
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.OrderApi
import com.minyadelivery.core.network.AccessTokenProvider
import com.minyadelivery.core.network.ApiConfig
import com.minyadelivery.core.network.MinyaApiClient
import com.minyadelivery.core.network.MinyaHttpClientFactory
import com.minyadelivery.core.network.MinyaOrderClient
import com.minyadelivery.core.network.TokenResult
import java.io.File
import java.nio.file.Files
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class DeliveryAddressViewModelTest {

    private val testDispatcher = StandardTestDispatcher()
    private lateinit var server: MockWebServer
    private lateinit var tempDir: File
    private lateinit var orderApi: OrderApi
    private lateinit var draftStore: FileOrderDraftStore

    @Before
    fun setUp() {
        Dispatchers.setMain(testDispatcher)
        server = MockWebServer()
        server.start()
        tempDir = Files.createTempDirectory("addr_vm_test").toFile()
        draftStore = FileOrderDraftStore(tempDir)
        val config = ApiConfig(
            apiBaseUrl = server.url("/").toString().trimEnd('/'),
            supabaseUrl = server.url("/").toString().trimEnd('/'),
            supabasePublishableKey = "sb_test",
        )
        val http = MinyaHttpClientFactory.create(retryOnConnectionFailure = false)
        val apiClient = MinyaApiClient(
            config = config,
            httpClient = http,
            tokenProvider = object : AccessTokenProvider {
                override suspend fun currentAccessToken(): TokenResult = TokenResult.Token("jwt-1")
                override suspend fun refreshAccessToken(failedAccessToken: String): TokenResult = TokenResult.SignedOut
            },
            ioDispatcher = testDispatcher,
        )
        orderApi = MinyaOrderClient(
            apiClient = apiClient,
            uploadHttpClient = http,
            ioDispatcher = testDispatcher,
        )
    }

    @After
    fun tearDown() {
        server.close()
        tempDir.deleteRecursively()
        Dispatchers.resetMain()
    }

    private fun enqueueServiceAndEmptyAddresses() {
        server.enqueue(
            MockResponse.Builder().code(200).body(
                """{"city_id":"c1","city_name":"منيا القمح","payment_methods":["cash"],"max_budget_piastres":50000,"courier_speed_kmh":18}""",
            ).build(),
        )
        server.enqueue(MockResponse.Builder().code(200).body("""{"addresses":[]}""").build())
        server.enqueue(
            MockResponse.Builder().code(200).body(
                """{"inside":true,"zone_name":"وسط البلد","delivery_fee_piastres":2500}""",
            ).build(),
        )
    }

    @Test
    fun autoLocationFillsFieldsAndEnablesConfirmButton() = runTest(testDispatcher) {
        enqueueServiceAndEmptyAddresses()
        server.enqueue(
            MockResponse.Builder().code(200).body(
                """{"inside":true,"zone_name":"وسط البلد","delivery_fee_piastres":2500}""",
            ).build(),
        )

        val vm = DeliveryAddressViewModel(orderApi = orderApi, draftStore = draftStore, startInAddMode = true)
        advanceUntilIdle()
        assertFalse(vm.uiState.value.canSaveNewAddress)

        vm.onLocationFetchStarted()
        val resolvedPoint = GeoPoint(30.5125, 31.3471)
        vm.onLocationResolved(resolvedPoint, street = "شارع سعد زغلول، 14", landmark = "حي المحطة")
        // Simulate map camera idle landing on the same coordinate without clearing check or resetting text.
        vm.onMapCenterChanged(GeoPoint(30.512501, 31.347101))
        advanceUntilIdle()

        val state = vm.uiState.value
        assertEquals(resolvedPoint, state.pickedPoint)
        assertEquals("شارع سعد زغلول، 14", state.streetInput)
        assertEquals("حي المحطة", state.landmarkInput)
        assertTrue(state.areaCheck is AreaCheckUiState.Inside)
        assertTrue(state.canSaveNewAddress)
    }

    @Test
    fun autoLocationWithoutStreetFallsBackToZoneNameWhenInsideArea() = runTest(testDispatcher) {
        enqueueServiceAndEmptyAddresses()
        server.enqueue(
            MockResponse.Builder().code(200).body(
                """{"inside":true,"zone_name":"وسط البلد","delivery_fee_piastres":2500}""",
            ).build(),
        )

        val vm = DeliveryAddressViewModel(orderApi = orderApi, draftStore = draftStore, startInAddMode = true)
        advanceUntilIdle()

        vm.onLocationResolved(GeoPoint(30.5130, 31.3480), street = null, landmark = null)
        advanceUntilIdle()

        val state = vm.uiState.value
        assertEquals("وسط البلد", state.streetInput)
        assertTrue(state.canSaveNewAddress)
    }

    @Test
    fun autoLocationDoesNotOverwriteUserTypedStreet() = runTest(testDispatcher) {
        enqueueServiceAndEmptyAddresses()
        server.enqueue(
            MockResponse.Builder().code(200).body(
                """{"inside":true,"zone_name":"وسط البلد","delivery_fee_piastres":2500}""",
            ).build(),
        )

        val vm = DeliveryAddressViewModel(orderApi = orderApi, draftStore = draftStore, startInAddMode = true)
        advanceUntilIdle()

        vm.onStreetChanged("شارعي الخاص")
        vm.onLocationResolved(GeoPoint(30.5130, 31.3480), street = "شارع سعد زغلول", landmark = "المركز")
        advanceUntilIdle()

        assertEquals("شارعي الخاص", vm.uiState.value.streetInput)
        assertEquals("المركز", vm.uiState.value.landmarkInput)
        assertTrue(vm.uiState.value.canSaveNewAddress)
    }

    @Test
    fun thePinFillsTheStreetOnceAndATypedStreetStays() = runTest(testDispatcher) {
        enqueueServiceAndEmptyAddresses()
        repeat(2) {
            server.enqueue(
                MockResponse.Builder().code(200).body(
                    """{"inside":true,"zone_name":"وسط البلد","delivery_fee_piastres":2500}""",
                ).build(),
            )
        }
        val asked = mutableListOf<GeoPoint>()
        val vm = DeliveryAddressViewModel(
            orderApi = orderApi,
            draftStore = draftStore,
            startInAddMode = true,
            streetAt = { point -> asked += point; "شارع الجمهورية" },
        )
        advanceUntilIdle()
        // The pin at its start already names the street: a filled line, not an empty field.
        assertEquals("شارع الجمهورية", vm.uiState.value.streetInput)
        assertFalse(vm.uiState.value.streetEditing)
        assertTrue(vm.uiState.value.canSaveNewAddress)

        vm.onEditStreet()
        assertTrue(vm.uiState.value.streetEditing)
        vm.onStreetChanged("شارعي")
        vm.onMapCenterChanged(GeoPoint(30.52, 31.35))
        advanceUntilIdle()
        assertEquals("شارعي", vm.uiState.value.streetInput)
        assertEquals(1, asked.size)
    }

    @Test
    fun aPinWithoutAStreetNameLeavesTheFieldToTheCustomer() = runTest(testDispatcher) {
        enqueueServiceAndEmptyAddresses()
        val vm = DeliveryAddressViewModel(orderApi = orderApi, draftStore = draftStore, startInAddMode = true, streetAt = { null })
        advanceUntilIdle()
        assertEquals("", vm.uiState.value.streetInput)
        assertFalse(vm.uiState.value.canSaveNewAddress)
    }

    @Test
    fun extractAddressPartsIgnoresPlusCodesAndCountryAndCombinesStreet() {
        val (street, landmark) = DeviceLocationHelper.extractAddressParts(
            thoroughfare = "شارع سعد زغلول",
            subThoroughfare = "14",
            featureName = "ميدان القمح",
            subLocality = "وسط البلد",
            locality = "منيا القمح",
            adminArea = "الشرقية",
            countryName = "مصر",
            addressLine = "14 شارع سعد زغلول، وسط البلد، منيا القمح، الشرقية، مصر",
        )
        assertEquals("شارع سعد زغلول، 14", street)
        assertEquals("وسط البلد", landmark)

        val (lineStreet, lineLandmark) = DeviceLocationHelper.extractAddressParts(
            thoroughfare = null,
            subThoroughfare = null,
            featureName = "G86W+QQ5",
            subLocality = null,
            locality = "منيا القمح",
            adminArea = "الشرقية",
            countryName = "مصر",
            addressLine = "G86W+QQ5، شارع المحطة، منيا القمح، الشرقية",
        )
        assertEquals("شارع المحطة", lineStreet)
        assertNull(lineLandmark)
    }
}
