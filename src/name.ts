/* What a handwritten note is called (1.15.5: quick captures should land "in folders and with object types that
 * make sense and remove confusion later on when going from capturing to PKM organizing, for human and AI alike"). A
 * new note is "2026-12-02 Handwritten note" (then "… 2", "… 3"); once it has a name of its own the date stays in front,
 * so it still sorts by day and ICOR Objects shows the date as a badge, and its ink file takes the same name, so the
 * drawing is never "Handwritten note 3" beside a note called "Pricing ideas". Pure. */
import { AI_HEADING, NOTE_LABEL } from './note';

const DATED = /^(\d{4}-\d{2}-\d{2}) /;

/** True for the name a note is made with: "2026-12-02 Handwritten note", "… 2", and so on. */
export function isDefaultName(base: string): boolean {
  return new RegExp(`^\\d{4}-\\d{2}-\\d{2} ${NOTE_LABEL}( \\d+)?$`).test(base);
}

/** A title made safe for a file name: no characters a file name or a link cannot hold, one space between words, at
 *  most 80 characters, cut at a word. Empty when nothing is left. */
export function cleanTitle(title: string): string {
  let t = title.replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').trim();
  if (t.length > 80) { t = t.slice(0, 80); const sp = t.lastIndexOf(' '); if (sp > 40) t = t.slice(0, sp); t = t.trim(); }
  return t;
}

/** The note's new name: the title, with the note's date kept in front (a title that starts with its own date keeps
 *  that one). Null when the title is empty. */
export function titled(base: string, title: string): string | null {
  const t = cleanTitle(title);
  if (!t) return null;
  if (DATED.test(t)) return t;
  const date = DATED.exec(base)?.[1];
  return date ? `${date} ${t}` : t;
}

/** The title shown for editing: the name without its date. */
export function bareTitle(base: string): string {
  return base.replace(DATED, '');
}

/** A name from the typed text of the handwriting: its first line, at most six words. Empty when there is none. */
export function titleFromText(text: string): string {
  const line = text.split('\n').map((l) => l.replace(/^[#>*\-\s\d.)]+/, '').trim()).find((l) => /\p{L}/u.test(l)) ?? '';
  return cleanTitle(line.split(/\s+/).slice(0, 6).join(' ')).replace(/[.,;:!?]+$/, '');
}

/** The ink file's new name when its note was renamed: only an ink file that still carried the note's old name follows
 *  it (one named by hand keeps its name). */
export function inkFollows(oldNoteBase: string, newNoteBase: string, inkBase: string): string | null {
  return inkBase === oldNoteBase && newNoteBase !== oldNoteBase ? newNoteBase : null;
}

/** The text the AI read last, from the note's `## AI Expansion` (the last "### Typed text, read by AI on …" block, up to
 *  the next heading). Empty when there is none. */
export function lastAiText(md: string): string {
  const at = md.search(new RegExp(`^${AI_HEADING}\\s*$`, 'm'));
  if (at < 0) return '';
  const blocks = md.slice(at).split(/^### Typed text, read by AI on [^\n]*$/m);
  if (blocks.length < 2) return '';
  return (blocks[blocks.length - 1] ?? '').split(/^#{1,6} /m)[0]?.trim() ?? '';
}

/** The name offered under the title (1.19.0, ICOR-77): the first words the AI read, only while the note still has the
 *  name it was made with. Empty otherwise. */
export function nameSuggestion(base: string, typed: string): string {
  return isDefaultName(base) ? titleFromText(typed) : '';
}

/** The quiet line under the title: "Name it “Roof plan”?" (its key, ↵, is drawn beside it as the kit's quiet cap). */
export const suggestionLine = (name: string): string => `Name it \u201c${name}\u201d?`;
