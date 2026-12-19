/**
 * Normalizes Round 2 multiline output predictions while preserving meaningful
 * internal spacing, leading indentation, line breaks, and capitalization.
 * - Converts Windows (\r\n) and legacy Mac (\r) line endings to \n.
 * - Removes trailing horizontal whitespace (spaces/tabs) from every line.
 * - Removes trailing blank lines and trailing whitespace at the end of input.
 */
export function normalizeOutputAnswer(text: string): string {
  return (text ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/[ \t\n]+$/, '');
}
