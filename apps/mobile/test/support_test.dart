import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:mobile/native.dart';
import 'package:mobile/profile.dart';
import 'package:mobile/ui.dart';

const _channel = MethodChannel('sayvox/support-test');

/// Fakes the Android side; [sendError] makes "sendSupport" fail with that code.
List<MethodCall> fakeAndroid(
  WidgetTester tester, {
  String? sendError,
  String? lastProblem = '12 Dec 10:00:00  mic: busy',
}) {
  final calls = <MethodCall>[];
  tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(_channel, (
    call,
  ) async {
    calls.add(call);
    switch (call.method) {
      case 'supportDetails':
        return {
          'appVersion': '0.1.0',
          'osVersion': 'Android 16',
          'device': 'vivo V2420',
          'lastProblem': lastProblem,
        };
      case 'sendSupport':
        if (sendError != null) throw PlatformException(code: sendError);
        return null;
    }
    return null;
  });
  return calls;
}

Future<void> openSupport(WidgetTester tester) async {
  // A tall phone, so the whole form is built.
  tester.view.physicalSize = const Size(1080, 3200);
  tester.view.devicePixelRatio = 2.5;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      theme: sayvoxTheme(),
      home: SupportScreen(
        native: const SayvoxNative(_channel),
        onSignedOut: () {},
      ),
    ),
  );
  await tester.pumpAndSettle();
}

Finder sendButton() => find.byType(GradientButton);

void main() {
  testWidgets('shows exactly what is attached before sending', (tester) async {
    fakeAndroid(tester);
    await openSupport(tester);
    expect(find.text('Sayvox 0.1.0'), findsOneWidget);
    expect(find.text('Android 16'), findsOneWidget);
    expect(find.text('vivo V2420'), findsOneWidget);
    expect(find.text('12 Dec 10:00:00  mic: busy'), findsOneWidget);
    expect(find.text('Nothing you dictated is ever sent.'), findsOneWidget);

    // A feature idea doesn't carry the last problem.
    await tester.tap(find.text('Feature idea'));
    await tester.pumpAndSettle();
    expect(find.text('12 Dec 10:00:00  mic: busy'), findsNothing);
  });

  testWidgets('sends the message with the chosen type', (tester) async {
    final calls = fakeAndroid(tester);
    await openSupport(tester);
    expect(
      tester.widget<GradientButton>(sendButton()).onPressed,
      isNull,
      reason: 'nothing to send yet',
    );

    await tester.enterText(find.byType(TextField), '  Mic stops after 2 s  ');
    await tester.tap(find.byType(Switch)); // leave the last problem out
    await tester.pumpAndSettle();
    await tester.ensureVisible(sendButton());
    await tester.tap(sendButton());
    await tester.pumpAndSettle();

    final send = calls.singleWhere((c) => c.method == 'sendSupport');
    expect(send.arguments, {
      'type': 'problem',
      'message': 'Mic stops after 2 s',
      'includeProblem': false,
    });
    expect(find.text('Thank you!'), findsOneWidget);
  });

  testWidgets('offline: a clear error, and Send becomes Try again', (
    tester,
  ) async {
    final calls = fakeAndroid(tester, sendError: 'offline');
    await openSupport(tester);
    await tester.enterText(find.byType(TextField), 'Hello');
    await tester.pump();
    await tester.ensureVisible(sendButton());
    await tester.tap(sendButton());
    await tester.pumpAndSettle();

    expect(calls.where((c) => c.method == 'sendSupport'), hasLength(1));
    expect(find.text(supportErrorMessage('offline')), findsOneWidget);
    expect(find.text('Try again'), findsOneWidget);
    expect(find.text('Thank you!'), findsNothing);
  });

  test('error words for each failure', () {
    expect(supportErrorMessage('offline'), contains('internet'));
    expect(supportErrorMessage('rateLimited'), contains('later'));
    expect(supportErrorMessage('failed'), contains('went wrong'));
  });
}
