import 'dart:async';

import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';

import 'auth.dart';
import 'native.dart';

/// Sayvox for Android: sign in, allow the microphone, turn on and choose the Sayvox
/// keyboard. Its mic (SayvoxKeyboard.kt) does the dictation, in any app.
void main() => runApp(const SayvoxApp());

const brand = Color(0xFF6D4AFF);

class SayvoxApp extends StatelessWidget {
  const SayvoxApp({super.key, this.native = const SayvoxNative()});

  final SayvoxNative native;

  @override
  Widget build(BuildContext context) => MaterialApp(
    title: 'Sayvox',
    theme: ThemeData(colorSchemeSeed: brand, useMaterial3: true),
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
    if (_loading) {
      return const Scaffold(body: Center(child: CircularProgressIndicator()));
    }
    final email = _email;
    if (email == null) {
      return SignInScreen(
        native: widget.native,
        config: _config!,
        onSignedIn: (e) => setState(() => _email = e),
      );
    }
    return HomeScreen(
      native: widget.native,
      email: email,
      onSignedOut: () => setState(() => _email = null),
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
  Widget build(BuildContext context) => Scaffold(
    body: SafeArea(
      child: ListView(
        padding: const EdgeInsets.all(24),
        children: [
          const SizedBox(height: 24),
          Center(child: Image.asset('assets/logo.png', width: 72, height: 72)),
          const SizedBox(height: 16),
          Text(
            'Sign in to Sayvox',
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.headlineSmall,
          ),
          const SizedBox(height: 8),
          const Text(
            'Use the same account as Sayvox on the web and on Windows.',
            textAlign: TextAlign.center,
          ),
          const SizedBox(height: 24),
          AutofillGroup(
            child: Column(
              children: [
                TextField(
                  controller: _email,
                  keyboardType: TextInputType.emailAddress,
                  autofillHints: const [AutofillHints.email],
                  decoration: const InputDecoration(
                    labelText: 'Email',
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _password,
                  obscureText: !_show,
                  autofillHints: const [AutofillHints.password],
                  onSubmitted: (_) => _busy ? null : _signIn(),
                  decoration: const InputDecoration(
                    labelText: 'Password',
                    border: OutlineInputBorder(),
                  ),
                ),
              ],
            ),
          ),
          CheckboxListTile(
            value: _show,
            onChanged: (v) => setState(() => _show = v ?? false),
            title: const Text('Show password'),
            contentPadding: EdgeInsets.zero,
            controlAffinity: ListTileControlAffinity.leading,
          ),
          FilledButton(
            onPressed: _busy ? null : _signIn,
            child: const Text('Sign in'),
          ),
          TextButton(
            onPressed: _busy ? null : _reset,
            child: const Text('Forgot password?'),
          ),
          TextButton(
            onPressed: () =>
                widget.native.openUrl('${widget.config.webOrigin}/signin'),
            child: const Text(
              'No account yet? Create one on the Sayvox website',
            ),
          ),
          if (_status.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text(
                _status,
                textAlign: TextAlign.center,
                style: TextStyle(
                  color: _error ? Theme.of(context).colorScheme.error : null,
                ),
              ),
            ),
        ],
      ),
    ),
  );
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
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  // Back from Android Settings: show what was turned on.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _refresh();
  }

  bool _ready(SetupStatus s) =>
      s.mic &&
      s.keyboardOn &&
      (s.bubbleCanSwitch ? s.bubbleOn : s.keyboardChosen);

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

  Widget _step(
    int number,
    String title,
    String detail,
    bool done,
    String action,
    VoidCallback? onTap,
  ) => ListTile(
    leading: done
        ? const Icon(Icons.check_circle, color: Colors.green)
        : CircleAvatar(radius: 12, child: Text('$number')),
    title: Text(title),
    subtitle: Text(detail),
    trailing: done ? null : FilledButton(onPressed: onTap, child: Text(action)),
  );

  @override
  Widget build(BuildContext context) {
    final s = _status;
    return Scaffold(
      appBar: AppBar(
        title: const Text('Sayvox'),
        actions: [
          TextButton(
            onPressed: () async {
              await widget.native.signOut();
              widget.onSignedOut();
            },
            child: const Text('Sign out'),
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.symmetric(vertical: 8),
        children: [
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            child: Text('Signed in as ${widget.email}'),
          ),
          const SizedBox(height: 8),
          _step(
            1,
            'Allow the microphone',
            'So Sayvox can hear you.',
            s.mic,
            'Allow',
            widget.native.requestMic,
          ),
          _step(
            2,
            'Turn on Sayvox keyboard',
            s.keyboardOn
                ? 'Turned on.'
                : 'Switch on "Sayvox keyboard", then tap OK on both messages. Android '
                      'shows them for every keyboard; Sayvox only listens when you tap its mic.',
            s.keyboardOn,
            'Turn on',
            _openKeyboardSettings,
          ),
          if (s.bubbleCanSwitch) ...[
            _step(
              3,
              'Turn on floating Sayvox',
              s.bubbleOn
                  ? 'Turned on.'
                  : 'Tap "Floating Sayvox" (under Downloaded or Installed apps), switch it on and '
                        'tap Allow. Sayvox does not read your screen; the bubble only '
                        'switches keyboards.',
              s.bubbleOn,
              'Turn on',
              s.keyboardOn ? widget.native.openBubbleSettings : null,
            ),
            if (s.keyboardOn && !s.bubbleOn)
              ListTile(
                dense: true,
                title: const Text('Switch greyed out?'),
                subtitle: const Text(
                  'Open App info, tap ⋮ at the top, tap "Allow restricted settings", '
                  'then tap Turn on again.',
                ),
                trailing: TextButton(
                  onPressed: widget.native.openAppInfo,
                  child: const Text('App info'),
                ),
              ),
          ] else
            _step(
              3,
              'Choose Sayvox keyboard',
              s.keyboardChosen
                  ? 'Chosen.'
                  : 'Pick "Sayvox keyboard" in the list.',
              s.keyboardChosen,
              'Choose',
              s.keyboardOn ? widget.native.chooseKeyboard : null,
            ),
          if (_ready(s))
            ListTile(
              leading: const Icon(Icons.mic),
              title: const Text('Ready'),
              subtitle: Text(
                s.bubbleCanSwitch
                    ? 'The Sayvox bubble floats on your screen; drag it anywhere. Tap '
                          'a text box, then tap the bubble: the Sayvox keyboard comes up. '
                          'Tap its mic, speak, tap again: your words are typed in. Tap the '
                          'bubble again for your usual keyboard.'
                    : 'Tap any text box. On the Sayvox keyboard, tap the mic, speak, '
                          'then tap it again: your words are typed in. ⌨ goes back to '
                          'your usual keyboard.',
              ),
            ),
          const Divider(),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
            child: SegmentedButton<String>(
              segments: const [
                ButtonSegment(value: 'dictation', label: Text('Dictation')),
                ButtonSegment(value: 'prompt', label: Text('Prompt')),
                ButtonSegment(value: 'email', label: Text('Email')),
              ],
              selected: {_mode},
              onSelectionChanged: (v) {
                setState(() => _mode = v.first);
                widget.native.setMode(v.first);
              },
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
            child: TextField(
              focusNode: _tryFocus,
              minLines: 3,
              maxLines: 6,
              decoration: InputDecoration(
                labelText: 'Try it here',
                hintText: s.bubbleCanSwitch
                    ? 'Tap here, tap the Sayvox bubble, then its mic, and speak.'
                    : 'Tap here, then tap the Sayvox mic and speak.',
                border: const OutlineInputBorder(),
              ),
            ),
          ),
          if (s.lastProblem != null)
            ListTile(
              dense: true,
              title: const Text('Last tap of the mic'),
              subtitle: SelectableText(s.lastProblem!),
              trailing: IconButton(
                tooltip: 'Refresh',
                icon: const Icon(Icons.refresh),
                onPressed: _refresh,
              ),
            ),
          const SizedBox(height: 24),
        ],
      ),
    );
  }
}
