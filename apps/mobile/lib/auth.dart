import 'dart:convert';

import 'package:http/http.dart' as http;

/// Sign-in with the same Identity Platform (Firebase Auth) accounts as the web and desktop
/// apps, through its REST API. The tokens go to the Android side (lib/native.dart), which
/// keeps them until Sign out and refreshes them for the Sayvox keyboard.
class AuthTokens {
  const AuthTokens({
    required this.idToken,
    required this.refreshToken,
    required this.expiresIn,
    required this.email,
  });

  final String idToken;
  final String refreshToken;
  final int expiresIn;
  final String email;
}

class AuthFailure implements Exception {
  const AuthFailure(this.code);
  final String code;

  @override
  String toString() => 'AuthFailure($code)';
}

/// Plain-language messages, as in apps/web/src/authMessages.ts. Raw error text is never shown.
String authErrorMessage(String code) {
  const messages = <String, String>{
    'INVALID_LOGIN_CREDENTIALS': 'Email or password is incorrect.',
    'INVALID_PASSWORD': 'Email or password is incorrect.',
    'EMAIL_NOT_FOUND': 'Email or password is incorrect.',
    'INVALID_EMAIL': "That doesn't look like an email address.",
    'MISSING_PASSWORD': 'Enter your password.',
    'TOO_MANY_ATTEMPTS_TRY_LATER':
        'Too many attempts. Wait a few minutes and try again.',
    'USER_DISABLED': 'This account is disabled. Contact support.',
    'network': 'No internet connection. Check it and try again.',
    'missing-email': 'Enter your email address first.',
  };
  for (final e in messages.entries) {
    if (code.startsWith(e.key)) return e.value;
  }
  return 'Sign-in failed. Please try again.';
}

/// Same answer whether or not the account exists (apps/web/src/authMessages.ts RESET_SENT).
const resetSent =
    "If an account exists for this email, we've sent a link to reset the password. Check your inbox and spam folder.";

class AuthClient {
  AuthClient(this._http, this._apiKey);

  final http.Client _http;
  final String _apiKey;

  Uri _url(String method) => Uri.parse(
    'https://identitytoolkit.googleapis.com/v1/accounts:$method?key=$_apiKey',
  );

  Future<Map<String, dynamic>> _post(
    String method,
    Map<String, Object> body,
  ) async {
    final http.Response res;
    try {
      res = await _http.post(
        _url(method),
        headers: {'content-type': 'application/json'},
        body: jsonEncode(body),
      );
    } catch (_) {
      throw const AuthFailure('network');
    }
    final json =
        (res.body.isEmpty ? <String, dynamic>{} : jsonDecode(res.body))
            as Map<String, dynamic>;
    if (res.statusCode != 200) {
      final error = json['error'];
      final message = error is Map ? (error['message'] as String? ?? '') : '';
      throw AuthFailure(message);
    }
    return json;
  }

  Future<AuthTokens> signIn(String email, String password) async {
    final j = await _post('signInWithPassword', {
      'email': email,
      'password': password,
      'returnSecureToken': true,
    });
    return AuthTokens(
      idToken: j['idToken'] as String,
      refreshToken: j['refreshToken'] as String,
      expiresIn: int.tryParse('${j['expiresIn']}') ?? 3600,
      email: j['email'] as String? ?? email,
    );
  }

  /// "Forgot password?": emails a link to set a new password.
  Future<void> sendPasswordReset(String email) async {
    if (email.isEmpty) throw const AuthFailure('missing-email');
    try {
      await _post('sendOobCode', {
        'requestType': 'PASSWORD_RESET',
        'email': email,
      });
    } on AuthFailure catch (e) {
      // Don't reveal whether the account exists.
      if (e.code.startsWith('EMAIL_NOT_FOUND')) return;
      rethrow;
    }
  }
}
