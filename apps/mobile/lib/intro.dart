import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import 'ui.dart';

/// The intro about Sayvox, shown once on first open: three swipeable pages, each
/// with a small looping animation, then "Get started".
class IntroScreen extends StatefulWidget {
  const IntroScreen({super.key, required this.onDone});

  final VoidCallback onDone;

  @override
  State<IntroScreen> createState() => _IntroScreenState();
}

class _Page {
  const _Page(this.title, this.body, this.art);
  final String title;
  final String body;
  final Widget art;
}

const _pages = [
  _Page(
    'Speak. Sayvox types.',
    'Talk naturally and your words appear as text. No more slow typing on a small keyboard.',
    _VoiceToText(),
  ),
  _Page(
    'Works in every app',
    'The Sayvox bubble floats over any app. Tap a text box, tap the bubble, speak: chats, emails, notes, anywhere.',
    _AnyApp(),
  ),
  _Page(
    'Three modes',
    'Dictation types what you say. Prompt and Email rewrite it with AI into a clear prompt or a ready-to-send email.',
    _Modes(),
  ),
];

class _IntroScreenState extends State<IntroScreen>
    with SingleTickerProviderStateMixin {
  final _pager = PageController();
  late final AnimationController _drift = AnimationController(
    vsync: this,
    duration: const Duration(seconds: 9),
  )..repeat();
  int _index = 0;

  bool get _last => _index == _pages.length - 1;

  void _next() {
    if (_last) {
      widget.onDone();
    } else {
      _pager.nextPage(
        duration: const Duration(milliseconds: 520),
        curve: Curves.easeOutCubic,
      );
    }
  }

  @override
  void dispose() {
    _pager.dispose();
    _drift.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return Scaffold(
      body: Stack(
        children: [
          // Two soft glows that slowly drift behind everything.
          Positioned.fill(
            child: RepaintBoundary(
              child: AnimatedBuilder(
                animation: _drift,
                builder: (context, _) {
                  final t = _drift.value * 2 * math.pi;
                  return CustomPaint(painter: _GlowPainter(t));
                },
              ),
            ),
          ),
          SafeArea(
            child: Column(
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(20, 8, 8, 0),
                  child: Row(
                    children: [
                      Image.asset('assets/logo.png', width: 30, height: 30),
                      const SizedBox(width: 10),
                      Text(
                        'Sayvox',
                        style: text.titleMedium?.copyWith(
                          fontWeight: FontWeight.w800,
                          color: ink,
                        ),
                      ),
                      const Spacer(),
                      AnimatedOpacity(
                        opacity: _last ? 0 : 1,
                        duration: const Duration(milliseconds: 250),
                        child: TextButton(
                          onPressed: _last ? null : widget.onDone,
                          child: const Text('Skip'),
                        ),
                      ),
                    ],
                  ),
                ),
                Expanded(
                  child: PageView.builder(
                    controller: _pager,
                    itemCount: _pages.length,
                    onPageChanged: (i) => setState(() => _index = i),
                    itemBuilder: (context, i) => AnimatedBuilder(
                      animation: _pager,
                      builder: (context, child) {
                        final page =
                            _pager.hasClients && _pager.position.haveDimensions
                            ? _pager.page ?? 0
                            : 0.0;
                        return _PageBody(page: _pages[i], delta: i - page);
                      },
                    ),
                  ),
                ),
                _Dots(count: _pages.length, index: _index),
                Padding(
                  padding: const EdgeInsets.fromLTRB(24, 24, 24, 20),
                  child: GradientButton(
                    onPressed: _next,
                    label: _last ? 'Get started' : 'Next',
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

/// One page. [delta] is how far it is from the centre (0 = in view): the art and
/// the words slide at different speeds and fade as the page leaves.
class _PageBody extends StatelessWidget {
  const _PageBody({required this.page, required this.delta});

  final _Page page;
  final double delta;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final fade = (1 - delta.abs()).clamp(0.0, 1.0);
    return LayoutBuilder(
      builder: (context, box) => Padding(
        padding: const EdgeInsets.symmetric(horizontal: 28),
        child: Column(
          children: [
            Expanded(
              child: Transform.translate(
                offset: Offset(delta * box.maxWidth * 0.35, 0),
                child: Transform.scale(
                  scale: 0.85 + 0.15 * fade,
                  child: Opacity(
                    opacity: fade,
                    child: Center(child: page.art),
                  ),
                ),
              ),
            ),
            Transform.translate(
              offset: Offset(delta * box.maxWidth * 0.6, 0),
              child: Opacity(
                opacity: fade,
                child: Column(
                  children: [
                    Text(
                      page.title,
                      textAlign: TextAlign.center,
                      style: text.headlineSmall?.copyWith(
                        fontWeight: FontWeight.w800,
                        color: ink,
                        letterSpacing: -0.3,
                      ),
                    ),
                    const SizedBox(height: 12),
                    Text(
                      page.body,
                      textAlign: TextAlign.center,
                      style: text.bodyLarge?.copyWith(
                        color: muted,
                        height: 1.45,
                      ),
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 8),
          ],
        ),
      ),
    );
  }
}

class _Dots extends StatelessWidget {
  const _Dots({required this.count, required this.index});
  final int count;
  final int index;

  @override
  Widget build(BuildContext context) => Row(
    mainAxisAlignment: MainAxisAlignment.center,
    children: [
      for (var i = 0; i < count; i++)
        AnimatedContainer(
          duration: const Duration(milliseconds: 350),
          curve: Curves.easeOutCubic,
          margin: const EdgeInsets.symmetric(horizontal: 4),
          width: i == index ? 26 : 8,
          height: 8,
          decoration: BoxDecoration(
            gradient: i == index ? brandGradient : null,
            color: i == index ? null : brand.withValues(alpha: 0.18),
            borderRadius: BorderRadius.circular(4),
          ),
        ),
    ],
  );
}

class _GlowPainter extends CustomPainter {
  _GlowPainter(this.t);
  final double t;

  @override
  void paint(Canvas paper, Size size) {
    paper.drawRect(Offset.zero & size, Paint()..color = canvas);
    void glow(Offset c, double r, Color color) => paper.drawCircle(
      c,
      r,
      Paint()
        ..shader = RadialGradient(colors: [color, color.withValues(alpha: 0)])
            .createShader(Rect.fromCircle(center: c, radius: r)),
    );
    final w = size.width, h = size.height;
    glow(
      Offset(w * (0.2 + 0.08 * math.sin(t)), h * (0.22 + 0.05 * math.cos(t))),
      w * 0.75,
      brand.withValues(alpha: 0.16),
    );
    glow(
      Offset(w * (0.85 + 0.06 * math.cos(t)), h * (0.55 + 0.06 * math.sin(t))),
      w * 0.65,
      brandPink.withValues(alpha: 0.13),
    );
  }

  @override
  bool shouldRepaint(_GlowPainter old) => old.t != t;
}

/// A looping controller for the art on each page.
mixin _Loop<T extends StatefulWidget>
    on State<T>, SingleTickerProviderStateMixin<T> {
  Duration get period;
  late final AnimationController loop = AnimationController(
    vsync: this,
    duration: period,
  )..repeat();

  @override
  void dispose() {
    loop.dispose();
    super.dispose();
  }
}

/// The mic with live sound bars; under it, a message types itself out.
class _VoiceToText extends StatefulWidget {
  const _VoiceToText();
  @override
  State<_VoiceToText> createState() => _VoiceToTextState();
}

class _VoiceToTextState extends State<_VoiceToText>
    with SingleTickerProviderStateMixin, _Loop {
  static const _line = 'Running 10 minutes late, see you soon!';

  @override
  Duration get period => const Duration(milliseconds: 4200);

  @override
  Widget build(BuildContext context) => RepaintBoundary(
    child: AnimatedBuilder(
      animation: loop,
      builder: (context, _) {
        final v = loop.value;
        // Typing runs from 15% to 75% of the loop, then the line rests.
        final typed = ((v - 0.15) / 0.6).clamp(0.0, 1.0);
        final shown = _line.substring(0, (typed * _line.length).round());
        final listening = v < 0.8;
        return Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Stack(
              alignment: Alignment.center,
              children: [
                for (final k in [0.0, 0.5])
                  _Ring(progress: (v * 2 + k) % 1, size: 150),
                Container(
                  width: 96,
                  height: 96,
                  decoration: BoxDecoration(
                    gradient: brandGradient,
                    shape: BoxShape.circle,
                    boxShadow: [
                      BoxShadow(
                        color: brand.withValues(alpha: 0.4),
                        blurRadius: 24,
                        offset: const Offset(0, 10),
                      ),
                    ],
                  ),
                  child: const Icon(
                    Icons.mic_rounded,
                    color: Colors.white,
                    size: 44,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 18),
            SizedBox(
              height: 34,
              child: Row(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.center,
                children: [
                  for (var i = 0; i < 9; i++)
                    Container(
                      margin: const EdgeInsets.symmetric(horizontal: 2.5),
                      width: 5,
                      height: listening
                          ? 8 +
                                24 *
                                    (0.5 +
                                            0.5 *
                                                math.sin(
                                                  v * 2 * math.pi * 6 + i * 0.9,
                                                ))
                                        .abs() *
                                    (1 - (i - 4).abs() / 6)
                          : 6,
                      decoration: BoxDecoration(
                        gradient: brandGradient,
                        borderRadius: BorderRadius.circular(3),
                      ),
                    ),
                ],
              ),
            ),
            const SizedBox(height: 18),
            Container(
              width: 270,
              padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: const BorderRadius.only(
                  topLeft: Radius.circular(18),
                  topRight: Radius.circular(18),
                  bottomLeft: Radius.circular(18),
                  bottomRight: Radius.circular(4),
                ),
                boxShadow: [
                  BoxShadow(
                    color: ink.withValues(alpha: 0.08),
                    blurRadius: 20,
                    offset: const Offset(0, 8),
                  ),
                ],
              ),
              child: Text.rich(
                TextSpan(
                  children: [
                    TextSpan(text: shown),
                    TextSpan(
                      text: '|',
                      style: TextStyle(
                        color: brand.withValues(
                          alpha: (v * 8).floor().isEven ? 1 : 0,
                        ),
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ],
                ),
                style: const TextStyle(fontSize: 15, color: ink, height: 1.4),
                maxLines: 2,
              ),
            ),
          ],
        );
      },
    ),
  );
}

class _Ring extends StatelessWidget {
  const _Ring({required this.progress, required this.size});
  final double progress;
  final double size;

  @override
  Widget build(BuildContext context) => Transform.scale(
    scale: 0.65 + 0.5 * progress,
    child: Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        border: Border.all(
          color: brand.withValues(alpha: 0.35 * (1 - progress)),
          width: 2,
        ),
      ),
    ),
  );
}

/// A little phone with a chat open; the Sayvox bubble floats beside it, gets a
/// tap, and the reply box fills in.
class _AnyApp extends StatefulWidget {
  const _AnyApp();
  @override
  State<_AnyApp> createState() => _AnyAppState();
}

class _AnyAppState extends State<_AnyApp>
    with SingleTickerProviderStateMixin, _Loop {
  @override
  Duration get period => const Duration(milliseconds: 3600);

  @override
  Widget build(BuildContext context) => RepaintBoundary(
    child: AnimatedBuilder(
      animation: loop,
      builder: (context, _) {
        final v = loop.value;
        final bob = math.sin(v * 2 * math.pi) * 6;
        // A tap at 30%: the bubble dips and a ripple spreads.
        final tap = ((v - 0.3) / 0.25).clamp(0.0, 1.0);
        final pressed = v > 0.3 && v < 0.36;
        final fill = ((v - 0.4) / 0.35).clamp(0.0, 1.0);
        return SizedBox(
          width: 280,
          height: 300,
          child: Stack(
            clipBehavior: Clip.none,
            children: [
              Positioned(
                left: 30,
                top: 0,
                child: Container(
                  width: 190,
                  height: 300,
                  padding: const EdgeInsets.all(8),
                  decoration: BoxDecoration(
                    color: ink,
                    borderRadius: BorderRadius.circular(30),
                    boxShadow: [
                      BoxShadow(
                        color: ink.withValues(alpha: 0.25),
                        blurRadius: 30,
                        offset: const Offset(0, 14),
                      ),
                    ],
                  ),
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(23),
                    child: ColoredBox(
                      color: const Color(0xFFF3F1FA),
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(10, 16, 10, 10),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            _chat(left: true, width: 110),
                            _chat(left: false, width: 90),
                            _chat(left: true, width: 125),
                            const Spacer(),
                            Container(
                              height: 34,
                              padding: const EdgeInsets.symmetric(
                                horizontal: 10,
                              ),
                              decoration: BoxDecoration(
                                color: Colors.white,
                                borderRadius: BorderRadius.circular(17),
                                border: Border.all(
                                  color: brand.withValues(
                                    alpha: fill > 0 ? 0.6 : 0.15,
                                  ),
                                ),
                              ),
                              alignment: Alignment.centerLeft,
                              child: FractionallySizedBox(
                                widthFactor: 0.15 + 0.7 * fill,
                                child: Container(
                                  height: 7,
                                  decoration: BoxDecoration(
                                    color: fill > 0
                                        ? brand.withValues(alpha: 0.55)
                                        : ink.withValues(alpha: 0.08),
                                    borderRadius: BorderRadius.circular(4),
                                  ),
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ),
              Positioned(
                right: 18,
                top: 120 + bob,
                child: Stack(
                  alignment: Alignment.center,
                  clipBehavior: Clip.none,
                  children: [
                    if (tap > 0 && tap < 1)
                      Transform.scale(
                        scale: 1 + tap * 1.2,
                        child: Container(
                          width: 64,
                          height: 64,
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            color: brand.withValues(alpha: 0.25 * (1 - tap)),
                          ),
                        ),
                      ),
                    AnimatedScale(
                      scale: pressed ? 0.86 : 1,
                      duration: const Duration(milliseconds: 120),
                      child: Container(
                        width: 64,
                        height: 64,
                        decoration: BoxDecoration(
                          gradient: brandGradient,
                          shape: BoxShape.circle,
                          border: Border.all(
                            color: Colors.white.withValues(alpha: 0.7),
                            width: 2,
                          ),
                          boxShadow: [
                            BoxShadow(
                              color: brand.withValues(alpha: 0.45),
                              blurRadius: 22,
                              offset: const Offset(0, 10),
                            ),
                          ],
                        ),
                        child: const Icon(
                          Icons.mic_rounded,
                          color: Colors.white,
                          size: 30,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        );
      },
    ),
  );

  Widget _chat({required bool left, required double width}) => Align(
    alignment: left ? Alignment.centerLeft : Alignment.centerRight,
    child: Container(
      margin: const EdgeInsets.only(bottom: 10),
      width: width,
      height: 26,
      decoration: BoxDecoration(
        color: left ? Colors.white : brand.withValues(alpha: 0.85),
        borderRadius: BorderRadius.circular(13),
      ),
    ),
  );
}

/// The three modes take turns: the pill slides to each and the card shows the
/// same words as that mode would write them.
class _Modes extends StatefulWidget {
  const _Modes();
  @override
  State<_Modes> createState() => _ModesState();
}

class _ModesState extends State<_Modes>
    with SingleTickerProviderStateMixin, _Loop {
  static const _modes = [
    (
      'Dictation',
      Icons.keyboard_voice_rounded,
      'can you send me the sales report by friday',
    ),
    (
      'Prompt',
      Icons.auto_awesome_rounded,
      'Write a short, polite message asking a colleague for the sales report by Friday.',
    ),
    (
      'Email',
      Icons.mail_rounded,
      'Hi Priya,\nCould you send me the sales report by Friday?\nThanks!',
    ),
  ];

  @override
  Duration get period => const Duration(milliseconds: 7200);

  @override
  Widget build(BuildContext context) => RepaintBoundary(
    child: AnimatedBuilder(
      animation: loop,
      builder: (context, _) {
        final i = (loop.value * _modes.length).floor() % _modes.length;
        final (name, icon, words) = _modes[i];
        return SizedBox(
          width: 300,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                height: 46,
                padding: const EdgeInsets.all(4),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(23),
                  boxShadow: [
                    BoxShadow(
                      color: ink.withValues(alpha: 0.06),
                      blurRadius: 16,
                      offset: const Offset(0, 6),
                    ),
                  ],
                ),
                child: LayoutBuilder(
                  builder: (context, box) {
                    final w = box.maxWidth / _modes.length;
                    return Stack(
                      children: [
                        AnimatedPositioned(
                          duration: const Duration(milliseconds: 450),
                          curve: Curves.easeOutBack,
                          left: w * i,
                          top: 0,
                          bottom: 0,
                          width: w,
                          child: Container(
                            decoration: BoxDecoration(
                              gradient: brandGradient,
                              borderRadius: BorderRadius.circular(19),
                            ),
                          ),
                        ),
                        Row(
                          children: [
                            for (var j = 0; j < _modes.length; j++)
                              Expanded(
                                child: Center(
                                  child: AnimatedDefaultTextStyle(
                                    duration: const Duration(milliseconds: 250),
                                    style: TextStyle(
                                      fontSize: 13.5,
                                      fontWeight: FontWeight.w700,
                                      color: j == i ? Colors.white : muted,
                                    ),
                                    child: Text(_modes[j].$1),
                                  ),
                                ),
                              ),
                          ],
                        ),
                      ],
                    );
                  },
                ),
              ),
              const SizedBox(height: 22),
              Container(
                width: double.infinity,
                height: 150,
                padding: const EdgeInsets.all(18),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(22),
                  boxShadow: [
                    BoxShadow(
                      color: ink.withValues(alpha: 0.08),
                      blurRadius: 24,
                      offset: const Offset(0, 10),
                    ),
                  ],
                ),
                child: AnimatedSwitcher(
                  duration: const Duration(milliseconds: 450),
                  transitionBuilder: (child, a) => FadeTransition(
                    opacity: a,
                    child: SlideTransition(
                      position:
                          Tween(
                            begin: const Offset(0, 0.15),
                            end: Offset.zero,
                          ).animate(
                            CurvedAnimation(parent: a, curve: Curves.easeOut),
                          ),
                      child: child,
                    ),
                  ),
                  child: Column(
                    key: ValueKey(name),
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Container(
                            width: 28,
                            height: 28,
                            decoration: BoxDecoration(
                              color: brand.withValues(alpha: 0.12),
                              borderRadius: BorderRadius.circular(8),
                            ),
                            child: Icon(icon, size: 17, color: brand),
                          ),
                          const SizedBox(width: 10),
                          Text(
                            name,
                            style: const TextStyle(
                              fontWeight: FontWeight.w700,
                              color: brand,
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 12),
                      Text(
                        words,
                        style: const TextStyle(
                          fontSize: 14.5,
                          color: ink,
                          height: 1.4,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ],
          ),
        );
      },
    ),
  );
}
