package com.minyadelivery.core.data

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import com.minyadelivery.core.domain.AuthSession
import com.minyadelivery.core.domain.UserRole
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.InvalidAlgorithmParameterException
import java.security.InvalidKeyException
import java.security.KeyStore
import javax.crypto.AEADBadTagException
import javax.crypto.BadPaddingException
import javax.crypto.Cipher
import javax.crypto.IllegalBlockSizeException
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json

@Serializable
private data class StoredSessionDto(
    val accessToken: String,
    val refreshToken: String,
    val expiresAtEpochSeconds: Long,
    val userId: String,
    val phone: String,
    val role: String? = null,
)

internal interface SessionKeyStore {
    fun getKey(): SecretKey?
    fun getOrCreateKey(): SecretKey
    fun recreateKey(): SecretKey
}

private class AndroidSessionKeyStore(
    private val keyAlias: String,
) : SessionKeyStore {
    override fun getKey(): SecretKey? {
        val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        if (!keyStore.containsAlias(keyAlias)) return null
        return keyStore.getKey(keyAlias, null) as? SecretKey
    }

    override fun getOrCreateKey(): SecretKey {
        val existing = getKey()
        if (existing != null) return existing
        return generateKey()
    }

    override fun recreateKey(): SecretKey {
        runCatching {
            val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
            if (keyStore.containsAlias(keyAlias)) {
                keyStore.deleteEntry(keyAlias)
            }
        }
        return generateKey()
    }

    private fun generateKey(): SecretKey {
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        val spec = KeyGenParameterSpec.Builder(
            keyAlias,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setRandomizedEncryptionRequired(true)
            .build()
        generator.init(spec)
        return generator.generateKey()
    }

    private companion object {
        const val ANDROID_KEYSTORE = "AndroidKeyStore"
    }
}

/**
 * Stores auth tokens and last verified role encrypted with an Android Keystore AES-256-GCM key
 * inside [Context.getNoBackupFilesDir], keeping secrets encrypted at rest and excluded from backups.
 */
class EncryptedSessionStorage internal constructor(
    private val storageDir: File,
    private val keyStore: SessionKeyStore,
) : SessionStorage {

    constructor(
        context: Context,
        keyAlias: String = DEFAULT_KEY_ALIAS,
    ) : this(
        storageDir = context.applicationContext.noBackupFilesDir,
        keyStore = AndroidSessionKeyStore(keyAlias),
    )

    private val sessionFile: File
        get() = File(storageDir, SESSION_FILE_NAME)

    private val json = Json { ignoreUnknownKeys = true }

    private var inMemoryFallback: AuthSession? = null

    @Synchronized
    override fun load(): AuthSession? {
        inMemoryFallback?.let { return it }

        val file = sessionFile
        if (!file.exists()) return null

        val payload = try {
            file.readBytes()
        } catch (_: IOException) {
            return null
        }

        if (payload.size < 3 || payload[0] != FORMAT_VERSION) {
            clearFilesOnly()
            return null
        }
        val ivLen = payload[1].toInt() and 0xFF
        if (ivLen <= 0 || payload.size <= 2 + ivLen) {
            clearFilesOnly()
            return null
        }
        val iv = payload.copyOfRange(2, 2 + ivLen)
        val cipherText = payload.copyOfRange(2 + ivLen, payload.size)

        val secretKey = try {
            keyStore.getKey()
        } catch (_: Exception) {
            // Temporary Keystore error: preserve the encrypted file for a future attempt.
            return null
        }
        if (secretKey == null) {
            // Key alias no longer exists in a healthy Keystore; ciphertext can never be decrypted.
            clearFilesOnly()
            return null
        }

        val plainBytes = try {
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, secretKey, GCMParameterSpec(GCM_TAG_BITS, iv))
            cipher.doFinal(cipherText)
        } catch (_: AEADBadTagException) {
            clearFilesOnly()
            return null
        } catch (_: BadPaddingException) {
            clearFilesOnly()
            return null
        } catch (_: IllegalBlockSizeException) {
            clearFilesOnly()
            return null
        } catch (_: InvalidKeyException) {
            clearFilesOnly()
            return null
        } catch (_: InvalidAlgorithmParameterException) {
            clearFilesOnly()
            return null
        } catch (_: Exception) {
            // Temporary Keystore / provider error: do not delete the file.
            return null
        }

        val dto = try {
            json.decodeFromString<StoredSessionDto>(plainBytes.decodeToString())
        } catch (_: SerializationException) {
            clearFilesOnly()
            return null
        } catch (_: IllegalArgumentException) {
            clearFilesOnly()
            return null
        }

        return AuthSession(
            accessToken = dto.accessToken,
            refreshToken = dto.refreshToken,
            expiresAtEpochSeconds = dto.expiresAtEpochSeconds,
            userId = dto.userId,
            phone = dto.phone,
            role = UserRole.fromWire(dto.role),
        )
    }

    @Synchronized
    override fun save(session: AuthSession) {
        val dto = StoredSessionDto(
            accessToken = session.accessToken,
            refreshToken = session.refreshToken,
            expiresAtEpochSeconds = session.expiresAtEpochSeconds,
            userId = session.userId,
            phone = session.phone,
            role = session.role?.wireValue,
        )
        val plainBytes = json.encodeToString(dto).encodeToByteArray()

        val firstAttempt = runCatching {
            encryptAndWriteAtomically(plainBytes, keyStore.getOrCreateKey())
        }
        if (firstAttempt.isSuccess) {
            inMemoryFallback = null
            return
        }

        val retryAttempt = runCatching {
            encryptAndWriteAtomically(plainBytes, keyStore.recreateKey())
        }
        if (retryAttempt.isSuccess) {
            inMemoryFallback = null
            return
        }

        // Keep session in memory and never crash if disk/Keystore persistence fails twice.
        inMemoryFallback = session
    }

    @Synchronized
    override fun clear() {
        inMemoryFallback = null
        clearFilesOnly()
    }

    private fun clearFilesOnly() {
        runCatching {
            val file = sessionFile
            if (file.exists()) file.delete()
            val tmp = File(storageDir, "$SESSION_FILE_NAME.tmp")
            if (tmp.exists()) tmp.delete()
        }
    }

    private fun encryptAndWriteAtomically(plainBytes: ByteArray, key: SecretKey) {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, key)
        val iv = cipher.iv
        val cipherText = cipher.doFinal(plainBytes)

        val out = ByteArray(2 + iv.size + cipherText.size)
        out[0] = FORMAT_VERSION
        out[1] = iv.size.toByte()
        System.arraycopy(iv, 0, out, 2, iv.size)
        System.arraycopy(cipherText, 0, out, 2 + iv.size, cipherText.size)

        if (!storageDir.exists()) storageDir.mkdirs()
        val tmpFile = File(storageDir, "$SESSION_FILE_NAME.tmp")
        val target = sessionFile
        try {
            FileOutputStream(tmpFile).use { fos ->
                fos.write(out)
                fos.flush()
                fos.fd.sync()
            }
            try {
                Files.move(
                    tmpFile.toPath(),
                    target.toPath(),
                    StandardCopyOption.REPLACE_EXISTING,
                    StandardCopyOption.ATOMIC_MOVE,
                )
            } catch (_: AtomicMoveNotSupportedException) {
                Files.move(
                    tmpFile.toPath(),
                    target.toPath(),
                    StandardCopyOption.REPLACE_EXISTING,
                )
            }
        } catch (e: Exception) {
            runCatching { if (tmpFile.exists()) tmpFile.delete() }
            throw e
        }
    }

    private companion object {
        const val DEFAULT_KEY_ALIAS = "com.minyadelivery.session.aes256gcm"
        const val SESSION_FILE_NAME = "minya_session.enc"
        const val TRANSFORMATION = "AES/GCM/NoPadding"
        const val GCM_TAG_BITS = 128
        const val FORMAT_VERSION: Byte = 1
    }
}
