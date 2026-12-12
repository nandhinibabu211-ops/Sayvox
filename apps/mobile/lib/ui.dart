import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

/// Sayvox's look: colours from the logo, soft cards, and the small animations the
/// screens share.
const brand = Color(0xFF6D4AFF);
const brandDeep = Color(0xFF4F3BE8);
const brandPink = Color(0xFF9B5CFF);
const ink = Color(0xFF16132B);
const muted = Color(0xFF6B6884);
const canvas = Color(0xFFF6F5FC);
const success = Color(0xFF16A36A);

const brandGradient = LinearGradient(
  begin: Alignment.topLeft,
  end: Alignment.bottomRight,
  colors: [brandDeep, brand, brandPink],
);

ThemeData sayvoxTheme() {
  final scheme = ColorScheme.fromSeed(seedColor: brand)
      .copyWith(primary: brand, surface: Colors.white, onSurface: ink);
  final base = ThemeData(useMaterial3: true, colorScheme: scheme);
  final field = OutlineInputBorder(
    borderRadius: BorderRadius.circular(16),
    borderSide: BorderSide.none,
  );
  return base.copyWith(
    scaffoldBackgroundColor: canvas,
    textTheme: base.textTheme
        .apply(bodyColor: ink, displayColor: ink)
        .copyWith(
          headlineSmall: base.textTheme.headlineSmall?.copyWith(
            fontWeight: FontWeight.w700,
            letterSpacing: -0.4,
            color: ink,
          ),
          titleMedium: base.textTheme.titleMedium?.copyWith(
            fontWeight: FontWeight.w600,
            color: ink,
          ),
        ),
    inputDecorationTheme: InputDecorationThemeData(
      filled: true,
      fillColor: const Color(0xFFF1EFFB),
      border: field,
      enabledBorder: field,
      focusedBorder: field.copyWith(
        borderSide: const BorderSide(color: brand, width: 1.6),
      ),
      contentPadding: const EdgeInsets.symmetric(horizontal: 18, vertical: 16),
      labelStyle: const TextStyle(color: muted),
      hintStyle: TextStyle(color: muted.withValues(alpha: 0.8)),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        minimumSize: const Size(0, 52),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
        textStyle: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(
        foregroundColor: brand,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        textStyle: const TextStyle(fontWeight: FontWeight.w600),
      ),
    ),
    snackBarTheme: SnackBarThemeData(
      behavior: SnackBarBehavior.floating,
      backgroundColor: ink,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
    ),
  );
}

/// Fades and slides its child up into place, [order] steps after the screen opens.
class Entrance extends StatefulWidget {
  const Entrance({super.key, required this.child, this.order = 0});

  final Widget child;
  final int order;

  @override
  State<Entrance> createState() => _EntranceState();
}

class _EntranceState extends State<Entrance>
    with SingleTickerProviderStateMixin {
  late final _c = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 550),
  );
  late final _curve = CurvedAnimation(parent: _c, curve: Curves.easeOutCubic);

  @override
  void initState() {
    super.initState();
    Future.delayed(Duration(milliseconds: 70 * widget.order), () {
      if (mounted) _c.forward();
    });
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => FadeTransition(
    opacity: _curve,
    child: SlideTransition(
      position: Tween(
        begin: const Offset(0, 0.12),
        end: Offset.zero,
      ).animate(_curve),
      child: widget.child,
    ),
  );
}

/// The Sayvox logo with soft rings slowly breathing out of it.
class BreathingLogo extends StatefulWidget {
  const BreathingLogo({super.key, this.size = 84});

  final double size;

  @override
  State<BreathingLogo> createState() => _BreathingLogoState();
}

