# Sayvox for Android

Flutter screens (sign-in, setup) plus Kotlin for the Sayvox keyboard, the floating bubble
and dictation. See `docs/architecture.md` (Android).

Local builds talk to staging. Put staging's Firebase web API key (the
`FIREBASE_WEB_API_KEY` GitHub variable) in `android/local.properties`, which is never
committed:

```
sayvox.firebaseApiKey=…
```

Then `flutter build apk --release`. Release builds get their values from
`.github/workflows/release.yml`.
