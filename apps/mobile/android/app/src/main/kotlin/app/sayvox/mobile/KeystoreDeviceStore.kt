package app.sayvox.mobile

import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import okhttp3.OkHttpClient
import java.security.KeyStore
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * This install's device credential (H1), in app-private SharedPreferences ("sayvox_device"),
 * encrypted with AES-256-GCM under a non-exportable Android Keystore key. A restored backup
 * or a copied file can't be read on another phone (the key never leaves this one): it is
 * treated as not registered, and the next sign-in registers a new install.
 */
class KeystoreDeviceStore(context: Context) : DeviceStore {
    private val prefs = context.getSharedPreferences("sayvox_device", Context.MODE_PRIVATE)

    override fun load(): DeviceCredential? {
        val raw = prefs.getString(KEY, null) ?: return null
        return try {
            val (iv, data) = raw.split(':', limit = 2).map { Base64.getDecoder().decode(it) }
            val c = Cipher.getInstance(TRANSFORM)
            c.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, iv))
            DeviceCredential.parse(String(c.doFinal(data), Charsets.UTF_8))
        } catch (_: Exception) {
            clear() // unreadable (restored from another phone, key lost): start over
            null
        }
    }

    override fun save(credential: DeviceCredential) {
        val c = Cipher.getInstance(TRANSFORM)
        c.init(Cipher.ENCRYPT_MODE, key())
        val data = c.doFinal(credential.toJson().toByteArray(Charsets.UTF_8))
        val b64 = Base64.getEncoder()
        // commit(), not apply(): written before the next request goes out.
        prefs.edit().putString(KEY, b64.encodeToString(c.iv) + ":" + b64.encodeToString(data)).commit()
    }

    override fun clear() {
        prefs.edit().remove(KEY).commit()
    }

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return gen.generateKey()
    }

    companion object {
        private const val KEY = "credential"
        private const val ALIAS = "sayvox-device-auth"
        private const val TRANSFORM = "AES/GCM/NoPadding"

        /** This phone's DeviceAuth, sending through the Sayvox API with the user's sign-in. */
        fun deviceAuth(context: Context, http: OkHttpClient, session: SessionStore): DeviceAuth =
            DeviceAuth(
                KeystoreDeviceStore(context.applicationContext),
                SayvoxTransport(http, session),
                {
                    DeviceAuth.deviceInfo(
                        Build.MANUFACTURER,
                        Build.MODEL,
                        Build.VERSION.RELEASE,
                        BuildConfig.VERSION_NAME,
                    )
                },
            )
    }
}
