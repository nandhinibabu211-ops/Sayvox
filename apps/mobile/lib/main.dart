import 'dart:async';

import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';

import 'auth.dart';
import 'native.dart';
import 'ui.dart';

/// Sayvox for Android: sign in, allow the microphone, turn on the Sayvox keyboard and
/// the floating bubble. The keyboard's mic (SayvoxKeyboard.kt) does the dictation,
/// in any app.
void main() => runApp(const SayvoxApp());

class SayvoxApp extends StatelessWidget {
  const SayvoxApp({super.key, this.native = const SayvoxNative()});

  final SayvoxNative native;

  @override
  Widget build(BuildContext context) => MaterialApp(
    title: 'Sayvox',
    debugShowCheckedModeBanner: false,
    theme: sayvoxTheme(),
    home: Root(native: native),
  );
}

class Root extends StatefulWidget {
  const Root({super.key, required this.native});
  final SayvoxNative native;

  @override
  State<Root> createState() => _RootState();
}

class _RootState extends State<Root> {
  AppConfig? _config;
  String? _email;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final config = await widget.native.config();
    final email = await widget.native.signedInEmail();
    if (!mounted) return;
    setState(() {
      _config = config;
      _email = email;
      _loading = false;
    });
  }

  @override
  Widget build(BuildContext context) {
    final email = _email;
    final Widget screen;
    if (_loading) {
      screen = const Scaffold(
        key: ValueKey('loading'),
        body: Center(child: BreathingLogo()),
      );
    } else if (email == null) {
      screen = SignInScreen(
        key: const ValueKey('signin'),
        native: widget.native,
        config: _config!,
        onSignedIn: (e) => setState(() => _email = e),
      );
    } else {
      screen = HomeScreen(
        key: const ValueKey('home'),
        native: widget.native,
        email: email,
        onSignedOut: () => setState(() => _email = null),
      );
    }
    return AnimatedSwitcher(
      duration: const Duration(milliseconds: 450),
      switchInCurve: Curves.easeOutCubic,
      switchOutCurve: Curves.easeInCubic,
      transitionBuilder: (child, a) => FadeTransition(
        opacity: a,
        child: ScaleTransition(
          scale: Tween(begin: 0.97, end: 1.0).animate(a),
          child: child,
        ),
      ),
      child: screen,
    );
  }
}

class SignInScreen extends StatefulWidget {
  const SignInScreen({
    super.key,
    required this.native,
    required this.config,
    required this.onSignedIn,
  });

  final SayvoxNative native;
  final AppConfig config;
  final void Function(String email) onSignedIn;

  @override
  State<SignInScreen> createState() => _SignInScreenState();
}

class _SignInScreenState extends State<SignInScreen> {
  final _email = TextEditingController();
  final _password = TextEditingController();
  late final AuthClient _auth = AuthClient(
    http.Client(),
    widget.config.firebaseApiKey,
  );
  bool _show = false;
  bool _busy = false;
  String _status = '';
  bool _error = false;

  void _say(String text, {bool error = false}) => setState(() {
    _status = text;
    _error = error;
  });

