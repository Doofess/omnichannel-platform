/**
 * English Title Case for titles and headings (S13, D521): Apple's title-style rule.
 * The strings themselves are written in this form; tests hold them to it, and nothing changes case when drawing.
 *
 * 1. A word with a `{placeholder}` stays as it is.
 * 2. Every part of a hyphenated word gets a capital ("Sign-In").
 * 3. The first and the last word get a capital; a placeholder counts as a word.
 * 4. A small word is lowercase, unless it follows its verb in a phrasal verb ("Sign In", "Hand Off").
 * 5. Any other word gets a capital first letter; its other letters stay ("WhatsApp", "PIN").
 */

/** Articles, coordinating conjunctions, "to", "as" and prepositions of four letters or fewer. */
const SMALL = new Set([
  'a', 'an', 'the', 'and', 'but', 'or', 'nor', 'for', 'so', 'yet', 'as', 'at', 'by', 'in', 'of', 'off', 'on', 'per', 'to', 'up', 'via',
  'with', 'from', 'into', 'onto', 'over', 'out',
]);

/** Verbs whose small word is part of the verb, so it keeps its capital. */
const PHRASAL = new Map<string, readonly string[]>([
  ['sign', ['in', 'out']],
  ['log', ['in', 'out']],
  ['turn', ['on', 'off']],
  ['hand', ['off', 'over']],
  ['handed', ['over']],
]);

const up = (s: string): string => (s === '' ? s : s.charAt(0).toUpperCase() + s.slice(1));
const letters = (s: string): string => s.toLowerCase().replace(/[^a-z]/g, '');

export function titleCase(text: string): string {
  const words = text.split(' ');
  return words
    .map((word, i) => {
      if (word === '' || word.includes('{')) return word;
      // Punctuation in front of the word ("(Optional)") is not its first letter.
      const lead = /^[^\p{L}\p{N}]*/u.exec(word)?.[0] ?? '';
      const rest = word.slice(lead.length);
      if (rest.includes('-')) return lead + rest.split('-').map(up).join('-');
      const bare = letters(rest);
      const edge = i === 0 || i === words.length - 1;
      if (!edge && SMALL.has(bare)) {
        const verb = letters(words[i - 1] ?? '');
        return PHRASAL.get(verb)?.includes(bare) ? lead + up(rest) : lead + rest.toLowerCase();
      }
      return lead + up(rest);
    })
    .join(' ');
}
