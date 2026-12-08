/* The handwritten note itself: its name, its properties and its body. The note is a plain markdown file of type
 * `handwriting` (the schema's type): its properties say how the paper looks, `ink_file` links to the SVG that holds
 * the strokes, and the body shows that SVG as a picture, then `## AI Expansion`, where the text read from the ink
 * goes. Without the plugin it is a normal note that shows the drawing. Pure. */
import type { Mode, Paper } from './model';

export const TYPE = 'handwriting';
export const NOTE_LABEL = 'Handwritten note';
/** The alt text of the picture in the note: the plugin's stylesheet finds the picture by it (to dim it in a dark theme). */
export const EMBED_ALT = 'ICOR Ink';
export const AI_HEADING = '## AI Expansion';

const pad = (n: number) => String(n).padStart(2, '0');

/** "2026-11-30 Handwritten note": a dated name, so ICOR Objects shows its date as a badge and "Handwritten note" as
 *  its title; a second one that day is "… Handwritten note 2". */
export function noteBase(now: Date): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${NOTE_LABEL}`;
}

export function day(now: Date): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** The new note's text. `inkName` is the SVG's file name (with .svg), linked by name so a move keeps the link. */
export function noteText(opts: { inkName: string; mode: Mode; paper: Paper; size: number; created: string }): string {
  return [
    '---',
    `type: ${TYPE}`,
    `created: ${opts.created}`,
    'tags: []',
    `ink_file: "[[${opts.inkName}]]"`,
    `ink_mode: ${opts.mode}`,
    `paper: ${opts.paper}`,
    `paper_size: ${opts.size}`,
    'processed: false',
    'processed_into: []',
    'processed_summary: ',
    'projects: []',
    'key_elements: []',
    'topics: []',
    'people: []',
    '---',
    `![[${opts.inkName}|${EMBED_ALT}]]`,
    '',
    AI_HEADING,
    '',
  ].join('\n');
}

/** True only for a note whose properties make it a handwritten note; Ink writes to no other. */
export function isHandwritingNote(fm: Record<string, unknown> | null | undefined): boolean {
  return !!fm && fm.type === TYPE;
}

/** The link target inside a property's value: "[[a.svg]]", "[[a.svg|b]]", "a.svg" all give "a.svg". */
export function linkTarget(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s) return null;
  const m = /^\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]$/.exec(s);
  return (m ? m[1] : s)?.trim() || null;
}

/** The note's text with an embed of `name` added at its end, unless the note already links to it. */
export function withContext(text: string, name: string): string {
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (new RegExp(`\\[\\[${esc}(\\|[^\\]]*)?\\]\\]`).test(text)) return text;
  return text.replace(/\s*$/, '') + `\n\n![[${name}]]\n`;
}

/** The note's text with typed text the AI read from the ink added under `## AI Expansion` (made when it is missing),
 *  marked as the AI's reading with its day, below whatever is there. The person's words above are never touched. */
export function withAiText(text: string, typed: string, when: string): string {
  const block = `### Typed text, read by AI on ${when}\n\n${typed.trim()}\n`;
  const body = text.replace(/\s*$/, '');
  if (!new RegExp(`^${AI_HEADING}\\s*$`, 'm').test(body)) return `${body}\n\n${AI_HEADING}\n\n${block}`;
  return `${body}\n\n${block}`;
}

/** What To text asks the AI: the words only, so they can be shown as typed text. */
export function transcribePrompt(pngPath: string | null): string {
  return [
    pngPath ? `Transcribe the handwriting in this picture word for word: \`${pngPath}\`.` : 'Transcribe the handwriting in this picture word for word.',
    'Keep its lines, its order and its language. Write a word you cannot read as [?] and a guess as [word?]. A drawing becomes one line in square brackets saying what it shows.',
    pngPath ? 'Reply with the text only: no introduction, no comment, no formatting around it. Do not change any file.' : 'Reply with the text only: no introduction, no comment, no formatting around it.',
  ].join('\n');
}

/** The line a skill or ICOR Agents reads to process a note: what to read, where the picture is, which skill. */
export function aiPrompt(notePath: string, pngPath: string): string {
  const name = notePath.replace(/^.*\//, '').replace(/\.md$/, '');
  return [
    `Please process my handwritten note [[${name}]] with the skill process-handwriting.`,
    `The ink as a picture: \`${pngPath}\` (the note: \`${notePath}\`).`,
    'Read the handwriting word for word, describe any sketch, diagram or picture, and write it under "## AI Expansion" in the note. Never change my ink. Then suggest what it connects to and ask before you file or link anything.',
  ].join('\n');
}

/** The section of a handwritten note that lists what its ink links to (1.9.0): Ink keeps it, so Obsidian's backlinks
 *  and graph see the links drawn on the page. */
export const LINKS_HEADING = '## Links in the ink';

/** The note's text with its links section holding exactly `links` (as link texts), sorted; gone when there are none.
 *  It sits just above `## AI Expansion` when there is one, else at the end. The person's words are never touched. */
export function withInkLinks(text: string, links: string[]): string {
  const want = [...new Set(links.filter((l) => l.trim()))].sort((a, b) => a.localeCompare(b));
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l.trim() === LINKS_HEADING);
  let body = text;
  if (start >= 0) {
    // the section runs to the next heading of the same or a higher level, or the end
    let end = lines.length;
    for (let i = start + 1; i < lines.length; i++) if (/^#{1,2}\s/.test(lines[i] ?? '')) { end = i; break; }
    body = [...lines.slice(0, start), ...lines.slice(end)].join('\n');
  }
  body = body.replace(/\n{3,}/g, '\n\n');
  if (!want.length) return body.replace(/\s*$/, '\n');
  const block = `${LINKS_HEADING}\n\n${want.map((l) => `- [[${l}]]`).join('\n')}\n`;
  const ai = body.search(new RegExp(`^${AI_HEADING}\\s*$`, 'm'));
  if (ai >= 0) return `${body.slice(0, ai).replace(/\s*$/, '')}\n\n${block}\n${body.slice(ai)}`;
  return `${body.replace(/\s*$/, '')}\n\n${block}`;
}

/** Another note's text with typed text read from handwriting added at its end (1.9.0), as a callout that names the
 *  handwritten note it came from and the day, so it is clear it is the AI's reading and where the ink is. */
export function withSentText(text: string, typed: string, fromName: string, when: string): string {
  const quoted = typed.trim().split('\n').map((l) => `> ${l}`).join('\n');
  return `${text.replace(/\s*$/, '')}\n\n> [!note] From [[${fromName}]], read on ${when}\n${quoted}\n`;
}