  Future<void> _signIn() async {
    setState(() => _busy = true);
    _say('Signing in…');
    try {
      final tokens = await _auth.signIn(_email.text.trim(), _password.text);
      await widget.native.saveSession(tokens);
      widget.onSignedIn(tokens.email);
    } on AuthFailure catch (e) {
      _say(authErrorMessage(e.code), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _reset() async {
    try {
      await _auth.sendPasswordReset(_email.text.trim());
      _say(resetSent);
    } on AuthFailure catch (e) {
      _say(authErrorMessage(e.code), error: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return Scaffold(
      body: Stack(
        children: [
          // A soft violet glow behind the logo.
          Positioned(
            top: -160,
            left: -80,
            right: -80,
            child: Container(
              height: 420,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                gradient: RadialGradient(
                  colors: [
                    brand.withValues(alpha: 0.22),
                    brand.withValues(alpha: 0),
                  ],
                ),
              ),
            ),
          ),
          SafeArea(
            child: ListView(
              padding: const EdgeInsets.fromLTRB(22, 12, 22, 24),
              children: [
                const Entrance(child: Center(child: BreathingLogo(size: 76))),
                Entrance(
                  order: 1,
                  child: Text(
                    'Welcome to Sayvox',
                    textAlign: TextAlign.center,
                    style: text.headlineSmall,
                  ),
                ),
                const SizedBox(height: 8),
                Entrance(
                  order: 2,
                  child: Text(
                    'Sign in with the same account as Sayvox on the web and on Windows.',
                    textAlign: TextAlign.center,
                    style: text.bodyMedium?.copyWith(color: muted, height: 1.4),
                  ),
                ),
                const SizedBox(height: 26),
                Entrance(
                  order: 3,
                  child: SoftCard(
                    padding: const EdgeInsets.all(20),
                    child: AutofillGroup(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          TextField(
                            controller: _email,
                            keyboardType: TextInputType.emailAddress,
                            autofillHints: const [AutofillHints.email],
                            decoration: const InputDecoration(
                              labelText: 'Email',
                              prefixIcon: Icon(Icons.alternate_email_rounded),
                            ),
                          ),
                          const SizedBox(height: 14),
                          TextField(
                            controller: _password,
                            obscureText: !_show,
                            autofillHints: const [AutofillHints.password],
                            onSubmitted: (_) => _busy ? null : _signIn(),
                            decoration: InputDecoration(
                              labelText: 'Password',
                              prefixIcon: const Icon(
                                Icons.lock_outline_rounded,
                              ),
                              suffixIcon: IconButton(
                                tooltip: _show
                                    ? 'Hide password'
                                    : 'Show password',
                                onPressed: () => setState(() => _show = !_show),
                                icon: AnimatedSwitcher(
                                  duration: const Duration(milliseconds: 200),
                                  transitionBuilder: (child, a) =>
                                      ScaleTransition(scale: a, child: child),
                                  child: Icon(
                                    _show
                                        ? Icons.visibility_off_rounded
                                        : Icons.visibility_rounded,
                                    key: ValueKey(_show),
                                  ),
                                ),
                              ),
                            ),
                          ),
                          Align(
                            alignment: Alignment.centerRight,
                            child: TextButton(
                              onPressed: _busy ? null : _reset,
                              child: const Text('Forgot password?'),
                            ),
                          ),
                          const SizedBox(height: 4),
                          _GradientButton(
                            onPressed: _busy ? null : _signIn,
                            busy: _busy,
                            label: 'Sign in',
                          ),
                          StatusBanner(text: _status, error: _error),
                        ],
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 18),
                Entrance(
                  order: 4,
                  child: Center(
                    child: TextButton(
                      onPressed: () => widget.native.openUrl(
                        '${widget.config.webOrigin}/signin',
                      ),
                      child: const Text.rich(
                        TextSpan(
                          text: 'No account yet? ',
                          style: TextStyle(
                            color: muted,
                            fontWeight: FontWeight.w400,
                          ),
                          children: [
                            TextSpan(
                              text: 'Create one on the Sayvox website',
                              style: TextStyle(
                                color: brand,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ],
                        ),
                        textAlign: TextAlign.center,
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// The main button: brand gradient, a press bounce, a spinner while [busy].
class _GradientButton extends StatefulWidget {
  const _GradientButton({
    required this.onPressed,
    required this.label,
    this.busy = false,
  });

  final VoidCallback? onPressed;
  final String label;
  final bool busy;

  @override
  State<_GradientButton> createState() => _GradientButtonState();
}

class _GradientButtonState extends State<_GradientButton> {
  bool _down = false;

  @override
  Widget build(BuildContext context) {
    final enabled = widget.onPressed != null;
    return Semantics(
      button: true,
      enabled: enabled,
      label: widget.label,
      child: GestureDetector(
        onTapDown: enabled ? (_) => setState(() => _down = true) : null,
        onTapCancel: () => setState(() => _down = false),
        onTapUp: enabled
            ? (_) {
                setState(() => _down = false);
                widget.onPressed!();
              }
            : null,
        child: AnimatedScale(
          scale: _down ? 0.97 : 1,
          duration: const Duration(milliseconds: 120),
          child: AnimatedOpacity(
            opacity: enabled || widget.busy ? 1 : 0.5,
            duration: const Duration(milliseconds: 200),
            child: Container(
              height: 54,
              decoration: BoxDecoration(
                gradient: brandGradient,
                borderRadius: BorderRadius.circular(16),
                boxShadow: [
                  BoxShadow(
                    color: brand.withValues(alpha: _down ? 0.2 : 0.38),
                    blurRadius: _down ? 8 : 20,
                    offset: const Offset(0, 8),
                  ),
                ],
              ),
              alignment: Alignment.center,
              child: AnimatedSwitcher(
                duration: const Duration(milliseconds: 220),
                child: widget.busy
                    ? const SizedBox(
                        key: ValueKey('busy'),
                        width: 22,
                        height: 22,
                        child: CircularProgressIndicator(
                          strokeWidth: 2.5,
                          color: Colors.white,
                        ),
                      )
                    : Text(
                        widget.label,
                        key: const ValueKey('label'),
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 16,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class HomeScreen extends StatefulWidget {
  const HomeScreen({
    super.key,
    required this.native,
    required this.email,
    required this.onSignedOut,
  });

  final SayvoxNative native;
  final String email;
  final VoidCallback onSignedOut;

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> with WidgetsBindingObserver {
  SetupStatus _status = const SetupStatus(
    mic: false,
    keyboardOn: false,
    keyboardChosen: false,
  );
  String _mode = 'dictation';

  /// Android's "Choose keyboard" list is a dialog over this screen, so nothing tells the
  /// app when it closes: check every second until all steps are done.
  Timer? _poll;

  /// The "Try it here" box. Switching keyboards with the bubble takes its focus away;
  /// it gets it back if it had it a moment ago.
  final _tryFocus = FocusNode();
  DateTime? _tryFocusLost;

  /// True once the page is scrolled: shows the strip behind the status bar.
  final _scrolled = ValueNotifier(false);

  void _keyboardSwitched() {
    final lost = _tryFocusLost;
    final hadFocus =
        _tryFocus.hasFocus ||
        (lost != null &&
            DateTime.now().difference(lost) < const Duration(seconds: 2));
    if (!hadFocus) return;
    _tryFocus.unfocus();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _tryFocus.requestFocus();
    });
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _tryFocus.addListener(() {
      if (!_tryFocus.hasFocus) _tryFocusLost = DateTime.now();
    });
    widget.native.onKeyboardSwitched(_keyboardSwitched);
    _refresh();
    _poll = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!_ready(_status)) _refresh();
    });
    widget.native.mode().then((m) {
      if (mounted) setState(() => _mode = m);
    });
  }

  @override
  void dispose() {
    _poll?.cancel();
    _tryFocus.dispose();
    _scrolled.dispose();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  // Back from Android Settings: show what was turned on.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _refresh();
  }

  bool _thirdDone(SetupStatus s) =>
      s.bubbleCanSwitch ? s.bubbleOn : s.keyboardChosen;

  bool _ready(SetupStatus s) => s.mic && s.keyboardOn && _thirdDone(s);

  Future<void> _refresh() async {
    final s = await widget.native.status();
    if (mounted) setState(() => _status = s);
  }

  Future<void> _openKeyboardSettings() async {
    final opened = await widget.native.openKeyboardSettings();
    if (!opened && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          duration: Duration(seconds: 8),
          content: Text(
            'Open phone Settings → System → Keyboard → On-screen keyboard, '
            'and turn on Sayvox keyboard.',
          ),
        ),
      );
    }
  }

  Widget _header(SetupStatus s) {
    final done = [s.mic, s.keyboardOn, _thirdDone(s)].where((d) => d).length;
    final ready = done == 3;
    return Container(
      padding: const EdgeInsets.fromLTRB(22, 8, 10, 24),
      decoration: const BoxDecoration(
        gradient: brandGradient,
        borderRadius: BorderRadius.vertical(bottom: Radius.circular(30)),
      ),
      child: SafeArea(
        bottom: false,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Container(
                  width: 38,
                  height: 38,
                  decoration: BoxDecoration(
                    color: Colors.white.withValues(alpha: 0.2),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(
                      color: Colors.white.withValues(alpha: 0.35),
                    ),
                  ),
                  child: const Icon(
                    Icons.mic_rounded,
                    color: Colors.white,
                    size: 22,
                  ),
                ),
                const SizedBox(width: 10),
                const Expanded(
                  child: Text(
                    'Sayvox',
                    style: TextStyle(
                      color: Colors.white,
                      fontSize: 22,
                      fontWeight: FontWeight.w700,
                      letterSpacing: -0.3,
                    ),
                  ),
                ),
                IconButton(
                  tooltip: 'Sign out',
                  color: Colors.white,
                  icon: const Icon(Icons.logout_rounded),
                  onPressed: () async {
                    await widget.native.signOut();
                    widget.onSignedOut();
                  },
                ),
              ],
            ),
            const SizedBox(height: 18),
            Padding(
              padding: const EdgeInsets.only(right: 12),
              child: Row(
                children: [
                  ProgressRing(value: done / 3, label: '$done/3'),
                  const SizedBox(width: 16),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        AnimatedSwitcher(
                          duration: const Duration(milliseconds: 300),
                          child: Text(
                            ready ? 'You are all set' : 'Set up Sayvox',
                            key: ValueKey(ready),
                            style: const TextStyle(
                              color: Colors.white,
                              fontSize: 19,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          'Signed in as ${widget.email}',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            color: Colors.white.withValues(alpha: 0.85),
                            fontSize: 13,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _step({
    required int number,
    required IconData icon,
    required String title,
    required String detail,
    required bool done,
    required String action,
    required VoidCallback? onTap,
    Widget? extra,
  }) => SoftCard(
    highlight: done ? success : null,
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            AnimatedSwitcher(
              duration: const Duration(milliseconds: 450),
              transitionBuilder: (child, a) => ScaleTransition(
                scale: CurvedAnimation(parent: a, curve: Curves.elasticOut),
                child: child,
              ),
              child: Container(
                key: ValueKey(done),
                width: 42,
                height: 42,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: done ? success : brand.withValues(alpha: 0.1),
                ),
                child: Icon(
                  done ? Icons.check_rounded : icon,
                  color: done ? Colors.white : brand,
                  size: 22,
                ),
              ),
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'STEP $number',
                    style: TextStyle(
                      fontSize: 11,
                      letterSpacing: 1.1,
                      fontWeight: FontWeight.w700,
                      color: done ? success : brand,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(title, style: Theme.of(context).textTheme.titleMedium),
                  const SizedBox(height: 4),
                  AnimatedSize(
                    duration: const Duration(milliseconds: 300),
                    curve: Curves.easeOutCubic,
                    alignment: Alignment.topLeft,
                    child: Text(
                      detail,
                      style: const TextStyle(
                        color: muted,
                        fontSize: 13.5,
                        height: 1.4,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
        AnimatedSize(
          duration: const Duration(milliseconds: 300),
          curve: Curves.easeOutCubic,
          child: done
              ? const SizedBox(width: double.infinity)
              : Padding(
                  padding: const EdgeInsets.only(top: 14, left: 56),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      FilledButton(
                        onPressed: onTap,
                        style: FilledButton.styleFrom(
                          minimumSize: const Size(0, 46),
                        ),
                        child: Text(action),
                      ),
                      ?extra,
                    ],
                  ),
                ),
        ),
      ],
    ),
  );

  Widget _greyedOutHelp() => Container(
    margin: const EdgeInsets.only(top: 12),
    padding: const EdgeInsets.fromLTRB(14, 12, 6, 12),
    decoration: BoxDecoration(
      color: const Color(0xFFFFF6E5),
      borderRadius: BorderRadius.circular(14),
    ),
    child: Row(
      children: [
        const Icon(Icons.lightbulb_outline_rounded, color: Color(0xFFB7791F)),
        const SizedBox(width: 10),
        const Expanded(
          child: Text.rich(
            TextSpan(
              children: [
                TextSpan(
                  text: 'Switch greyed out?\n',
                  style: TextStyle(fontWeight: FontWeight.w600),
                ),
                TextSpan(
                  text:
                      'Open App info, tap ⋮ at the top, tap "Allow restricted '
                      'settings", then tap Turn on again.',
                ),
              ],
            ),
            style: TextStyle(fontSize: 12.5, height: 1.4, color: ink),
          ),
        ),
        TextButton(
          onPressed: widget.native.openAppInfo,
          child: const Text('App info'),
        ),
      ],
    ),
  );

  Widget _readyCard(SetupStatus s) => Container(
    padding: const EdgeInsets.all(18),
    decoration: BoxDecoration(
      gradient: brandGradient,
      borderRadius: BorderRadius.circular(22),
      boxShadow: [
        BoxShadow(
          color: brand.withValues(alpha: 0.3),
          blurRadius: 24,
          offset: const Offset(0, 10),
        ),
      ],
    ),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const PulseMic(),
        const SizedBox(width: 14),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'Ready to dictate',
                style: TextStyle(
                  color: Colors.white,
                  fontSize: 17,
                  fontWeight: FontWeight.w700,
                ),
              ),
              const SizedBox(height: 6),
              Text(
                s.bubbleCanSwitch
                    ? 'The Sayvox bubble floats on your screen; drag it anywhere, '
                          'or drop it on ✕ to hide it. Tap a text box, then tap the '
                          'bubble: the Sayvox keyboard comes up. Tap its mic, speak, '
                          'tap again: your words are typed in. Tap the bubble again '
                          'for your usual keyboard.'
                    : 'Tap any text box. On the Sayvox keyboard, tap the mic, speak, '
                          'then tap it again: your words are typed in. ⌨ goes back to '
                          'your usual keyboard.',
                style: TextStyle(
                  color: Colors.white.withValues(alpha: 0.9),
                  fontSize: 13.5,
                  height: 1.45,
                ),
              ),
            ],
          ),
        ),
      ],
    ),
  );

  Widget _label(String text) => Padding(
    padding: const EdgeInsets.fromLTRB(4, 0, 4, 10),
    child: Text(
      text,
      style: const TextStyle(
        fontSize: 13,
        fontWeight: FontWeight.w700,
        letterSpacing: 0.4,
        color: muted,
      ),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final s = _status;
    final ready = _ready(s);
    return Scaffold(
      body: Stack(
        children: [
          NotificationListener<ScrollNotification>(
            onNotification: (n) {
              if (n.depth == 0) _scrolled.value = n.metrics.pixels > 8;
              return false;
            },
            child: ListView(
              padding: EdgeInsets.zero,
              children: [
                Entrance(child: _header(s)),
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 20, 16, 28),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      AnimatedSize(
                        duration: const Duration(milliseconds: 450),
                        curve: Curves.easeOutCubic,
                        child: AnimatedSwitcher(
                          duration: const Duration(milliseconds: 450),
                          transitionBuilder: (child, a) => FadeTransition(
                            opacity: a,
                            child: ScaleTransition(
                              scale: Tween(begin: 0.92, end: 1.0).animate(
                                CurvedAnimation(
                                  parent: a,
                                  curve: Curves.easeOutBack,
                                ),
                              ),
                              child: child,
                            ),
                          ),
                          child: ready
                              ? Padding(
                                  key: const ValueKey('ready'),
                                  padding: const EdgeInsets.only(bottom: 20),
                                  child: _readyCard(s),
                                )
                              : const SizedBox(
                                  key: ValueKey('notReady'),
                                  width: double.infinity,
                                ),
                        ),
                      ),
                      Entrance(order: 1, child: _label('SETUP')),
                      Entrance(
                        order: 2,
                        child: _step(
                          number: 1,
                          icon: Icons.mic_none_rounded,
                          title: 'Allow the microphone',
                          detail: s.mic
                              ? 'Allowed.'
                              : 'So Sayvox can hear you.',
                          done: s.mic,
                          action: 'Allow',
                          onTap: widget.native.requestMic,
                        ),
                      ),
                      const SizedBox(height: 12),
                      Entrance(
                        order: 3,
                        child: _step(
                          number: 2,
                          icon: Icons.keyboard_alt_outlined,
                          title: 'Turn on Sayvox keyboard',
                          detail: s.keyboardOn
                              ? 'Turned on.'
                              : 'Switch on "Sayvox keyboard", then tap OK on both messages. '
                                    'Android shows them for every keyboard; Sayvox only '
                                    'listens when you tap its mic.',
                          done: s.keyboardOn,
                          action: 'Turn on',
                          onTap: _openKeyboardSettings,
                        ),
                      ),
                      const SizedBox(height: 12),
                      Entrance(
                        order: 4,
                        child: s.bubbleCanSwitch
                            ? _step(
                                number: 3,
                                icon: Icons.bubble_chart_outlined,
                                title: 'Turn on floating Sayvox',
                                detail: s.bubbleOn
                                    ? 'Turned on.'
                                    : 'Tap "Floating Sayvox" (under Downloaded or Installed '
                                          'apps), switch it on and tap Allow. Sayvox does not '
                                          'read your screen; the bubble only switches '
                                          'keyboards.',
                                done: s.bubbleOn,
                                action: 'Turn on',
                                onTap: s.keyboardOn
                                    ? widget.native.openBubbleSettings
                                    : null,
                                extra: s.keyboardOn ? _greyedOutHelp() : null,
                              )
                            : _step(
                                number: 3,
                                icon: Icons.keyboard_rounded,
                                title: 'Choose Sayvox keyboard',
                                detail: s.keyboardChosen
                                    ? 'Chosen.'
                                    : 'Pick "Sayvox keyboard" in the list.',
                                done: s.keyboardChosen,
                                action: 'Choose',
                                onTap: s.keyboardOn
                                    ? widget.native.chooseKeyboard
                                    : null,
                              ),
                      ),
                      const SizedBox(height: 26),
                      Entrance(order: 5, child: _label('MODE')),
                      Entrance(
                        order: 6,
                        child: PillSwitch(
                          options: const {
                            'dictation': 'Dictation',
                            'prompt': 'Prompt',
                            'email': 'Email',
                          },
                          selected: _mode,
                          onChanged: (v) {
                            setState(() => _mode = v);
                            widget.native.setMode(v);
                          },
                        ),
                      ),
                      const SizedBox(height: 26),
                      Entrance(order: 7, child: _label('TRY IT HERE')),
                      Entrance(
                        order: 8,
                        child: SoftCard(
                          padding: const EdgeInsets.all(10),
                          child: TextField(
                            focusNode: _tryFocus,
                            minLines: 4,
                            maxLines: 8,
                            decoration: InputDecoration(
                              hintText: s.bubbleCanSwitch
                                  ? 'Tap here, tap the Sayvox bubble, then its mic, and speak.'
                                  : 'Tap here, then tap the Sayvox mic and speak.',
                            ),
                          ),
                        ),
                      ),
                      if (s.lastProblem != null) ...[
                        const SizedBox(height: 12),
                        SoftCard(
                          padding: const EdgeInsets.fromLTRB(16, 12, 6, 12),
                          child: Row(
                            children: [
                              const Icon(Icons.history_rounded, color: muted),
                              const SizedBox(width: 12),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    const Text(
                                      'Last tap of the mic',
                                      style: TextStyle(
                                        fontWeight: FontWeight.w600,
                                        fontSize: 13,
                                      ),
                                    ),
                                    const SizedBox(height: 2),
                                    SelectableText(
                                      s.lastProblem!,
                                      style: const TextStyle(
                                        color: muted,
                                        fontSize: 12.5,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                              IconButton(
                                tooltip: 'Refresh',
                                icon: const Icon(Icons.refresh_rounded),
                                onPressed: _refresh,
                              ),
                            ],
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
              ],
            ),
          ),
          // Once the page scrolls, a strip behind the status bar keeps the
          // clock and icons readable over the cards below.
          Positioned(
            top: 0,
            left: 0,
            right: 0,
            height: MediaQuery.paddingOf(context).top,
            child: IgnorePointer(
              child: ValueListenableBuilder<bool>(
                valueListenable: _scrolled,
                builder: (context, on, _) => AnimatedOpacity(
                  opacity: on ? 1 : 0,
                  duration: const Duration(milliseconds: 200),
                  child: const DecoratedBox(
                    decoration: BoxDecoration(
                      gradient: LinearGradient(colors: [brandDeep, brand]),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
