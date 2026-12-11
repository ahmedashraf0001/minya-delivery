# Minya Delivery Android Apps

Kotlin + Jetpack Compose multi-module project for the customer (`com.minyadelivery.customer`) and courier (`com.minyadelivery.courier`) apps.

## Modules

- `core:domain` — Pure Kotlin contracts, rules, and models (no Android, Compose, MapLibre, or network imports).
- `core:network` — OkHttp + kotlinx.serialization clients for Auth, Profile, and Customer Orders.
- `core:data` — Keystore-encrypted session storage, session refresh coordinator, persistent order draft store, and repositories.
- `core:designsystem` — Direction A ("سوق الصبح") tokens, Alexandria typography, tactile components, and flat vector illustrations.
- `core:map` — Offline MapLibre Native 3D town map components; copies `../map/` assets at build time into generated assets (nothing from `map/` is committed under `android/`).
- `feature:auth` — Shared Egyptian phone + 6-digit OTP sign-in and role verification.
- `feature:order` — Customer Home, 3-step request flow, delivery address picker, order state tracking, and order history.
- `app-customer`, `app-courier` — App entry points and dependency wiring.

## Local Debug Setup (Android 17+)

Android 17 blocks apps from reaching `10.0.2.2`. Debug builds permit cleartext HTTP only to `127.0.0.1` via `adb reverse`.

1. Copy `gradle.properties.example` values into `local.properties` (or pass via `-P`):
   - `MINYA_API_BASE_URL=http://127.0.0.1:8787`
   - `MINYA_SUPABASE_URL=http://127.0.0.1:54321`
   - `MINYA_SUPABASE_PUBLISHABLE_KEY=<your-local-publishable-key>`
2. Forward the local Worker and Supabase ports to the emulator or USB device:
   ```bash
   adb reverse tcp:8787 tcp:8787
   adb reverse tcp:54321 tcp:54321
   ```

## Verification Gates

```bash
./gradlew lint
./gradlew testDebugUnitTest
./gradlew assembleDebug
./gradlew assembleRelease
./gradlew connectedDebugAndroidTest
```
