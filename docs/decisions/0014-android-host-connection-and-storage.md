# 0014 How the Android app connects and keeps data

**Context.** React Native's own networking cannot pin one key without changing how every request in the app behaves, and it has no access to non-exportable keys.

**Decision.**
- A local Expo module, `clients/android/modules/omnethry-native`, does HTTPS to the holder of the pinned key only, reads the change stream, holds the signing key, blocks screenshots and scans QR codes. Global networking is untouched.
- Scanning uses CameraX and ZXing, not Google's ML Kit, which is closed source.
- Local data is in SQLCipher through `expo-sqlite`. Its key and the pairing are in `expo-secure-store`, encrypted by the Keystore. A database that cannot be opened fails closed and offers a reset.
- The app lock uses the phone's own screen lock, after one minute away by default. A phone with no screen lock is told so. Screenshots are blocked in release builds only, so that debug builds can be checked.
- Unpairing from either side removes the database, its key, the tokens and the signing key.

**Consequences.** The earlier `adb reverse` address is gone: debug builds pair like any other. The module's Kotlin tests run in CI. M05 adds captures to the same database and must revisit what a wipe does to anything not yet sent.
