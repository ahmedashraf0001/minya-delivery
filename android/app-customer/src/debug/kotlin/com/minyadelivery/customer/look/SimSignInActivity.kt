package com.minyadelivery.customer.look

import android.content.Intent
import android.os.Bundle
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.lifecycle.lifecycleScope
import com.minyadelivery.customer.CustomerApplication
import com.minyadelivery.customer.CustomerMainActivity
import com.minyadelivery.customer.AppPrefs
import kotlinx.coroutines.launch

/**
 * Debug builds only: signs a made-up person in with a code from the local stack, because the emulator has no Google
 * account. android/scripts/sim.sh starts it. The server checks the code, so this opens nothing by itself.
 */
class SimSignInActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val phone = intent.getStringExtra("phone").orEmpty()
        val code = intent.getStringExtra("code").orEmpty()
        lifecycleScope.launch {
            (application as CustomerApplication).container.authRepository.verifyOtp(phone, code)
                .onSuccess { Log.i("SimSignIn", "signed in") }
                .onFailure { Log.e("SimSignIn", "refused: $it") }
            AppPrefs(this@SimSignInActivity).introSeen = true
            startActivity(Intent(this@SimSignInActivity, CustomerMainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
            finish()
        }
    }
}