class _BreathingLogoState extends State<BreathingLogo>
    with SingleTickerProviderStateMixin {
  late final _c = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 2600),
  )..repeat();

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final size = widget.size;
    return RepaintBoundary(
      child: SizedBox(
        width: size * 1.9,
        height: size * 1.9,
        child: AnimatedBuilder(
          animation: _c,
          builder: (context, child) => Stack(
            alignment: Alignment.center,
            children: [
              for (final offset in const [0.0, 0.5])
                _ring(size, (_c.value + offset) % 1),
              Transform.scale(
                scale: 1 + 0.03 * math.sin(_c.value * 2 * math.pi),
                child: child,
              ),
            ],
          ),
          child: Container(
            width: size,
            height: size,
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(size * 0.28),
              boxShadow: [
                BoxShadow(
                  color: brand.withValues(alpha: 0.35),
                  blurRadius: 28,
                  offset: const Offset(0, 12),
                ),
              ],
            ),
            child: ClipRRect(
              borderRadius: BorderRadius.circular(size * 0.28),
              child: Image.asset('assets/logo.png', fit: BoxFit.cover),
            ),
          ),
        ),
      ),
    );
  }

  Widget _ring(double size, double t) => Opacity(
    opacity: (1 - t) * 0.45,
    child: Container(
      width: size * (1 + 0.9 * t),
      height: size * (1 + 0.9 * t),
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        border: Border.all(color: brand, width: 1.5),
      ),
    ),
  );
}

/// A white rounded card with a soft shadow. [highlight] tints it, animated.
class SoftCard extends StatelessWidget {
  const SoftCard({
    super.key,
    required this.child,
    this.highlight,
    this.padding = const EdgeInsets.all(18),
  });

  final Widget child;
  final Color? highlight;
  final EdgeInsets padding;

  @override
  Widget build(BuildContext context) => AnimatedContainer(
    duration: const Duration(milliseconds: 400),
    curve: Curves.easeOutCubic,
    padding: padding,
    decoration: BoxDecoration(
      color: highlight == null
          ? Colors.white
          : Color.alphaBlend(highlight!.withValues(alpha: 0.07), Colors.white),
      borderRadius: BorderRadius.circular(22),
      border: Border.all(
        color: highlight?.withValues(alpha: 0.35) ?? const Color(0xFFECEAF6),
      ),
      boxShadow: [
        BoxShadow(
          color: const Color(0xFF2A2060).withValues(alpha: 0.06),
          blurRadius: 24,
          offset: const Offset(0, 10),
        ),
      ],
    ),
    child: child,
  );
}

/// A row of choices with a pill that slides to the chosen one.
class PillSwitch extends StatelessWidget {
  const PillSwitch({
    super.key,
    required this.options,
    required this.selected,
    required this.onChanged,
  });

  /// Value → label.
  final Map<String, String> options;
  final String selected;
  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context) {
    final keys = options.keys.toList();
    final index = math.max(0, keys.indexOf(selected));
    return Container(
      height: 48,
      padding: const EdgeInsets.all(4),
      decoration: BoxDecoration(
        color: const Color(0xFFEDEAFB),
        borderRadius: BorderRadius.circular(16),
      ),
      child: LayoutBuilder(
        builder: (context, box) {
          final width = box.maxWidth / keys.length;
          return Stack(
            children: [
              AnimatedPositioned(
                duration: const Duration(milliseconds: 320),
                curve: Curves.easeOutBack,
                left: width * index,
                top: 0,
                bottom: 0,
                width: width,
                child: Container(
                  decoration: BoxDecoration(
                    gradient: brandGradient,
                    borderRadius: BorderRadius.circular(12),
                    boxShadow: [
                      BoxShadow(
                        color: brand.withValues(alpha: 0.35),
                        blurRadius: 12,
                        offset: const Offset(0, 4),
                      ),
                    ],
                  ),
                ),
              ),
              Row(
                children: [
                  for (final key in keys)
                    Expanded(
                      child: Semantics(
                        button: true,
                        selected: key == selected,
                        child: GestureDetector(
                          behavior: HitTestBehavior.opaque,
                          onTap: () => onChanged(key),
                          child: Center(
                            child: AnimatedDefaultTextStyle(
                              duration: const Duration(milliseconds: 250),
                              style: TextStyle(
                                fontSize: 14,
                                fontWeight: FontWeight.w600,
                                color: key == selected ? Colors.white : muted,
                              ),
                              child: Text(options[key]!),
                            ),
                          ),
                        ),
                      ),
                    ),
                ],
              ),
            ],
          );
        },
      ),
    );
  }
}

