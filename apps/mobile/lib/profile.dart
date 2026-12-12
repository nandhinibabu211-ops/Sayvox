import 'package:material_ui/material_ui.dart';

import 'native.dart';
import 'ui.dart';

/// Profile (from the badge at the top right of the home screen): who is signed in,
/// Privacy Policy, Terms & Conditions, Support, the app version, and Sign out.
class ProfileScreen extends StatefulWidget {
  const ProfileScreen({
    super.key,
    required this.native,
    required this.email,
    required this.onSignedOut,
  });

  final SayvoxNative native;
  final String email;
  final VoidCallback onSignedOut;

  @override
  State<ProfileScreen> createState() => _ProfileScreenState();
}

/// Slides a page in from the right with a fade.
Route<T> profileRoute<T>(Widget page) => PageRouteBuilder<T>(
  transitionDuration: const Duration(milliseconds: 380),
  reverseTransitionDuration: const Duration(milliseconds: 300),
  pageBuilder: (context, a, b) => page,
  transitionsBuilder: (context, a, b, child) {
    final curve = CurvedAnimation(
      parent: a,
      curve: Curves.easeOutCubic,
      reverseCurve: Curves.easeInCubic,
    );
    return FadeTransition(
      opacity: curve,
      child: SlideTransition(
        position: Tween(
          begin: const Offset(0.12, 0),
          end: Offset.zero,
        ).animate(curve),
        child: child,
      ),
    );
  },
);

class _ProfileScreenState extends State<ProfileScreen> {
  AppConfig? _config;
  bool _signingOut = false;

  @override
  void initState() {
    super.initState();
    widget.native.config().then((c) {
      if (mounted) setState(() => _config = c);
    });
  }

  void _openPage(String path) {
    final origin = _config?.webOrigin ?? '';
    if (origin.isEmpty) return;
    widget.native.openUrl('$origin/$path');
  }

  Future<void> _signOut() async {
    setState(() => _signingOut = true);
    await widget.native.signOut();
    if (!mounted) return;
    Navigator.of(context).popUntil((r) => r.isFirst);
    widget.onSignedOut();
  }

