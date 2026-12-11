package app.sayvox.mobile

/**
 * Kotlin port of `@sayvox/client` cleanup() and `@sayvox/shared` needsSmartDictation(), so
 * the phone gives the same Dictation result as the web and desktop apps. Keep in step with
 * packages/client/src/cleanup.ts and packages/shared/src/smartDictation.ts; CleanupTest
 * runs the same cases as cleanup.test.ts.
 */
object Cleanup {
    private const val FILLER_WORD = "(?:u+m+|u+h+|e+r+m+|u+h+m+|h+m+|m+h+m+)"
    private val HESITATION =
        Regex("(^|[\\s,.;!?])$FILLER_WORD(?=$|[\\s,.;!?])[,.]?", RegexOption.IGNORE_CASE)
    private val COMMA_PAIR_FILLER = Regex("(\\S+),\\s*$FILLER_WORD\\s*,", RegexOption.IGNORE_CASE)
    private val INTRO_WORDS = setOf("so", "well", "okay", "ok", "yes", "no", "and", "but", "now")
    private val COMMA_FILLER_PAIR = Regex(",\\s*(?:you know|like)\\s*,", RegexOption.IGNORE_CASE)
    private val YOU_KNOW_LEAD = Regex("(^\\s*|[.!?]\\s+)you know,\\s*", RegexOption.IGNORE_CASE)
    private val MARKERS =
        listOf(
            Regex(",?\\s*\\bno,?\\s+wait\\b,?\\s*", RegexOption.IGNORE_CASE),
            Regex(",?\\s*\\bsorry,?\\s+i\\s+mean\\b,?\\s*", RegexOption.IGNORE_CASE),
            Regex(",?\\s*\\bactually,?\\s+no\\b,?\\s*", RegexOption.IGNORE_CASE),
        )
    private const val MAX_REPLACEMENT_WORDS = 4

    private fun removeFillers(text: String): String {
        var t =
            COMMA_PAIR_FILLER.replace(text) { m ->
                val word = m.groupValues[1]
                val before = text.substring(0, m.range.first).trimEnd()
                val sentenceStart = before.isEmpty() || Regex("[.!?]$").containsMatchIn(before)
                val intro =
                    sentenceStart && word.lowercase().replace(Regex("[^a-z]"), "") in INTRO_WORDS
                if (intro) "$word," else word
            }
        t = HESITATION.replace(t) { it.groupValues[1] }
        t = COMMA_FILLER_PAIR.replace(t, " ")
        t = YOU_KNOW_LEAD.replace(t) { it.groupValues[1] }
        return t
    }

    private fun applyCorrections(text: String): String =
        Regex("[^.!?]+[.!?]*").replace(text) { m ->
            var clause = m.value
            for (guard in 0 until 3) {
                val hit = MARKERS.firstNotNullOfOrNull { it.find(clause) } ?: break
                val before = clause.substring(0, hit.range.first)
                val afterFull = clause.substring(hit.range.last + 1)
                val tailPunct = Regex("[.!?]+\\s*$").find(afterFull)?.value ?: ""
                val after = afterFull.substring(0, afterFull.length - tailPunct.length)
                val repl = after.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
                if (repl.isEmpty() || repl.size > MAX_REPLACEMENT_WORDS) break
                val beforeWords = before.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
                val k = minOf(swapLength(repl, beforeWords), beforeWords.size)
                if (k == 0) break
                val kept = beforeWords.subList(0, beforeWords.size - k)
                clause = (kept + repl).joinToString(" ") + tailPunct
            }
            clause
        }

    private fun swapLength(repl: List<String>, before: List<String>): Int {
        val trailing = setOf("please", "thanks", "okay", "ok", "then")
        var n = repl.size
        while (n > 1 && repl[n - 1].lowercase().replace(Regex("[^a-z]"), "") in trailing) n--
        if (n == 2 && repl[0].firstOrNull()?.isDigit() == true &&
            repl[1].firstOrNull()?.isDigit() != true
        ) {
            val lastBefore = (before.lastOrNull() ?: "").lowercase()
            return if (lastBefore == repl[1].lowercase()) 2 else 1
        }
        return n
    }

    private fun tidy(text: String): String =
        text
            .replace(Regex("\\s+"), " ")
            .replace(Regex("\\s+([,.;:!?])"), "$1")
            .replace(Regex("([,;:])(?=\\S)"), "$1 ")
            .replace(Regex("([,;:])\\s*([.!?])"), "$2")
            .replace(Regex(",\\s*,+"), ",")
            .replace(Regex("^[\\s,.;:]+"), "")
            .trim()

    private val SENTENCE_START = Regex("(^|[.!?]\\s+)([a-z])")

    private fun upperStarts(t: String) =
        SENTENCE_START.replace(t) { it.groupValues[1] + it.groupValues[2].uppercase() }

    private fun caseAndPunctuate(text: String): String {
        if (text.isEmpty()) return ""
        var t = Regex("\\bi\\b").replace(text, "I")
        t = upperStarts(t)
        if (!Regex("[.!?…\"')\\]]$").containsMatchIn(t)) t += "."
        return t
    }

    private fun applyDictionary(text: String, terms: List<String>): String {
        var t = text
        for (term in terms) {
            if (term.isBlank()) continue
            t = Regex("(?<![\\w])${Regex.escape(term)}(?![\\w])", RegexOption.IGNORE_CASE)
                .replace(t, Regex.escapeReplacement(term))
        }
        return t
    }

    fun cleanup(raw: String, dictionary: List<String> = emptyList()): String {
        var t = tidy(removeFillers(" $raw "))
        if (!Regex("[\\p{L}\\p{N}]").containsMatchIn(t)) return ""
        t = tidy(applyCorrections(t))
        t = caseAndPunctuate(t)
        t = applyDictionary(t, dictionary)
        return upperStarts(t)
    }

    private val ROMANISED =
        (
            "naan naanga neenga avan avanga enna enakku unakku namma ennoda unnoda irukku iruku iruka " +
                "irundhu pannu panna pannunga pannanum pannuren venum vendam illa illai ille konjam nalla " +
                "romba seri sari ippo appo eppo epdi eppadi inga anga enga adhu idhu athu ithu adhula aana " +
                "naalaiku naalaikku innaiku innaikku nethu varen varanum poren ponga sollu sollunga mattum " +
                "apparam aprom thaan theriyum theriyala kudu kudunga paaru paarunga"
            ).split(" ").toSet()
    private const val MIN_WORDS = 4

    /** Letters outside English: Tamil and other scripts, accented letters. */
    private fun hasOtherLetters(text: String) = text.any { it.isLetter() && it.lowercaseChar() !in 'a'..'z' }

    /** Does Dictation need the AI this time? Same rule as needsSmartDictation(). */
    fun needsSmartDictation(text: String, languageHint: String?): Boolean {
        if (text.isBlank()) return false
        if (languageHint == "tanglish" || hasOtherLetters(text)) return true
        val words = Regex("[a-z]+(?:['’][a-z]+)*").findAll(text.lowercase()).map { it.value }.toList()
        return words.size >= MIN_WORDS || words.any { it in ROMANISED }
    }
}