/// A ring that fills to [value] (0 to 1), animated, with [label] inside.
class ProgressRing extends StatelessWidget {
  const ProgressRing({
    super.key,
    required this.value,
    required this.label,
    this.size = 64,
  });

  final double value;
  final String label;
  final double size;

  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
    tween: Tween(end: value),
    duration: const Duration(milliseconds: 700),
    curve: Curves.easeOutCubic,
    builder: (context, v, _) => SizedBox(
      width: size,
      height: size,
      child: Stack(
        fit: StackFit.expand,
        children: [
          CircularProgressIndicator(
            value: v,
            strokeWidth: 6,
            strokeCap: StrokeCap.round,
            color: Colors.white,
            backgroundColor: Colors.white.withValues(alpha: 0.22),
          ),
          Center(
            child: Text(
              label,
              style: const TextStyle(
                color: Colors.white,
                fontWeight: FontWeight.w700,
                fontSize: 15,
              ),
            ),
          ),
        ],
      ),
    ),
  );
}

/// A short message that slides in, tinted red for errors.
class StatusBanner extends StatelessWidget {
  const StatusBanner({super.key, required this.text, this.error = false});

  final String text;
  final bool error;

  @override
  Widget build(BuildContext context) => AnimatedSize(
    duration: const Duration(milliseconds: 280),
    curve: Curves.easeOutCubic,
    child: AnimatedSwitcher(
      duration: const Duration(milliseconds: 280),
      transitionBuilder: (child, a) => FadeTransition(
        opacity: a,
        child: SlideTransition(
          position: Tween(
            begin: const Offset(0, -0.2),
            end: Offset.zero,
          ).animate(a),
          child: child,
        ),
      ),
      child: text.isEmpty
          ? const SizedBox(width: double.infinity, key: ValueKey('none'))
          : Container(
              key: ValueKey(text),
              width: double.infinity,
              margin: const EdgeInsets.only(top: 14),
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
              decoration: BoxDecoration(
                color: (error ? Colors.red : brand).withValues(alpha: 0.08),
                borderRadius: BorderRadius.circular(14),
              ),
              child: Row(
                children: [
                  Icon(
                    error ? Icons.error_outline : Icons.info_outline,
                    size: 20,
                    color: error ? Colors.red.shade700 : brand,
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      text,
                      style: TextStyle(
                        color: error ? Colors.red.shade800 : ink,
                        fontSize: 14,
                      ),
                    ),
                  ),
                ],
              ),
            ),
    ),
  );
}

/// A white mic in a circle that gently pulses: Sayvox is ready.
class PulseMic extends StatefulWidget {
  const PulseMic({super.key});

  @override
  State<PulseMic> createState() => _PulseMicState();
}

class _PulseMicState extends State<PulseMic>
    with SingleTickerProviderStateMixin {
  late final _c = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1400),
  )..repeat();

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  // Only transforms and opacity animate (no blur), so it stays cheap to draw.
  Widget build(BuildContext context) => RepaintBoundary(
    child: SizedBox(
      width: 52,
      height: 52,
      child: Stack(
        alignment: Alignment.center,
        children: [
          FadeTransition(
            opacity: Tween(begin: 0.5, end: 0.0).animate(_c),
            child: ScaleTransition(
              scale: Tween(
                begin: 1.0,
                end: 1.35,
              ).animate(CurvedAnimation(parent: _c, curve: Curves.easeOut)),
              child: const DecoratedBox(
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: Colors.white38,
                ),
                child: SizedBox.expand(),
              ),
            ),
          ),
          Container(
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: Colors.white.withValues(alpha: 0.22),
            ),
            child: const Center(
              child: Icon(Icons.mic_rounded, color: Colors.white, size: 28),
            ),
          ),
        ],
      ),
    ),
  );
}

/// The main button: brand gradient, a press bounce, a spinner while [busy].
class GradientButton extends StatefulWidget {
  const GradientButton({
    super.key,
    required this.onPressed,
    required this.label,
    this.busy = false,
  });

  final VoidCallback? onPressed;
  final String label;
  final bool busy;

  @override
  State<GradientButton> createState() => _GradientButtonState();
}

class _GradientButtonState extends State<GradientButton> {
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
                        key: ValueKey(widget.label),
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
