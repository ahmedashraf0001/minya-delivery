package com.minyadelivery.core.data

import com.minyadelivery.core.domain.AuthSession
import com.minyadelivery.core.domain.UserRole
import java.io.File
import java.security.KeyStoreException
import java.security.ProviderException
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

private class FakeSessionKeyStore : SessionKeyStore {
    var currentKey: SecretKey? = null
    var failGetKeyWith: Throwable? = null
    var failGetOrCreateOnceWith: Throwable? = null
    var failRecreateWith: Throwable? = null
    var recreateCalls = 0

    private fun newAesKey(): SecretKey =
        KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()

    override fun getKey(): SecretKey? {
        failGetKeyWith?.let { throw it }
        return currentKey
    }

    override fun getOrCreateKey(): SecretKey {
        failGetOrCreateOnceWith?.let {
            failGetOrCreateOnceWith = null
            throw it
        }
        return currentKey ?: newAesKey().also { currentKey = it }
    }

    override fun recreateKey(): SecretKey {
        recreateCalls += 1
        failRecreateWith?.let { throw it }
        return newAesKey().also { currentKey = it }
    }
}

class EncryptedSessionStorageTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    private val sampleSession = AuthSession(
        accessToken = "secret-access-token",
        refreshToken = "secret-refresh-token",
        expiresAtEpochSeconds = 1_900_000_000L,
        userId = "user-1",
        phone = "+201012345678",
        role = UserRole.COURIER,
    )

    @Test
    fun a3AndA5SaveEncryptsSessionAndRoleAndReplacesAtomically() {
        val dir = tempFolder.newFolder("no_backup")
        val keyStore = FakeSessionKeyStore()
        val storage = EncryptedSessionStorage(dir, keyStore)

        storage.save(sampleSession)
        val encFile = File(dir, "minya_session.enc")
        val tmpFile = File(dir, "minya_session.enc.tmp")
        assertTrue(encFile.exists())
        assertFalse("Temp file must not remain after atomic move", tmpFile.exists())
        val raw = encFile.readBytes().decodeToString()
        assertFalse(raw.contains(sampleSession.accessToken))
        assertFalse(raw.contains(sampleSession.refreshToken))

        assertEquals(sampleSession, storage.load())

        // Atomic replace with updated session
        val updated = sampleSession.copy(accessToken = "newer-access-token", role = UserRole.CUSTOMER)
        storage.save(updated)
        assertTrue(encFile.exists())
        assertFalse(tmpFile.exists())
        assertEquals(updated, storage.load())
    }

    @Test
    fun a3FailingSaveRetriesOnceWithNewKeyAndSucceeds() {
        val dir = tempFolder.newFolder("no_backup_retry")
        val keyStore = FakeSessionKeyStore().apply {
            failGetOrCreateOnceWith = KeyStoreException("key invalidated")
        }
        val storage = EncryptedSessionStorage(dir, keyStore)

        storage.save(sampleSession)

        assertEquals(1, keyStore.recreateCalls)
        assertTrue(File(dir, "minya_session.enc").exists())
        assertEquals(sampleSession, storage.load())
    }

    @Test
    fun a3DoubleFailingSaveKeepsSessionInMemoryAndNeverCrashes() {
        val dir = tempFolder.newFolder("no_backup_double_fail")
        val keyStore = FakeSessionKeyStore().apply {
            failGetOrCreateOnceWith = KeyStoreException("keystore broken")
            failRecreateWith = ProviderException("keystore still broken")
        }
        val storage = EncryptedSessionStorage(dir, keyStore)

        // Must not throw
        storage.save(sampleSession)

        assertEquals(1, keyStore.recreateCalls)
        assertFalse(File(dir, "minya_session.enc").exists())
        assertEquals(sampleSession, storage.load())
    }

    @Test
    fun a3LoadPreservesFileOnTemporaryKeystoreErrorAndDeletesOnCorruptCiphertext() {
        val dir = tempFolder.newFolder("no_backup_load")
        val keyStore = FakeSessionKeyStore()
        val storage = EncryptedSessionStorage(dir, keyStore)

        storage.save(sampleSession)
        val encFile = File(dir, "minya_session.enc")
        assertTrue(encFile.exists())

        // Temporary Keystore error -> returns null, MUST NOT delete the file!
        keyStore.failGetKeyWith = ProviderException("Keystore daemon temporarily unavailable")
        assertNull(storage.load())
        assertTrue("Temporary Keystore error must NOT delete session file", encFile.exists())

        // Once Keystore recovers, the preserved file loads cleanly!
        keyStore.failGetKeyWith = null
        assertEquals(sampleSession, storage.load())

        // Corrupt ciphertext -> AEADBadTagException -> MUST delete the file!
        val bytes = encFile.readBytes()
        bytes[bytes.lastIndex] = (bytes[bytes.lastIndex].toInt() xor 0xFF).toByte()
        encFile.writeBytes(bytes)

        assertNull(storage.load())
        assertFalse("Undecryptable ciphertext must delete session file", encFile.exists())
    }
}
