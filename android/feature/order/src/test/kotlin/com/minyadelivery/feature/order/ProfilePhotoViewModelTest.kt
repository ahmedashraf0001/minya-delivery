package com.minyadelivery.feature.order

import com.minyadelivery.core.domain.PhotoSource
import com.minyadelivery.core.network.AccessTokenProvider
import com.minyadelivery.core.network.ApiConfig
import com.minyadelivery.core.network.MinyaApiClient
import com.minyadelivery.core.network.MinyaHttpClientFactory
import com.minyadelivery.core.network.MinyaOrderClient
import com.minyadelivery.core.network.TokenResult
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
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class ProfilePhotoViewModelTest {
    private val dispatcher = StandardTestDispatcher()
    private lateinit var server: MockWebServer
    private lateinit var api: MinyaOrderClient

    @Before
    fun setUp() {
        Dispatchers.setMain(dispatcher)
        server = MockWebServer()
        server.start()
        val base = server.url("/").toString().trimEnd('/')
        val http = MinyaHttpClientFactory.create()
        val apiClient = MinyaApiClient(
            config = ApiConfig(apiBaseUrl = base, supabaseUrl = base, supabasePublishableKey = "sb_test"),
            httpClient = http,
            tokenProvider = object : AccessTokenProvider {
                override suspend fun currentAccessToken(): TokenResult = TokenResult.Token("jwt-1")
                override suspend fun refreshAccessToken(failedAccessToken: String): TokenResult = TokenResult.SignedOut
            },
            ioDispatcher = dispatcher,
        )
        api = MinyaOrderClient(apiClient = apiClient, uploadHttpClient = http, ioDispatcher = dispatcher)
    }

    @After
    fun tearDown() {
        server.close()
        Dispatchers.resetMain()
    }

    private fun ok(body: String) = MockResponse.Builder().code(200).body(body).build()

    @Test
    fun aPickedPhotoGoesUpThenTheProfilePointsAtItAndRemovingHidesEverything() = runTest(dispatcher) {
        server.enqueue(ok("""{"avatar_url":null,"source":"none"}"""))
        val vm = ProfilePhotoViewModel(api)
        advanceUntilIdle()
        assertFalse(vm.state.value.loading)
        assertEquals(PhotoSource.NONE, vm.state.value.source)
        server.takeRequest()

        val jpeg = byteArrayOf(-1, -40, -1, 1, 2, 3)
        val uploadUrl = server.url("/storage/v1/object/upload/sign/avatars/u/a.jpg?token=t").toString()
        server.enqueue(ok("""{"path":"avatars/u/a.jpg","upload_url":"$uploadUrl","expires_at":"x"}"""))
        server.enqueue(ok("{}"))
        server.enqueue(ok("""{"avatar_path":"avatars/u/a.jpg","avatar_url":"https://s/a.jpg"}"""))
        vm.onPicked { Result.success(jpeg) }
        advanceUntilIdle()

        val slot = server.takeRequest()
        assertEquals("/v1/me/avatar/upload", slot.target)
        assertEquals("""{"content_type":"image/jpeg","size_bytes":6}""", slot.body!!.utf8())
        val put = server.takeRequest()
        assertEquals("PUT", put.method)
        assertArrayEquals(jpeg, put.body!!.toByteArray())
        val set = server.takeRequest()
        assertEquals("/v1/me/avatar", set.target)
        assertEquals("""{"path":"avatars/u/a.jpg"}""", set.body!!.utf8())
        assertEquals(PhotoSource.UPLOADED, vm.state.value.source)
        assertArrayEquals(jpeg, vm.state.value.image)
        assertFalse(vm.state.value.busy)

        server.enqueue(ok("""{"avatar_path":null,"avatar_url":null}"""))
        vm.remove()
        advanceUntilIdle()
        assertEquals("""{"path":null}""", server.takeRequest().body!!.utf8())
        assertNull(vm.state.value.image)
        assertEquals(PhotoSource.NONE, vm.state.value.source)
    }

    @Test
    fun aPictureThatWillNotOpenSaysSoAndSendsNothing() = runTest(dispatcher) {
        server.enqueue(ok("""{"avatar_url":null,"source":"none"}"""))
        val vm = ProfilePhotoViewModel(api)
        advanceUntilIdle()
        vm.onPicked { Result.failure(IllegalArgumentException("Invalid image")) }
        advanceUntilIdle()
        assertEquals(PhotoProblem.BAD_PICTURE, vm.state.value.problem)
        assertFalse(vm.state.value.busy)
        assertEquals(1, server.requestCount)
    }
}
