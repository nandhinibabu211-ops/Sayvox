/** Letters outside English: Tamil and other scripts, accented letters. */
const hasOtherLetters = (text: string): boolean => /[^\P{L}a-z]/iu.test(text);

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

/** Shorter plain English ("see you Friday") is typed as said. */
const MIN_WORDS = 4;

/**
 * Does dictation (the mode that normally needs no AI) need the AI this time? Yes for any
 * language but plain English, and for English long enough to be a prompt: the result is
 * always English, and a structured prompt unless it is clearly a message or note (smart.md).
 */
export function needsSmartDictation(text: string, languageHint: string | null | undefined) {
  if (!text.trim()) return false;
  if (languageHint === "tanglish" || hasOtherLetters(text)) return true;
  const words = text.toLowerCase().match(/[a-z]+(?:['’][a-z]+)*/g) ?? [];
  return words.length >= MIN_WORDS || words.some((w) => ROMANISED.has(w));
}
