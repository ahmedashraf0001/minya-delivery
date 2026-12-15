package com.minyadelivery.feature.order

import android.annotation.SuppressLint
import android.content.Context
import android.location.Address
import android.location.Geocoder
import android.location.Location
import android.location.LocationManager
import android.os.Build
import android.os.CancellationSignal
import androidx.core.content.ContextCompat
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.MoneyFormatter
import java.util.Locale
import kotlin.coroutines.resume
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.selects.select
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

data class ResolvedLocation(
    val point: GeoPoint,
    val street: String? = null,
    val landmark: String? = null,
)

/**
 * Fetches a single device fix and reverse-geocodes its street/landmark ONLY when called after user explicitly
 * taps the My Location button and grants location permission. Uses Android's built-in LocationManager + Geocoder.
 */
object DeviceLocationHelper {

    private val plusCodeRegex = Regex("^[23456789CFGHJMPQRVWX]{2,8}\\+[23456789CFGHJMPQRVWX]{2,4}$", RegexOption.IGNORE_CASE)
    private val coordRegex = Regex("^-?\\d+(\\.\\d+)?\\s*,\\s*-?\\d+(\\.\\d+)?$")

    suspend fun fetchCurrentLocation(context: Context): GeoPoint? {
        val lm = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return null
        val candidates = buildList {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) add(LocationManager.FUSED_PROVIDER)
            add(LocationManager.NETWORK_PROVIDER)
            add(LocationManager.GPS_PROVIDER)
        }.filter { runCatching { lm.isProviderEnabled(it) }.getOrDefault(false) }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && candidates.isNotEmpty()) {
            val live = raceLiveLocation(context, lm, candidates)
            if (live != null) {
                return GeoPoint(lat = live.latitude, lng = live.longitude)
            }
        }

        val lastKnownProviders = buildList {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) add(LocationManager.FUSED_PROVIDER)
            add(LocationManager.GPS_PROVIDER)
            add(LocationManager.NETWORK_PROVIDER)
            add(LocationManager.PASSIVE_PROVIDER)
        }
        val bestLast = lastKnownProviders.mapNotNull { provider ->
            runCatching {
                @SuppressLint("MissingPermission")
                lm.getLastKnownLocation(provider)
            }.getOrNull()
        }.maxByOrNull { it.time }

        return bestLast?.let { GeoPoint(lat = it.latitude, lng = it.longitude) }
    }

    suspend fun fetchAndDescribeLocation(context: Context): ResolvedLocation? {
        val point = fetchCurrentLocation(context) ?: return null
        val (street, landmark) = reverseGeocode(context, point)
        return ResolvedLocation(point = point, street = street, landmark = landmark)
    }

    suspend fun reverseGeocode(context: Context, point: GeoPoint): Pair<String?, String?> {
        if (!Geocoder.isPresent()) return null to null
        val geocoder = Geocoder(context, Locale.forLanguageTag("ar"))
        val address = withTimeoutOrNull(3_500L) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                suspendCancellableCoroutine<Address?> { cont ->
                    runCatching {
                        geocoder.getFromLocation(
                            point.lat,
                            point.lng,
                            1,
                            object : Geocoder.GeocodeListener {
                                override fun onGeocode(addresses: MutableList<Address>) {
                                    if (cont.isActive) cont.resume(addresses.firstOrNull())
                                }

                                override fun onError(errorMessage: String?) {
                                    if (cont.isActive) cont.resume(null)
                                }
                            },
                        )
                    }.onFailure {
                        if (cont.isActive) cont.resume(null)
                    }
                }
            } else {
                withContext(Dispatchers.IO) {
                    @Suppress("DEPRECATION")
                    runCatching { geocoder.getFromLocation(point.lat, point.lng, 1)?.firstOrNull() }.getOrNull()
                }
            }
        } ?: return null to null

        return extractAddressParts(address)
    }

    internal fun extractAddressParts(address: Address): Pair<String?, String?> {
        val rawLine = runCatching { address.getAddressLine(0) }.getOrNull()
        return extractAddressParts(
            thoroughfare = address.thoroughfare,
            subThoroughfare = address.subThoroughfare,
            featureName = address.featureName,
            subLocality = address.subLocality,
            locality = address.locality,
            adminArea = address.adminArea,
            countryName = address.countryName,
            addressLine = rawLine,
        )
    }

    internal fun extractAddressParts(
        thoroughfare: String?,
        subThoroughfare: String?,
        featureName: String?,
        subLocality: String?,
        locality: String?,
        adminArea: String?,
        countryName: String?,
        addressLine: String?,
    ): Pair<String?, String?> {
        val broad = listOfNotNull(locality, adminArea, countryName)
            .map { it.trim().lowercase() }
            .filter { it.isNotEmpty() }
            .toSet()

        fun clean(raw: String?, allowBroad: Boolean = false): String? {
            val trimmed = raw?.trim()?.takeIf { it.isNotEmpty() } ?: return null
            if (trimmed.equals("Unnamed Road", ignoreCase = true)) return null
            if (coordRegex.matches(trimmed)) return null
            if (plusCodeRegex.matches(trimmed)) return null
            if (!allowBroad && trimmed.lowercase() in broad) return null
            return trimmed.take(MoneyFormatter.MAX_ADDRESS_FIELD_LENGTH)
        }

        val cleanStreetName = clean(thoroughfare)
        val cleanNumber = clean(subThoroughfare)?.takeIf { it.length <= 16 }
        val streetFromThoroughfare = when {
            cleanStreetName != null && cleanNumber != null && !cleanStreetName.contains(cleanNumber) ->
                "$cleanStreetName، $cleanNumber".take(MoneyFormatter.MAX_ADDRESS_FIELD_LENGTH)
            cleanStreetName != null -> cleanStreetName
            else -> null
        }

        val lineSegments = addressLine
            .orEmpty()
            .split(',', '،')
            .mapNotNull { seg -> clean(seg) }

        val cleanFeature = clean(featureName)?.takeIf { f -> f != cleanNumber && !f.all(Char::isDigit) }
        val cleanSubLocality = clean(subLocality)

        val street = streetFromThoroughfare
            ?: lineSegments.firstOrNull { seg -> !seg.all(Char::isDigit) }
            ?: cleanFeature
            ?: cleanSubLocality
            ?: clean(locality, allowBroad = true)

        val landmark = listOfNotNull(cleanSubLocality, cleanFeature)
            .firstOrNull { candidate ->
                street == null || (!candidate.equals(street, ignoreCase = true) && !street.contains(candidate, ignoreCase = true))
            }

        return street to landmark
    }

    @SuppressLint("MissingPermission")
    private suspend fun raceLiveLocation(
        context: Context,
        lm: LocationManager,
        providers: List<String>,
    ): Location? = withTimeoutOrNull(5_000L) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return@withTimeoutOrNull null
        coroutineScope {
            val jobs = providers.map { provider ->
                async {
                    suspendCancellableCoroutine<Location?> { cont ->
                        val signal = CancellationSignal()
                        cont.invokeOnCancellation { signal.cancel() }
                        runCatching {
                            lm.getCurrentLocation(
                                provider,
                                signal,
                                ContextCompat.getMainExecutor(context),
                            ) { loc ->
                                if (cont.isActive) cont.resume(loc)
                            }
                        }.onFailure {
                            if (cont.isActive) cont.resume(null)
                        }
                    }
                }
            }
            val pending = jobs.toMutableList()
            var winner: Location? = null
            while (pending.isNotEmpty() && winner == null) {
                val (finished, value) = select {
                    pending.forEach { d ->
                        d.onAwait { res -> d to res }
                    }
                }
                pending.remove(finished)
                if (value != null) winner = value
            }
            pending.forEach { it.cancel() }
            winner
        }
    }
}
