import 'package:flutter/services.dart';

import 'auth.dart';

/// The Android side (MainActivity.kt): microphone, the Sayvox keyboard and the
/// floating Sayvox bubble.
class SetupStatus {
  const SetupStatus({
    required this.mic,
    required this.keyboardOn,
    required this.keyboardChosen,
    this.bubbleOn = false,
    this.bubbleCanSwitch = true,
    this.lastProblem,
  });

  factory SetupStatus.from(Map<Object?, Object?> m) => SetupStatus(
    mic: m['mic'] == true,
    keyboardOn: m['keyboardOn'] == true,
    keyboardChosen: m['keyboardChosen'] == true,
    bubbleOn: m['bubbleOn'] == true,
    bubbleCanSwitch: m['bubbleCanSwitch'] != false,
    lastProblem: m['lastProblem'] as String?,
  );

  /// Turned on in Android's accessibility settings (FloatingSayvox.kt).
  final bool bubbleOn;

  /// Android 11+: a tap on the bubble switches keyboards. Older phones choose the
  /// keyboard by hand instead.
  final bool bubbleCanSwitch;

  final bool mic;

  /// Turned on in Android's keyboard settings.
  final bool keyboardOn;

  /// The keyboard Android shows right now.
  final bool keyboardChosen;

  /// What happened on the last tap of the keyboard's mic (Problems.kt).
  final String? lastProblem;
}

class AppConfig {
  const AppConfig({
    required this.firebaseApiKey,
    required this.webOrigin,
    required this.version,
  });
  final String firebaseApiKey;
  final String webOrigin;
  final String version;
}

class SayvoxNative {
  const SayvoxNative([this._channel = const MethodChannel('sayvox/native')]);

  final MethodChannel _channel;

  Future<AppConfig> config() async {
    final m = await _channel.invokeMapMethod<String, Object?>('config') ?? {};
    return AppConfig(
      firebaseApiKey: '${m['firebaseApiKey'] ?? ''}',
      webOrigin: '${m['webOrigin'] ?? ''}',
      version: '${m['version'] ?? ''}',
    );
  }

  Future<void> saveSession(AuthTokens t) =>
      _channel.invokeMethod('saveSession', {
        'idToken': t.idToken,
        'refreshToken': t.refreshToken,
        'expiresIn': t.expiresIn,
        'email': t.email,
      });

  Future<String?> signedInEmail() =>
      _channel.invokeMethod<String>('signedInEmail');
  Future<void> signOut() => _channel.invokeMethod('signOut');

  Future<SetupStatus> status() async => SetupStatus.from(
    await _channel.invokeMethod<Map<Object?, Object?>>('status') ?? {},
  );

  Future<void> requestMic() => _channel.invokeMethod('requestMic');

  /// False when the phone has no such settings screen (the user then goes there by hand).
  Future<bool> openKeyboardSettings() async =>
      await _channel.invokeMethod<bool>('openKeyboardSettings') ?? false;

  /// Called after the floating bubble switches keyboards while this app is in front.
  void onKeyboardSwitched(void Function() handler) =>
      _channel.setMethodCallHandler((call) async {
        if (call.method == 'keyboardSwitched') handler();
      });

  /// Android's accessibility settings, where "Floating Sayvox" is switched on.
  Future<bool> openBubbleSettings() async =>
      await _channel.invokeMethod<bool>('openBubbleSettings') ?? false;

  /// This app's App info screen (for "Allow restricted settings").
  Future<void> openAppInfo() => _channel.invokeMethod('openAppInfo');

  /// Android's "Choose keyboard" list.
  Future<void> chooseKeyboard() => _channel.invokeMethod('chooseKeyboard');
  Future<void> openUrl(String url) =>
      _channel.invokeMethod('openUrl', {'url': url});

  Future<String> mode() async =>
      await _channel.invokeMethod<String>('mode') ?? 'dictation';
  Future<void> setMode(String mode) =>
      _channel.invokeMethod('setMode', {'mode': mode});

  /// True once the intro about Sayvox has been shown.
  Future<bool> introSeen() async =>
      await _channel.invokeMethod<bool>('introSeen') ?? false;
  Future<void> setIntroSeen() => _channel.invokeMethod('setIntroSeen');

  /// What a support message attaches; the Support screen shows it before sending.
  Future<SupportDetails> supportDetails() async {
    final m =
        await _channel.invokeMapMethod<String, Object?>('supportDetails') ?? {};
    return SupportDetails(
      appVersion: '${m['appVersion'] ?? ''}',
      osVersion: '${m['osVersion'] ?? ''}',
      device: '${m['device'] ?? ''}',
      lastProblem: m['lastProblem'] as String?,
    );
  }

  /// Sends a support message (POST /v1/support). Throws [SupportFailure].
  Future<void> sendSupport({
    required String type,
    required String message,
    required bool includeProblem,
  }) async {
    try {
      await _channel.invokeMethod('sendSupport', {
        'type': type,
        'message': message,
        'includeProblem': includeProblem,
      });
    } on PlatformException catch (e) {
      throw SupportFailure(e.code);
    }
  }
}

class SupportDetails {
  const SupportDetails({
    required this.appVersion,
    required this.osVersion,
    required this.device,
    this.lastProblem,
  });
  final String appVersion;
  final String osVersion;
  final String device;

  /// The app's last recorded problem (Problems.kt); null when there is none.
  final String? lastProblem;
}

/// Why a support message didn't go: offline, rateLimited, signedOut or failed.
class SupportFailure implements Exception {
  const SupportFailure(this.code);
  final String code;
}
