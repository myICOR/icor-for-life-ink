/* Where Ink keeps things (1.16.0; on the shared ICOR kit since 1.17.0). The kit (src/icor-kit, copied from ICOR
 * Objects, never edited here) reads the vault's schema, a type's folder under the name the vault has it, the type's
 * colour, the daily notes folder and what a template is. What only Ink needs is worked out here, from the kit's
 * schema: the inbox (the input stage's folder named Inbox), the folder for the strokes (Images/Handwriting in the
 * files folder) and the folders the note picker leaves out. The old names are only what a vault without them gets.
 * Pure. */
import { folderIn, folderVariants } from './icor-kit';
import type { KitSchema } from './icor-kit';

export interface InkFolders {
  inbox: string; archive: string; ink: string; notes: string; daily: string; planner: string; workbench: string;
  /** the templates folder (Obsidian's core Templates setting), never a place for pages */
  templates: string;
  /** the note type's template there */
  noteTemplate: string;
}

/** For a vault whose schema says nothing: the 3.0 names (a vault still on the older ones is found by `exists`). */
export const FALLBACK: InkFolders = { inbox: '00 Inbox', archive: '04 Notes/Handwriting', ink: '10 Files/Images/Handwriting', notes: '04 Notes', daily: '01 Daily Notes', planner: '07 Planner', workbench: '08 Workbench', templates: '_System/Templates', noteTemplate: '_System/Templates/note.md' };

/** What a member's setting held when it only repeated an old default: it follows the schema again. */
export const OLD_DEFAULTS = new Set(['01 Inbox', '00 Inbox', '04 Notes/Handwriting', '10 Files/Images/Handwriting']);

const clean = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim().replace(/^\/+|\/+$/g, '') : null);

/** A folder under the name the vault has it: the name, else an earlier name of its top folder that exists. */
function present(name: string, exists: (path: string) => boolean): string {
  return folderVariants(name).find(exists) ?? name;
}

/** Ink's folders from the kit's schema. `daily` is the kit's daily folder, `templates` the core Templates setting. */
export function foldersFrom(schema: KitSchema, o: { exists: (path: string) => boolean; daily: string; templates?: string | null }): InkFolders {
  const templates = clean(o.templates) ?? FALLBACK.templates;
  const top = Object.keys(schema.folders ?? {});
  const isInbox = (f: string) => /(^|\s)inbox$/i.test(f);
  const inputFolders = (schema.stages?.input?.folders ?? []).map(clean).filter((f): f is string => !!f);
  const inbox = present(inputFolders.find(isInbox) ?? top.find(isInbox) ?? FALLBACK.inbox, o.exists);
  const archive = present(folderIn(schema, 'handwriting') ?? FALLBACK.archive, o.exists);
  const notes = present(folderIn(schema, 'note') ?? FALLBACK.notes, o.exists);
  const files = top.find((f) => /(^|\s)files$/i.test(f));
  const hasImages = !!(schema.files && typeof schema.files === 'object' && (schema.files as Record<string, unknown>).Images);
  const ink = files && hasImages ? `${files}/Images/Handwriting` : FALLBACK.ink;
  const named = (re: RegExp, fallback: string) => top.find((f) => re.test(f)) ?? fallback;
  const planner = named(/(^|\s)planner$/i, FALLBACK.planner);
  const workbench = named(/(^|\s)workbench$/i, FALLBACK.workbench);
  const template = clean(schema.types?.note?.template) ?? 'note.md';
  return { inbox, archive, ink, notes, daily: o.daily, planner, workbench, templates, noteTemplate: `${templates}/${template}` };
}

/** A member's own folder when they set one; the schema's when the setting is empty or only repeats an old default. */
export function chosen(setting: string, fromSchema: string): string {
  const v = setting.trim().replace(/^\/+|\/+$/g, '');
  return !v || OLD_DEFAULTS.has(v) ? fromSchema : v;
}

/** Where a processed handwritten note is filed (1.19.2, 6 Dec 2026: Handwriting showed 0 items while every new
 *  note waited in the inbox). A note marked processed while it sits in the inbox moves to the handwriting type's
 *  folder; Archive (`always`) files it from anywhere. Null: it stays where it is (already filed, or the person put it
 *  in a folder of their own). Pure. */
export function fileInto(parent: string, f: Pick<InkFolders, 'inbox' | 'archive'>, always = false): string | null {
  // folder names compare without case (macOS and Windows file systems do)
  const norm = (p: string) => p.trim().replace(/^\/+|\/+$/g, '').toLowerCase();
  const at = norm(parent), archive = norm(f.archive), inbox = norm(f.inbox);
  if (!archive || at === archive) return null;
  if (always) return f.archive.trim().replace(/^\/+|\/+$/g, '');
  return at === inbox || at.startsWith(`${inbox}/`) ? f.archive.trim().replace(/^\/+|\/+$/g, '') : null;
}

/** The first free name for `base`: "x", "x 2", "x 3", … where `taken(name)` says a name is in use anywhere in the vault
 *  (1.19.2: a link by name must never find two notes, so a new note in the inbox never takes the name of one already
 *  filed). Pure. */
export function freeName(base: string, taken: (name: string) => boolean): string {
  for (let n = 1; ; n++) {
    const name = `${base}${n > 1 ? ` ${n}` : ''}`;
    if (!taken(name)) return name;
  }
}
