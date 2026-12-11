import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mobile/auth.dart';

void main() {
  test('signs in with the Identity Platform REST API', () async {
    late http.Request seen;
    final client = MockClient((req) async {
      seen = req;
      return http.Response(
        jsonEncode({
          'idToken': 'id',
          'refreshToken': 'r',
          'expiresIn': '3600',
          'email': 'a@b.co',
        }),
        200,
      );
    });
    final t = await AuthClient(client, 'KEY').signIn('a@b.co', 'pw');
    expect(
      seen.url.toString(),
      'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=KEY',
    );
    expect(jsonDecode(seen.body), {
      'email': 'a@b.co',
      'password': 'pw',
      'returnSecureToken': true,
    });
    expect(t.idToken, 'id');
    expect(t.refreshToken, 'r');
    expect(t.expiresIn, 3600);
  });

  test('wrong password gives the plain message, never the raw error', () async {
    final client = MockClient(
      (_) async => http.Response(
        jsonEncode({
          'error': {'message': 'INVALID_LOGIN_CREDENTIALS'},
        }),
        400,
      ),
    );
    try {
      await AuthClient(client, 'KEY').signIn('a@b.co', 'bad');
      fail('should throw');
    } on AuthFailure catch (e) {
      expect(authErrorMessage(e.code), 'Email or password is incorrect.');
    }
  });

  test('messages', () {
    expect(
      authErrorMessage('TOO_MANY_ATTEMPTS_TRY_LATER : x'),
      'Too many attempts. Wait a few minutes and try again.',
    );
    expect(
      authErrorMessage('network'),
      'No internet connection. Check it and try again.',
    );
    expect(
      authErrorMessage('SOMETHING_ELSE'),
      'Sign-in failed. Please try again.',
    );
  });

  test('password reset does not reveal whether the account exists', () async {
    final client = MockClient(
      (_) async => http.Response(
        jsonEncode({
          'error': {'message': 'EMAIL_NOT_FOUND'},
        }),
        400,
      ),
    );
    await AuthClient(client, 'KEY').sendPasswordReset('nobody@b.co');
    expect(
      () => AuthClient(client, 'KEY').sendPasswordReset(''),
      throwsA(isA<AuthFailure>()),
    );
  });
}
