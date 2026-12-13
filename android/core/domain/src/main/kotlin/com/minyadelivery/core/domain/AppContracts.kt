package com.minyadelivery.core.domain

/** What the apps read before sign-in (GET /v1/app). Hours are minutes from midnight in Cairo; null means always open. */
data class AppConfig(
    val minCustomerVersion: Int,
    val minCourierVersion: Int,
    val openNow: Boolean,
    val opensAtMs: Long?,
    val openMinute: Int?,
    val closeMinute: Int?,
)

interface AppConfigApi {
    suspend fun getAppConfig(): Result<AppConfig>

    /** Registers this phone's push token for the signed-in person (POST /v1/devices). */
    suspend fun registerDevice(token: String): Result<Unit> = Result.success(Unit)
}

/** The tags a customer can add to a rating; wire values match the server. */
enum class RatingTag(val wire: String) {
    FAST("fast"),
    POLITE("polite"),
    FAIR_PRICE("fair_price"),
    PROBLEM("problem"),
    ;

    companion object {
        fun fromWire(value: String): RatingTag? = entries.firstOrNull { it.wire == value }
    }
}

data class OrderRating(val stars: Int, val tags: Set<RatingTag>)

/** "9:00" style hour for a minute of the day; 1440 reads as midnight "12:00". */
fun minuteToClock12(minute: Int): Pair<Int, Int> {
    val h24 = (minute / 60) % 24
    val h12 = if (h24 % 12 == 0) 12 else h24 % 12
    return h12 to minute % 60
}

/** A code for confirming a phone on WhatsApp: the person sends it from that phone to the app's number. */
data class PhoneCheck(val phone: String, val code: String, val whatsappLink: String)

interface PhoneCheckApi {
    /** POST /v1/me/phone. */
    suspend fun startPhoneCheck(phone: String): Result<PhoneCheck>
}