  @override
  Widget build(BuildContext context) {
    final version = _config?.version ?? '';
    return Scaffold(
      body: ListView(
        padding: EdgeInsets.zero,
        children: [
          _header(context),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 22, 16, 28),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Entrance(order: 1, child: _label('LEGAL')),
                Entrance(
                  order: 2,
                  child: SoftCard(
                    padding: EdgeInsets.zero,
                    child: Column(
                      children: [
                        _row(
                          icon: Icons.shield_outlined,
                          title: 'Privacy Policy',
                          subtitle: 'What Sayvox sends, keeps and deletes',
                          trailing: Icons.open_in_new_rounded,
                          onTap: () => _openPage('privacy.html'),
                        ),
                        const Divider(height: 1, indent: 64),
                        _row(
                          icon: Icons.description_outlined,
                          title: 'Terms & Conditions',
                          subtitle: 'Plans, limits and your account',
                          trailing: Icons.open_in_new_rounded,
                          onTap: () => _openPage('terms.html'),
                        ),
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: 24),
                Entrance(order: 3, child: _label('HELP')),
                Entrance(
                  order: 4,
                  child: SoftCard(
                    padding: EdgeInsets.zero,
                    child: _row(
                      icon: Icons.support_agent_rounded,
                      title: 'Support',
                      subtitle: 'Report a problem or suggest a feature',
                      onTap: () => Navigator.of(context).push(
                        profileRoute(
                          SupportScreen(
                            native: widget.native,
                            onSignedOut: widget.onSignedOut,
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 24),
                Entrance(order: 5, child: _label('APP')),
                Entrance(
                  order: 6,
                  child: SoftCard(
                    padding: EdgeInsets.zero,
                    child: _row(
                      icon: Icons.info_outline_rounded,
                      title: 'Version',
                      subtitle: version.isEmpty ? '…' : 'Sayvox $version',
                    ),
                  ),
                ),
                const SizedBox(height: 32),
                Entrance(
                  order: 7,
                  child: SizedBox(
                    height: 52,
                    child: OutlinedButton.icon(
                      style: OutlinedButton.styleFrom(
                        foregroundColor: const Color(0xFFD93A4A),
                        side: const BorderSide(color: Color(0xFFF2C4C9)),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(16),
                        ),
                      ),
                      icon: _signingOut
                          ? const SizedBox(
                              width: 18,
                              height: 18,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            )
                          : const Icon(Icons.logout_rounded),
                      label: const Text(
                        'Sign out',
                        style: TextStyle(fontWeight: FontWeight.w600),
                      ),
                      onPressed: _signingOut ? null : _signOut,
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

  Widget _header(BuildContext context) => Container(
    padding: const EdgeInsets.fromLTRB(8, 4, 8, 28),
    decoration: const BoxDecoration(
      gradient: brandGradient,
      borderRadius: BorderRadius.vertical(bottom: Radius.circular(30)),
    ),
    child: SafeArea(
      bottom: false,
      child: Column(
        children: [
          Row(
            children: [
              IconButton(
                tooltip: 'Back',
                color: Colors.white,
                icon: const Icon(Icons.arrow_back_rounded),
                onPressed: () => Navigator.of(context).maybePop(),
              ),
              const Text(
                'Profile',
                style: TextStyle(
                  color: Colors.white,
                  fontSize: 20,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Entrance(child: Avatar(email: widget.email, size: 84)),
          const SizedBox(height: 14),
          Entrance(
            order: 1,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: Text(
                widget.email,
                textAlign: TextAlign.center,
                style: const TextStyle(
                  color: Colors.white,
                  fontSize: 18,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
          ),
          const SizedBox(height: 4),
          Entrance(
            order: 1,
            child: Text(
              'Signed in to Sayvox',
              style: TextStyle(color: Colors.white.withValues(alpha: 0.85)),
            ),
          ),
        ],
      ),
    ),
  );
}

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

Widget _row({
  required IconData icon,
  required String title,
  required String subtitle,
  IconData trailing = Icons.chevron_right_rounded,
  VoidCallback? onTap,
}) => InkWell(
  onTap: onTap,
  borderRadius: BorderRadius.circular(20),
  child: Padding(
    padding: const EdgeInsets.fromLTRB(16, 14, 12, 14),
    child: Row(
      children: [
        Container(
          width: 36,
          height: 36,
          decoration: BoxDecoration(
            color: brand.withValues(alpha: 0.1),
            borderRadius: BorderRadius.circular(11),
          ),
          child: Icon(icon, color: brand, size: 20),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                title,
                style: const TextStyle(
                  fontSize: 15.5,
                  fontWeight: FontWeight.w600,
                  color: ink,
                ),
              ),
              const SizedBox(height: 2),
              Text(
                subtitle,
                style: const TextStyle(fontSize: 13, color: muted),
              ),
            ],
          ),
        ),
        if (onTap != null) Icon(trailing, color: muted, size: 20),
      ],
    ),
  ),
);

/// Support: a problem report or a feature idea, sent to the Sayvox team (admin page).
/// Shows exactly what gets attached; never attaches anything dictated.
class SupportScreen extends StatefulWidget {
  const SupportScreen({
    super.key,
    required this.native,
    required this.onSignedOut,
  });

  final SayvoxNative native;
  final VoidCallback onSignedOut;

  @override
  State<SupportScreen> createState() => _SupportScreenState();
}

/// Longest message the server accepts (apps/api support module).
const supportMessageMax = 2000;

class _SupportScreenState extends State<SupportScreen> {
  final _message = TextEditingController();
  String _type = 'problem';
  bool _includeProblem = true;
  SupportDetails? _details;
  bool _busy = false;
  bool _sent = false;
  String _error = '';

  @override
  void initState() {
    super.initState();
    _message.addListener(() => setState(() {}));
    widget.native.supportDetails().then((d) {
      if (mounted) setState(() => _details = d);
    });
  }

  @override
  void dispose() {
    _message.dispose();
    super.dispose();
  }

  bool get _canSend => _message.text.trim().isNotEmpty && !_busy;

  Future<void> _send() async {
    FocusScope.of(context).unfocus();
    setState(() {
      _busy = true;
      _error = '';
    });
    try {
      await widget.native.sendSupport(
        type: _type,
        message: _message.text.trim(),
        includeProblem: _includeProblem,
      );
      if (mounted) setState(() => _sent = true);
    } on SupportFailure catch (e) {
      if (!mounted) return;
      if (e.code == 'signedOut') {
        Navigator.of(context).popUntil((r) => r.isFirst);
        widget.onSignedOut();
        return;
      }
      setState(() => _error = supportErrorMessage(e.code));
    } catch (_) {
      if (mounted) setState(() => _error = supportErrorMessage('failed'));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        backgroundColor: canvas,
        surfaceTintColor: Colors.transparent,
        title: const Text(
          'Support',
          style: TextStyle(fontWeight: FontWeight.w700, color: ink),
        ),
      ),
      body: AnimatedSwitcher(
        duration: const Duration(milliseconds: 450),
        switchInCurve: Curves.easeOutBack,
        transitionBuilder: (child, a) => FadeTransition(
          opacity: a,
          child: ScaleTransition(
            scale: Tween(begin: 0.94, end: 1.0).animate(a),
            child: child,
          ),
        ),
        child: _sent ? _thanks() : _form(),
      ),
    );
  }

  Widget _form() {
    final details = _details;
    final problem = _type == 'problem';
    final lastProblem = details?.lastProblem;
    return ListView(
      key: const ValueKey('form'),
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 28),
      children: [
        Entrance(child: _label('WHAT IS IT ABOUT?')),
        Entrance(
          order: 1,
          child: PillSwitch(
            options: const {'problem': 'Problem', 'feature': 'Feature idea'},
            selected: _type,
            onChanged: (v) => setState(() => _type = v),
          ),
        ),
        const SizedBox(height: 22),
        Entrance(order: 2, child: _label('YOUR MESSAGE')),
        Entrance(
          order: 3,
          child: SoftCard(
            padding: const EdgeInsets.all(10),
            child: TextField(
              controller: _message,
              minLines: 5,
              maxLines: 10,
              maxLength: supportMessageMax,
              textCapitalization: TextCapitalization.sentences,
              decoration: InputDecoration(
                hintText: problem
                    ? 'What went wrong? What were you doing when it happened?'
                    : 'What would make Sayvox better for you?',
              ),
            ),
          ),
        ),
        const SizedBox(height: 22),
        Entrance(order: 4, child: _label('SENT WITH YOUR MESSAGE')),
        Entrance(
          order: 5,
          child: SoftCard(
            child: details == null
                ? const Center(
                    child: Padding(
                      padding: EdgeInsets.all(8),
                      child: CircularProgressIndicator(strokeWidth: 2.5),
                    ),
                  )
                : Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      _detail('Your email', 'From your Sayvox sign-in'),
                      _detail('App version', 'Sayvox ${details.appVersion}'),
                      _detail('Android version', details.osVersion),
                      _detail('Phone model', details.device),
                      AnimatedSize(
                        duration: const Duration(milliseconds: 250),
                        curve: Curves.easeOutCubic,
                        child: problem && lastProblem != null
                            ? Row(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Expanded(
                                    child: _detail(
                                      'Last problem in the app',
                                      lastProblem,
                                      off: !_includeProblem,
                                    ),
                                  ),
                                  Switch(
                                    value: _includeProblem,
                                    onChanged: (v) =>
                                        setState(() => _includeProblem = v),
                                  ),
                                ],
                              )
                            : const SizedBox(width: double.infinity),
                      ),
                      const SizedBox(height: 4),
                      const Text(
                        'Nothing you dictated is ever sent.',
                        style: TextStyle(
                          fontSize: 12.5,
                          color: success,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ],
                  ),
          ),
        ),
        const SizedBox(height: 22),
        Entrance(
          order: 6,
          child: GradientButton(
            onPressed: _canSend ? _send : null,
            busy: _busy,
            label: _error.isEmpty ? 'Send' : 'Try again',
          ),
        ),
        const SizedBox(height: 12),
        StatusBanner(text: _error, error: true),
      ],
    );
  }

  Widget _detail(String name, String value, {bool off = false}) => Padding(
    padding: const EdgeInsets.only(bottom: 10),
    child: AnimatedOpacity(
      opacity: off ? 0.4 : 1,
      duration: const Duration(milliseconds: 200),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            name,
            style: const TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w600,
              color: muted,
            ),
          ),
          const SizedBox(height: 2),
          Text(
            value,
            style: TextStyle(
              fontSize: 14,
              color: ink,
              decoration: off ? TextDecoration.lineThrough : null,
            ),
          ),
        ],
      ),
    ),
  );

  Widget _thanks() => Center(
    key: const ValueKey('thanks'),
    child: Padding(
      padding: const EdgeInsets.all(32),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          TweenAnimationBuilder<double>(
            tween: Tween(begin: 0, end: 1),
            duration: const Duration(milliseconds: 700),
            curve: Curves.elasticOut,
            builder: (context, v, child) =>
                Transform.scale(scale: v, child: child),
            child: Container(
              width: 96,
              height: 96,
              decoration: BoxDecoration(
                color: success,
                shape: BoxShape.circle,
                boxShadow: [
                  BoxShadow(
                    color: success.withValues(alpha: 0.35),
                    blurRadius: 24,
                    offset: const Offset(0, 10),
                  ),
                ],
              ),
              child: const Icon(
                Icons.check_rounded,
                color: Colors.white,
                size: 52,
              ),
            ),
          ),
          const SizedBox(height: 24),
          const Entrance(
            order: 1,
            child: Text(
              'Thank you!',
              style: TextStyle(
                fontSize: 24,
                fontWeight: FontWeight.w800,
                color: ink,
              ),
            ),
          ),
          const SizedBox(height: 8),
          Entrance(
            order: 2,
            child: Text(
              _type == 'problem'
                  ? 'Your report reached the Sayvox team. We will look into it.'
                  : 'Your idea reached the Sayvox team. Thanks for helping us improve.',
              textAlign: TextAlign.center,
              style: const TextStyle(fontSize: 15, color: muted, height: 1.45),
            ),
          ),
          const SizedBox(height: 28),
          Entrance(
            order: 3,
            child: SizedBox(
              width: 200,
              child: GradientButton(
                onPressed: () => Navigator.of(context).maybePop(),
                label: 'Done',
              ),
            ),
          ),
        ],
      ),
    ),
  );
}

/// The Support screen's words for a failed send.
String supportErrorMessage(String code) => switch (code) {
  'offline' =>
    "Couldn't reach Sayvox. Check your internet connection and try again.",
  'rateLimited' => "You've sent several messages already. Try again later.",
  _ => 'Something went wrong sending your message. Try again in a moment.',
};

/// A round badge with the first letter of the email.
class Avatar extends StatelessWidget {
  const Avatar({super.key, required this.email, required this.size});

  final String email;
  final double size;

  @override
  Widget build(BuildContext context) => Container(
    width: size,
    height: size,
    alignment: Alignment.center,
    decoration: BoxDecoration(
      shape: BoxShape.circle,
      gradient: const LinearGradient(
        begin: Alignment.topLeft,
        end: Alignment.bottomRight,
        colors: [brandPink, brandDeep],
      ),
      border: Border.all(
        color: Colors.white.withValues(alpha: 0.7),
        width: size > 50 ? 3 : 2,
      ),
      boxShadow: [
        BoxShadow(
          color: brandDeep.withValues(alpha: 0.3),
          blurRadius: size / 4,
          offset: Offset(0, size / 12),
        ),
      ],
    ),
    child: Text(
      email.isEmpty ? '?' : email[0].toUpperCase(),
      style: TextStyle(
        color: Colors.white,
        fontSize: size * 0.42,
        fontWeight: FontWeight.w700,
      ),
    ),
  );
}
