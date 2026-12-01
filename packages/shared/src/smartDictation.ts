/** Any Indian script (U+0900–U+0D7F). Speech-to-text sometimes picks the wrong one for Tamil. */
const hasIndicScript = (text: string): boolean => /[\u0900-\u0D7F]/.test(text);

/** Common Tamil words as typed in Latin letters, none of which is an English word. */
const ROMANISED = new Set(
  (
    "naan naanga neenga avan avanga enna enakku unakku namma ennoda unnoda irukku iruku iruka " +
    "irundhu pannu panna pannunga pannanum pannuren venum vendam illa illai ille konjam nalla " +
    "romba seri sari ippo appo eppo epdi eppadi inga anga enga adhu idhu athu ithu adhula aana " +
    "naalaiku naalaikku innaiku innaikku nethu varen varanum poren ponga sollu sollunga mattum " +
    "apparam aprom thaan theriyum theriyala kudu kudunga paaru paarunga"
  ).split(" "),
);

/** What people tell an AI tool to do. Only a hint: the AI decides. */
const ASKS =
  /\b(add|analy[sz]e|build|change|code|compare|convert|create|debug|design|develop|explain|fix|generate|implement|improve|investigate|list|make|optimi[sz]e|refactor|remove|research|review|rewrite|summari[sz]e|translate|update|write)\b/i;
const MIN_PROMPT_WORDS = 6;

/**
 * Does dictation (the mode that normally needs no AI) need the AI this time? Yes when the
 * speech isn't plain English, so it has to be understood first, or when it may be a prompt.
 * Everything else stays local and instant.
 */
export function needsSmartDictation(text: string, languageHint: string | null | undefined) {
  if (!text.trim()) return false;
  if (languageHint === "tanglish" || hasIndicScript(text)) return true;
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  if (new Set(words.filter((w) => ROMANISED.has(w))).size >= 2) return true;
  return words.length >= MIN_PROMPT_WORDS && ASKS.test(text);
}
