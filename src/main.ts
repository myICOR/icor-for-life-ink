/* ICOR Ink: handwritten notes in Obsidian. A note is a markdown file of type `handwriting` that lands in the inbox;
 * its strokes are an SVG in 10 Files/Images/Handwriting. Open it and it opens in Ink, a notebook or a canvas on its
 * paper. Process it by hand (beside a normal note) or, on request only, by AI through ICOR Agents; then link it as
 * context or archive it.
 *
 * What it touches: the notes it makes, the SVG and PNG beside each, a note's properties when you change its paper or
 * process it, and the end of a note you link it into (one embed line). Its one network request is To text's: a
 * picture of the page to the AI the person chose, with their own key (see reader.ts), counted against the spending
 * limits in usage.ts and recorded in usage.jsonl in Ink's own folder. Read with AI hands the note to ICOR Agents,
 * which is its own plugin with its own settings. */
import { MarkdownView, Menu, Modal, Notice, Plugin, TFile, TFolder, arrayBufferToBase64, normalizePath, requestUrl } from 'obsidian';
import type { Editor, WorkspaceLeaf } from 'obsidian';
import { WAIT_MS, within } from './ask';
import { canHandOver, chatApi, relayPlan } from './chat';
import { canCreate, objectsApi } from './objects';
import { emptyDoc } from './model';
import { NOTE_LABEL, TYPE, aiPrompt, day, isHandwritingNote, linkTarget, noteBase, noteText, transcribePrompt, withAiText, withContext, withInkLinks, withSentText } from './note';
import { NotePicker } from './picker';
import { chosen, fileInto, foldersFrom, freeName } from './folders';
import { isTemplatePath, kitFor } from './icor-kit';
import type { Kit } from './icor-kit';
import type { InkFolders } from './folders';

import { inkFollows, nameSuggestion, titled } from './name';
import { PROVIDER, readAnswer, readRequest } from './reader';
import type { Provider } from './reader';
import { renderPng } from './render';
import { DEFAULT_SETTINGS, InkSettingTab, normaliseSettings } from './settings';
import type { InkSettings } from './settings';
import { toSvg } from './svg';
import { LIMITS_KEY, checkLimits, isPriced, limitsOn, normaliseLimits, parseUsage, readingLine, spendFrom, spendLine, tokensOf, unpricedModelMessage, usageRow } from './usage';
import type { SpendLimits, UsageRow } from './usage';
import { InkView, VIEW_INK } from './view';
import { updateGuard, type BreakingChange, type UpdateGuard } from './icor-kit';

const PEN_SEEN = 'icor-ink-pen-seen';

/** A filing move that failed (its Notice was shown). */
const FILE_FAILED = '\u0000failed';
/** How long a processed note must be quiet before it is filed. */
const QUIET_MS = 3000;

/** Breaking changes, oldest first (ICOR kit 1.12.0, the update guard): each says what changes in plain words, names the
 *  files its migration touches (only those are backed up) and migrates only after the person's Continue. Empty: no
 *  release has broken anything yet. */
export const BREAKING_CHANGES: BreakingChange[] = [];

export default class InkPlugin extends Plugin {
  /** the update guard (kit 1.12.0): while it is `waiting`, keep the old behaviour and never write the new format */
  guard!: UpdateGuard;
  override settings: InkSettings = { ...DEFAULT_SETTINGS };
  /** leaves the member switched to the note itself; they stay a note until another file opens in them */
  private asNote = new WeakMap<WorkspaceLeaf, string>();
  /** the "Open in Ink" action on a note view showing a handwritten note */
  private noteActions = new WeakMap<MarkdownView, HTMLElement>();
  /** leaves on their way to Ink, so a second layout change does not switch them twice */
  private switching = new WeakSet<WorkspaceLeaf>();

  override async onload(): Promise<void> {
    // 1.20.0: the update guard (kit 1.12.0), first: a breaking update tells what changes, backs up and waits for an OK
    // before it touches a note.
    this.guard = updateGuard(this, { changes: BREAKING_CHANGES, views: [VIEW_INK] });
    await this.guard.check();
    this.settings = normaliseSettings(await this.loadData());
    // the vault's folder order and the type's colour, from its schema through the shared ICOR kit, kept up to date
    // (1.16.0; the kit since 1.17.0)
    this.kit = kitFor(this.app, this);
    await this.kit.load();
    await this.readTemplates();
    this.paintTypeColour();
    this.register(this.kit.onChange(() => this.paintTypeColour()));
    this.registerEvent(this.app.vault.on('modify', (f) => { if (f.path === normalizePath(`${this.app.vault.configDir}/templates.json`)) void this.readTemplates(); }));
    this.register(() => document.body.setCssProps({ '--icor-ink-type': '' }));
    this.penSeenHere = this.app.loadLocalStorage(PEN_SEEN) === true;
    this.registerView(VIEW_INK, (leaf) => new InkView(leaf, this));
    this.addSettingTab(new InkSettingTab(this.app, this));

    this.addRibbonIcon('pen-line', 'New handwritten note', () => void this.newNote());
    // handwriting inside any note (1.9.0): a new handwritten note embedded where the cursor is, open in Ink beside it
    this.addCommand({ id: 'insert-here', name: 'Insert handwriting here', icon: 'pen-line', editorCallback: (editor, ctx) => void this.insertHere(editor, ctx.file ?? null) });
    this.registerEvent(this.app.workspace.on('editor-menu', (menu, editor, info) => {
      menu.addItem((i) => i.setTitle('Insert handwriting here').setIcon('pen-line').setSection('insert').onClick(() => void this.insertHere(editor, info.file ?? null)));
    }));
    // a double-click on ink embedded in any note opens it in Ink beside that note (1.9.0)
    this.registerDomEvent(document, 'dblclick', (ev) => this.onEmbedDoubleClick(ev));
    this.addCommand({ id: 'new-note', name: 'New handwritten note', icon: 'pen-line', callback: () => void this.newNote() });
    this.addCommand({
      id: 'open-in-ink',
      name: 'Open this handwritten note for writing',
      icon: 'pen-line',
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!view?.file || !this.isHandwriting(view.file)) return false;
        if (!checking) void this.openInInk(view.leaf, view.file);
        return true;
      },
    });
    const onInk = (id: string, name: string, run: (view: InkView) => Promise<void> | void, when: () => boolean = () => true) => this.addCommand({
      id, name,
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(InkView);
        if (!view?.file || !when()) return false;
        if (!checking) void run(view);
        return true;
      },
    });
    onInk('undo', 'Undo the last stroke', (v) => v.undo());
    onInk('redo', 'Redo', (v) => v.redo());
    onInk('open-beside', 'Open a note beside this handwritten note', (v) => this.openBeside(v));
    onInk('read-with-ai', 'Read this handwritten note with AI', (v) => this.readWithAI(v), () => canHandOver(chatApi(this.app)));
    onInk('to-text', 'Convert the handwriting to typed text', (v) => this.toText(v));
    onInk('link-as-context', 'Link this handwritten note as context', (v) => this.linkAsContext(v));
    onInk('archive', 'Archive this handwritten note', (v) => this.archive(v));
    onInk('name', 'Name this handwritten note', (v) => this.askName(v));
    onInk('process', 'Process this handwritten note', (v) => v.openProcess());
    onInk('focus', 'Focus on the page, hiding the rest of Obsidian', (v) => v.toggleFocus());
    onInk('copy-pen-data', "Copy the last stroke's pen data", (v) => v.copyPenLog());

    this.registerEvent(this.app.workspace.on('file-open', (file) => this.onFileOpen(file)));
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => { if (file instanceof TFile) void this.inkFollowsNote(file, oldPath); }));
    this.registerEvent(this.app.workspace.on('layout-change', () => this.dressNoteViews()));
    this.registerEvent(this.app.metadataCache.on('changed', () => this.dressNoteViews()));
    // a note marked processed while in the inbox is filed (1.19.2); only once the vault is loaded, never at start-up
    this.app.workspace.onLayoutReady(() => {
      this.registerEvent(this.app.metadataCache.on('changed', (file, _data, cache) => this.onProcessedChange(file, cache?.frontmatter)));
      // the sweep once the cache has read every note (a cold start resolves after the layout)
      if (this.app.metadataCache.resolvedLinks && Object.keys(this.app.metadataCache.resolvedLinks).length) this.sweepProcessed();
      else { const ref = this.app.metadataCache.on('resolved', () => { this.app.metadataCache.offref(ref); this.sweepProcessed(); }); this.registerEvent(ref); }
    });
    this.register(() => { for (const t of this.filing.values()) window.clearTimeout(t); this.filing.clear(); });
    this.registerEvent(this.app.workspace.on('file-menu', (menu, file) => {
      if (!(file instanceof TFile) || !this.isHandwriting(file)) return;
      menu.addItem((i) => i.setTitle('Open for writing').setIcon('pen-line').setSection('open')
        .onClick(() => void this.openInInk(this.app.workspace.getLeaf('tab'), file)));
    }));
    this.register(() => {
      this.app.workspace.iterateAllLeaves((leaf) => {
        if (leaf.view instanceof MarkdownView) this.noteActions.get(leaf.view)?.remove();
      });
    });
  }

  /** the shared ICOR kit, bound to this vault: the schema, folders, the type's colour, the daily folder */
  kit!: Kit;
  /** the core Templates setting's folder, where the note type's template is */
  private templatesFolder: string | null = null;

  private async readTemplates() {
    try {
      const raw = await this.app.vault.adapter.read(normalizePath(`${this.app.vault.configDir}/templates.json`));
      const folder = (JSON.parse(raw) as { folder?: unknown }).folder;
      this.templatesFolder = typeof folder === 'string' && folder.trim() ? folder.trim() : null;
    } catch { this.templatesFolder = null; }
  }

  /** The handwriting type's colour (input blue in 3.0) on Ink's own pen icons. */
  private paintTypeColour() {
    document.body.setCssProps({ '--icor-ink-type': this.kit.typeColor(TYPE)?.hex ?? '' });
  }

  /** Where Ink keeps things: a folder the member set, else the schema's, else the old names (`auto`: the schema's). */
  folders(auto = false): InkFolders {
    const f = foldersFrom(this.kit.schema(), { exists: (p) => !!this.app.vault.getAbstractFileByPath(p), daily: this.kit.dailyFolder(), templates: this.templatesFolder });
    if (auto) return f;
    const s = this.settings;
    return { ...f, inbox: chosen(s.inboxFolder, f.inbox), archive: chosen(s.archiveFolder, f.archive), ink: chosen(s.inkFolder, f.ink) };
  }

  /** True once a pen has written on this device. Kept per device (not in the synced settings): the iPad has seen the
   *  Pencil, the Mac has not, and a finger may still draw on a tablet that never had a pen. */
  penSeenHere = false;

  notePenSeen(): void {
    if (this.penSeenHere) return;
    this.penSeenHere = true;
    this.app.saveLocalStorage(PEN_SEEN, true);
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  /* ------------------------------------------------------------- what To text costs (1.3.1, see usage.ts) */

  /** This device's spending limits for reading with a key. */
  limits(): SpendLimits {
    return normaliseLimits(this.app.loadLocalStorage(LIMITS_KEY));
  }

  setLimits(l: SpendLimits): void {
    this.app.saveLocalStorage(LIMITS_KEY, normaliseLimits(l));
  }

  private usageCache: UsageRow[] | null = null;

  private get usagePath(): string {
    return normalizePath(`${this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`}/usage.jsonl`);
  }

  /** Every reading with a key on this device, from usage.jsonl. */
  async usageRows(): Promise<UsageRow[]> {
    if (this.usageCache) return this.usageCache;
    try {
      const a = this.app.vault.adapter;
      this.usageCache = (await a.exists(this.usagePath)) ? parseUsage(await a.read(this.usagePath)) : [];
    } catch {
      this.usageCache = [];
    }
    return this.usageCache;
  }

  private async recordUsage(row: UsageRow): Promise<void> {
    const rows = await this.usageRows();
    rows.push(row);
    try {
      const a = this.app.vault.adapter;
      const line = `${JSON.stringify(row)}\n`;
      if (await a.exists(this.usagePath)) await a.append(this.usagePath, line);
      else await a.write(this.usagePath, line);
    } catch (e) {
      console.warn('[icor-for-life-ink] could not record what To text cost', e);
    }
  }

  /** Whether To text here reads through ICOR Agents on a subscription (its api says so). */
  subscriptionHere(): boolean {
    return relayPlan(chatApi(this.app)).subscription;
  }

  isHandwriting(file: TFile): boolean {
    // a template has the type of the pages it makes but is not one (1.16.2)
    // the kit's type of a note: a template (type: handwriting too) is a form, not a page
    return file.extension === 'md' && this.kit.typeOf(file) === TYPE && !isTemplatePath(file.path, this.folders().templates);
  }

  /* ---------------------------------------------------------------- opening */

  private onFileOpen(file: TFile | null) {
    this.dressNoteViews();
    if (!file || !this.settings.openInInk || !this.isHandwriting(file)) return;
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view || view.file !== file) return;
    if (this.asNote.get(view.leaf) === file.path) return;
    void this.openInInk(view.leaf, file);
  }

  async openInInk(leaf: WorkspaceLeaf, file: TFile): Promise<void> {
    this.asNote.delete(leaf);
    const active = this.app.workspace.getMostRecentLeaf() === leaf;
    await leaf.setViewState({ type: VIEW_INK, state: { file: file.path }, active });
  }

  async openAsNote(leaf: WorkspaceLeaf): Promise<void> {
    const view = leaf.view;
    if (!(view instanceof InkView) || !view.file) return;
    await view.flush();
    this.asNote.set(leaf, view.file.path);
    await leaf.setViewState({ type: 'markdown', state: { file: view.file.path, mode: 'source' }, active: true });
  }

  /** A pen action on every note view that shows a handwritten note, and none on any other. */
  private dressNoteViews() {
    this.app.workspace.iterateAllLeaves((leaf) => {
      const view = leaf.view;
      if (!(view instanceof MarkdownView)) return;
      const want = !!view.file && this.isHandwriting(view.file);
      const have = this.noteActions.get(view);
      if (want && !have) {
        const action = view.addAction('pen-line', 'Open for writing', () => { if (view.file) void this.openInInk(view.leaf, view.file); });
        action.addClass('icor-ink__open');
        this.noteActions.set(view, action);
      } else if (!want && have) {
        have.remove();
        this.noteActions.delete(view);
      }
      if (this.asNote.has(leaf) && this.asNote.get(leaf) !== view.file?.path) this.asNote.delete(leaf);
      // a handwritten note opened in any tab (a background one too, where no file-open fires) opens in Ink
      if (want && view.file && this.settings.openInInk && !this.asNote.has(leaf) && !this.switching.has(leaf)) {
        const file = view.file;
        this.switching.add(leaf);
        void this.openInInk(leaf, file).finally(() => this.switching.delete(leaf));
      }
    });
  }

  /* ---------------------------------------------------------------- files */

  private async ensureFolder(path: string): Promise<void> {
    const parts = normalizePath(path).split('/');
    let at = '';
    for (const p of parts) {
      at = at ? `${at}/${p}` : p;
      const have = this.app.vault.getAbstractFileByPath(at);
      if (!have) await this.app.vault.createFolder(at);
      else if (!(have instanceof TFolder)) throw new Error(`${at} is a file, not a folder`);
    }
  }

  /** The first free path for `base` + `ext` in `folder`: "x.md", "x 2.md", …, with a name no other file of that kind
   *  has anywhere in the vault (1.19.2), so a link by name always finds this one. `self` (a file being moved) does not
   *  count against its own name. */
  private freePath(folder: string, base: string, ext: string, self?: TFile): string {
    const files = this.app.vault.getFiles();
    const name = freeName(base, (n) => !!this.app.vault.getAbstractFileByPath(normalizePath(`${folder}/${n}.${ext}`)) && this.app.vault.getAbstractFileByPath(normalizePath(`${folder}/${n}.${ext}`)) !== self
      || files.some((f) => f !== self && f.extension === ext && f.basename.toLowerCase() === n.toLowerCase()));
    return normalizePath(`${folder}/${name}.${ext}`);
  }

  async newNote(): Promise<void> {
    try {
      const note = await this.makeNote();
      await this.openInInk(this.app.workspace.getLeaf('tab'), note);
    } catch (e) {
      new Notice(`The handwritten note could not be made: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** A new handwritten note and its ink file, in the inbox. */
  private async makeNote(): Promise<TFile> {
    const s = this.settings, now = new Date();
    const where = this.folders();
    await this.ensureFolder(where.inbox);
    await this.ensureFolder(where.ink);
    const notePath = this.freePath(where.inbox, noteBase(now), 'md');
    const base = notePath.replace(/^.*\//, '').replace(/\.md$/, '');
    const inkPath = this.freePath(where.ink, base, 'svg');
    const inkName = inkPath.replace(/^.*\//, '');
    await this.app.vault.create(inkPath, toSvg(emptyDoc(s.mode, s.paper, s.size)));
    return this.app.vault.create(notePath, noteText({ inkName, mode: s.mode, paper: s.paper, size: s.size, created: day(now) }));
  }

  /* ---------------------------------------------------------------- in every note (1.9.0) */

  /** Insert handwriting here: a new handwritten note embedded at the cursor, so the drawing and, once read, its typed
   *  text show right in this note; Ink opens beside it to write. */
  async insertHere(editor: Editor, from: TFile | null): Promise<void> {
    try {
      const note = await this.makeNote();
      const link = from ? this.app.metadataCache.fileToLinktext(note, from.path, true) : note.basename;
      editor.replaceSelection(`![[${link}]]\n`);
      await this.openInInk(this.app.workspace.getLeaf('split', 'vertical'), note);
    } catch (e) {
      new Notice(`The handwriting could not be inserted: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** A double-click on ink embedded in a note (its picture, or the handwritten note itself) opens it in Ink. */
  private onEmbedDoubleClick(ev: MouseEvent) {
    const embed = ev.target instanceof HTMLElement ? ev.target.closest('.internal-embed') : null;
    const src = embed?.getAttribute('src');
    if (!src) return;
    const from = this.app.workspace.getActiveFile()?.path ?? '';
    const file = this.app.metadataCache.getFirstLinkpathDest(src.replace(/#.*$/, ''), from);
    if (!file) return;
    const note = file.extension === 'md' ? (this.isHandwriting(file) ? file : null) : file.extension === 'svg' ? this.noteForInk(file) : null;
    if (!note) return;
    ev.preventDefault();
    void this.openInInk(this.app.workspace.getLeaf('split', 'vertical'), note);
  }

  /** The handwritten note whose ink file this is. */
  noteForInk(ink: TFile): TFile | null {
    const links = this.app.metadataCache.resolvedLinks;
    for (const path in links) {
      if (!links[path]?.[ink.path]) continue;
      const f = this.app.vault.getAbstractFileByPath(path);
      if (f instanceof TFile && this.isHandwriting(f) && linkTarget(this.app.metadataCache.getFileCache(f)?.frontmatter?.ink_file) && this.app.metadataCache.getFirstLinkpathDest(linkTarget(this.app.metadataCache.getFileCache(f)?.frontmatter?.ink_file) ?? '', f.path) === ink) return f;
    }
    return null;
  }

  /** Link what the lasso holds to a note: a tap on that ink opens it, and the handwritten note lists the link. */
  linkSelection(view: InkView): void {
    const note = view.file;
    if (!note) return;
    new NotePicker(this.app, this.folders(), {
      placeholder: 'Link the selected writing to which note?',
      exclude: note,
      workbenchFirst: true,
      onPick: async (target) => {
        if (!target) return;
        view.linkSelection(this.app.metadataCache.fileToLinktext(target, note.path, true));
      },
    }).open();
  }

  /** Read what the lasso holds with AI and add the text to another note, with a link back to the handwriting. */
  sendSelection(view: InkView): void {
    const note = view.file;
    if (!note) return;
    new NotePicker(this.app, this.folders(), {
      placeholder: 'Send the selected writing, read as text, to which note?',
      exclude: note,
      workbenchFirst: true,
      onPick: async (target) => { if (target) await this.toText(view, target); },
    }).open();
  }

  /** The handwritten note's "Links in the ink" section, kept to what its ink links to now. */
  async syncInkLinks(note: TFile, links: string[]): Promise<void> {
    await this.app.vault.process(note, (text) => withInkLinks(text, links));
  }

  /** An ink file for a note that has none (its ink_file is empty or points nowhere), linked from the note. */
  async makeInkFile(note: TFile): Promise<TFile> {
    if (!this.isHandwriting(note)) throw new Error(`${note.path} is not a handwritten note`);
    const s = this.settings;
    const inkFolder = this.folders().ink;
    await this.ensureFolder(inkFolder);
    const path = this.freePath(inkFolder, note.basename, 'svg');
    const file = await this.app.vault.create(path, toSvg(emptyDoc(s.mode, s.paper, s.size)));
    await this.app.fileManager.processFrontMatter(note, (fm: Record<string, unknown>) => { fm.ink_file = `[[${file.name}]]`; });
    return file;
  }

  private linkTo(file: TFile, from: TFile): string {
    return `[[${this.app.metadataCache.fileToLinktext(file, from.path, true)}]]`;
  }

  /** The note some of this page went into, in `processed_into` (once), without marking the page processed. */
  private async addProcessedInto(note: TFile, into: TFile): Promise<void> {
    await this.app.fileManager.processFrontMatter(note, (fm: Record<string, unknown>) => {
      const list = Array.isArray(fm.processed_into) ? fm.processed_into.filter((v): v is string => typeof v === 'string') : [];
      const link = this.linkTo(into, note);
      if (!list.includes(link)) list.push(link);
      fm.processed_into = list;
    });
  }

  /** Processed: `processed: true` (and the note it went into), then filed in the handwriting type's folder when it
   *  still waits in the inbox (1.19.2), links intact. `always` (Archive) files it from anywhere. The folder it went
   *  to, or null when it stayed. */
  private async markProcessed(note: TFile, into?: TFile, always = false): Promise<string | null> {
    await this.app.fileManager.processFrontMatter(note, (fm: Record<string, unknown>) => {
      fm.processed = true;
      if (into) {
        const list = Array.isArray(fm.processed_into) ? fm.processed_into.filter((v): v is string => typeof v === 'string') : [];
        const link = this.linkTo(into, note);
        if (!list.includes(link)) list.push(link);
        fm.processed_into = list;
      }
    });
    return this.fileNote(note, always);
  }

  /** File a processed note in the handwriting type's folder (fileInto says whether), links intact. The folder, or null
   *  when it stays; a move that fails says so in a Notice and leaves the note where it is. */
  private async fileNote(note: TFile, always = false): Promise<string | null> {
    const folder = fileInto(note.parent?.path ?? '', this.folders(), always);
    if (!folder) return null;
    try {
      await this.ensureFolder(folder);
      await this.app.fileManager.renameFile(note, this.freePath(folder, note.basename, 'md', note));
      this.fileFailed.delete(note.path);
      return folder;
    } catch (e) {
      // said once per note, not again at every retry
      if (!this.fileFailed.has(note.path)) new Notice(`ICOR Handwriting could not file "${note.basename}" in ${folder}: ${e instanceof Error ? e.message : String(e)}. It stays in ${note.parent?.path ?? 'its folder'}.`);
      this.fileFailed.add(note.path);
      return FILE_FAILED;
    }
  }
  private fileFailed = new Set<string>();

  /** 1.19.2: a handwritten note marked processed anywhere (by your AI, by hand in its properties, on another device)
   *  while it still sits in the inbox is filed too, once it has been quiet for a few seconds: every change restarts
   *  the wait, so a note your AI is still writing in never moves under it. */
  private filing = new Map<string, number>();
  private onProcessedChange(file: TFile, fm: Record<string, unknown> | undefined): void {
    if (!fm || fm.type !== TYPE || fm.processed !== true) return;
    if (!fileInto(file.parent?.path ?? '', this.folders())) return;
    const at = file.path;
    const was = this.filing.get(at);
    if (was) window.clearTimeout(was);
    this.filing.set(at, window.setTimeout(() => void this.fileWhenQuiet(at), QUIET_MS));
  }

  private async fileWhenQuiet(at: string): Promise<void> {
    this.filing.delete(at);
    const now = this.app.vault.getAbstractFileByPath(at);
    if (!(now instanceof TFile)) return;
    const idle = Date.now() - now.stat.mtime;
    if (idle < QUIET_MS) { this.filing.set(at, window.setTimeout(() => void this.fileWhenQuiet(at), QUIET_MS - idle + 50)); return; }
    const cur = this.app.metadataCache.getFileCache(now)?.frontmatter;
    if (cur && cur.type === TYPE && cur.processed === true) await this.fileNote(now);
  }

  /** Once per start: the processed notes an earlier version left in the inbox. */
  private sweepProcessed(): void {
    const inbox = this.folders().inbox;
    for (const f of this.app.vault.getMarkdownFiles()) {
      if (!fileInto(f.parent?.path ?? '', { inbox, archive: this.folders().archive })) continue;
      this.onProcessedChange(f, this.app.metadataCache.getFileCache(f)?.frontmatter);
    }
  }

  /* ---------------------------------------------------------------- processing */

  processMenu(view: InkView, at: MouseEvent | { x: number; y: number } | null): void {
    const menu = new Menu();
    // a name that says what it holds, for later, for people and AI alike (1.15.5)
    menu.addItem((i) => i.setTitle('Name this note').setIcon('pencil').onClick(() => this.askName(view)));
    menu.addSeparator();
    menu.addItem((i) => i.setTitle('Open beside a note').setIcon('columns-2').onClick(() => void this.openBeside(view)));
    // only with ICOR Agents's api (1.16.2): without it the action is not offered
    if (canHandOver(chatApi(this.app))) menu.addItem((i) => i.setTitle('Read with AI').setIcon('sparkles').onClick(() => void this.readWithAI(view)));
    menu.addItem((i) => i.setTitle('Link as context').setIcon('link').onClick(() => void this.linkAsContext(view)));
    menu.addSeparator();
    menu.addItem((i) => i.setTitle('Archive').setIcon('archive').onClick(() => void this.archive(view)));
    if (at instanceof MouseEvent) menu.showAtMouseEvent(at);
    else menu.showAtPosition(at ?? { x: window.innerWidth / 2, y: 80 });
  }

  /** By hand: the ink stays where it is, the note you write in opens beside it. */
  async openBeside(view: InkView): Promise<void> {
    const note = view.file;
    if (!note) return;
    new NotePicker(this.app, this.folders(), {
      placeholder: 'Open which note beside the ink?',
      exclude: note,
      newLabel: 'New note from this handwriting',
      onPick: async (target) => {
        const file = target ?? (await this.newTypedNote(note));
        // a note you picked gets the ink embedded at its end, as a new one has it (1.19.2)
        if (target) await this.app.vault.process(target, (text) => withContext(text, this.app.metadataCache.fileToLinktext(note, target.path, true)));
        // the note you type into beside the ink, new or one you picked: processed into it, and filed (1.19.2)
        await view.flush();
        await this.markProcessed(note, file);
        await this.app.workspace.getLeaf('split', 'vertical').openFile(file);
      },
    }).open();
  }

  /** A new note that embeds the handwriting: made by ICOR Objects when it is there (1.16.2), else here, in the note
   *  type's folder from its template. */
  private async newTypedNote(from: TFile): Promise<TFile> {
    const title = `${from.basename.replace(NOTE_LABEL, 'Typed up').replace(/\s+/g, ' ').trim()}`;
    const objects = objectsApi(this.app);
    if (canCreate(objects)) {
      try {
        const made = await objects?.createObject?.('note', { title, fields: { note_type: 'other' }, body: withContext('', this.app.metadataCache.fileToLinktext(from, '', true)).trim() });
        const file = made ? this.app.vault.getAbstractFileByPath(made) : null;
        if (file instanceof TFile) return file;
      } catch (e) {
        console.warn('[icor-for-life-ink] ICOR Objects could not make the note; ICOR Handwriting makes it', e);
      }
    }
    const where = this.folders();
    const folder = where.notes;
    await this.ensureFolder(folder);
    const path = this.freePath(folder, title, 'md');
    const tpl = this.app.vault.getAbstractFileByPath(where.noteTemplate);
    let text = tpl instanceof TFile ? await this.app.vault.read(tpl) : '---\ntype: note\nnote_type: \ncreated: {{date}}\ntags: []\n---\n';
    // the template's own comments ("# meeting only - …") are for whoever fills it by hand, not for this note
    text = text.replace(/\{\{date\}\}/g, day(new Date())).replace(/^note_type:[^\n]*$/m, 'note_type: other').replace(/^([\w-]+:[^#\n]*?)\s+#[^\n]*$/gm, '$1');
    return this.app.vault.create(path, withContext(text, this.app.metadataCache.fileToLinktext(from, path, true)));
  }

  /** The ink as a PNG beside its SVG, for an AI to read: the whole page, or only `strokes`. */
  private async writePng(note: TFile, ink: TFile | null, png: ArrayBuffer): Promise<string> {
    const folder = ink?.parent?.path ?? this.folders().ink;
    await this.ensureFolder(folder);
    const pngPath = normalizePath(`${folder}/${(ink?.basename ?? note.basename)}.png`);
    const have = this.app.vault.getAbstractFileByPath(pngPath);
    if (have instanceof TFile) await this.app.vault.modifyBinary(have, png);
    else await this.app.vault.createBinary(pngPath, png);
    return pngPath;
  }

  /** To text (2026-11-30): the page, or what the lasso holds, read by an AI and shown right in Ink as typed text,
   *  then kept under ## AI Expansion as the AI's reading. On request only; the ink is never changed. Since 1.3.0 (feedback:
   *  "it needs to work stand alone") Ink asks the AI itself, with the person's own key from Obsidian's keychain. Since
   *  1.3.1 a subscription comes first: on a computer where ICOR Agents found Claude Code or Codex, its lead bot reads
   *  the picture there and nothing is spent from a key. A key's reading is checked against this device's spending limits
   *  before it goes out, and what it cost is recorded and shown. Without a key, on a computer where ICOR Agents can
   *  show its AI a picture, the lead bot reads it as before. */
  async toText(view: InkView, sendTo: TFile | null = null): Promise<void> {
    const note = view.file;
    if (!note) return;
    // ICOR Agents only through its public api (1.16.2): its relay, when it says its AI can open the picture
    // 1.18.0: one AI setup for the suite. Where ICOR Agents can read a picture, To text reads through it (on a
    // subscription or its own key); Ink's own key is for phones and tablets without it.
    const chat = chatApi(this.app);
    const plan = relayPlan(chat);
    const viaSubscription = plan.subscription;
    const viaChat = plan.canRelay;
    const own = viaChat ? null : this.ownReader();
    if (!own && !viaChat) {
      view.showText({ error: `To text reads your handwriting through ICOR Agents, or on a phone or tablet with your own AI key: turn on ICOR Agents, or add a key in ICOR Handwriting's settings, under Advanced.${this.settings.readKeys[this.settings.readWith] ? ` The key named "${this.settings.readKeys[this.settings.readWith]}" is not in this device's keychain yet.` : ''}` });
      return;
    }
    const { doc, ink } = await view.current();
    const strokes = view.targetStrokes();
    if (!strokes.length) { view.showText({ error: 'Nothing is written on this page yet.' }); return; }
    // the limits hold before anything is spent: an unpriced model cannot be counted, so it is refused while one is on
    const limits = this.limits();
    if (own) {
      if (limitsOn(limits) && !isPriced(own.provider, own.model)) { view.showText({ error: unpricedModelMessage(own.model) }); return; }
      const verdict = checkLimits(spendFrom(await this.usageRows()), limits);
      if (!verdict.ok) { view.showText({ error: verdict.message }); return; }
    }
    const scope = strokes.length < doc.strokes.length ? 'the selected handwriting' : 'the entire handwritten page';
    const destination = own ? PROVIDER[own.provider].name : 'your AI through ICOR Agents';
    const run = ++view.readRun;
    const confirmed = await new Promise<boolean>((resolve) => {
      const modal = new Modal(this.app);
      modal.titleEl.setText('Send handwriting for transcription?');
      modal.contentEl.createEl('p', { text: 'Send an image of ' + scope + ' to ' + destination + '. ' + (sendTo ? 'The text goes to ' + sendTo.basename + '.' : 'Review the text here before using it.') });
      const row = modal.contentEl.createDiv('modal-button-container');
      row.createEl('button', { text: 'Cancel' }).addEventListener('click', () => modal.close());
      row.createEl('button', { cls: 'mod-cta', text: 'Send image' }).addEventListener('click', () => { resolve(true); modal.close(); });
      modal.onClose = () => resolve(false);
      modal.open();
    });
    if (!confirmed || run !== view.readRun || view.file !== note) return;
    view.showText({ reading: true });
    const who = own ? PROVIDER[own.provider].name : 'your AI';
    let spent: UsageRow | null = null;
    try {
      const png = await renderPng(doc, strokes);
      let asked: Promise<string>;
      if (own) {
        const req = readRequest(own.provider, own.model, own.key, arrayBufferToBase64(png), transcribePrompt(null));
        asked = requestUrl({ url: req.url, method: 'POST', headers: req.headers, body: req.body, throw: false }).then(async (r) => {
          let json: unknown = null;
          try { json = r.json; } catch { json = null; }
          // recorded whatever the answer: tokens the provider counted are billed even when no text came back
          const used = tokensOf(own.provider, json);
          if (used) { spent = usageRow(own.provider, own.model, used, Date.now()); await this.recordUsage(spent); }
          return readAnswer(own.provider, r.status, json);
        });
      } else {
        const pngPath = await this.writePng(note, ink, png);
        if (!chat?.relay) throw new Error('ICOR Agents cannot be asked here');
        asked = chat.relay({ prompt: transcribePrompt(pngPath), notes: [pngPath] });
      }
      const typed = (await within(asked, WAIT_MS, `${who} did not answer within ${WAIT_MS / 60000} minutes.`, window)).trim();
      if (view.readRun !== run) return;
      if (!typed) throw new Error('the AI sent back no text');
      const when = day(new Date());
      await this.app.vault.process(note, (text) => withAiText(text, typed, when));
      // sent to another note too (1.9.0): there as a callout naming the handwritten note it came from
      if (sendTo) {
        await this.app.vault.process(sendTo, (text) => withSentText(text, typed, this.app.metadataCache.fileToLinktext(note, sendTo.path, true), when));
        // 1.19.2: the note it went into is listed; a selection is only part of the page, so the note is not processed
        await this.addProcessedInto(note, sendTo);
      }
      view.showText({ text: typed, suggest: nameSuggestion(note.basename, typed), note: sendTo ? `Read by ${who}, sent to ${sendTo.basename} and kept under AI Expansion` : `Read by ${who}, kept under AI Expansion`, cost: await this.costLines(spent, viaSubscription, limits, viaChat) });
    } catch (e) {
      if (view.readRun !== run) return;
      view.showText({ error: `It could not be read: ${e instanceof Error ? e.message : String(e)}`, cost: spent ? await this.costLines(spent, false, limits) : undefined });
    }
  }

  /** Under a reading: what it cost and where today and the month stand, or that the subscription paid for it. */
  private async costLines(row: UsageRow | null, viaSubscription: boolean, limits: SpendLimits, viaChat = false): Promise<string[]> {
    if (viaSubscription) return ['Through your subscription in ICOR Agents: nothing spent from your key.'];
    if (viaChat) return ['Through ICOR Agents: nothing spent from ICOR Handwriting\'s key.'];
    if (!row) return [];
    const spend = spendFrom(await this.usageRows());
    const verdict = checkLimits(spend, limits);
    return [readingLine(row), spendLine(spend, limits), ...(verdict.ok && verdict.warning ? [verdict.warning] : [])];
  }

  /** The AI chosen in the settings, when its key is in this device's keychain. */
  private ownReader(): { provider: Provider; model: string; key: string } | null {
    const provider = this.settings.readWith;
    const id = this.settings.readKeys[provider];
    const store = (this.app as unknown as { secretStorage?: { getSecret?(id: string): string | null } }).secretStorage;
    if (!id || typeof store?.getSecret !== 'function') return null;
    const key = (store.getSecret(id) ?? '').trim();
    if (!key) return null;
    return { provider, model: this.settings.readModels[provider] || PROVIDER[provider].model, key };
  }

  /** By AI, on request only: the ink as a PNG beside its SVG, handed to ICOR Agents with the skill to follow. */
  async readWithAI(view: InkView): Promise<void> {
    const note = view.file;
    if (!note) return;
    const chat = chatApi(this.app);
    if (!canHandOver(chat)) {
      new Notice('Read with AI needs ICOR Agents. Without it, ask your AI to follow the skill process-handwriting on this note.');
      return;
    }
    const { doc, ink } = await view.current();
    if (!doc.strokes.length) { new Notice('Nothing is written on this note yet.'); return; }
    try {
      const pngPath = await this.writePng(note, ink, await renderPng(doc));
      // the chat opens with the request ready; the person reads it and sends it (ICOR Agents never sends by itself)
      const opened = await chat?.openWith?.({ prompt: aiPrompt(note.path, pngPath), notes: [note.path, pngPath] });
      if (!opened) new Notice('ICOR Agents could not open a chat. Ask your AI to follow the skill process-handwriting on this note.');
    } catch (e) {
      new Notice(`The note could not be handed to ICOR Agents: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** The ink embedded at the end of another note (a Workbench brief, a project note), and the link kept on the ink. */
  async linkAsContext(view: InkView): Promise<void> {
    const note = view.file;
    if (!note) return;
    new NotePicker(this.app, this.folders(), {
      placeholder: 'Link the ink into which note?',
      exclude: note,
      workbenchFirst: true,
      onPick: async (target) => {
        if (!target) return;
        await this.app.vault.process(target, (text) => withContext(text, this.app.metadataCache.fileToLinktext(note, target.path, true)));
        await view.flush();
        const folder = await this.markProcessed(note, target);
        new Notice(folder && folder !== FILE_FAILED ? `Linked into ${target.basename} and filed in ${folder}` : `Linked into ${target.basename}`);
      },
    }).open();
  }

  /** Naming happens in the title (1.19.0, ICOR-77): the cursor goes there, the name after the date selected; Obsidian
   *  renames on ↵ or when the title is left, and inkFollowsNote keeps the ink file in step. No dialog. */
  askName(view: InkView): void {
    if (view.file) view.focusTitle();
  }

  /** The note renamed to its title, its date kept in front; its ink file follows (inkFollowsNote). */
  async nameNote(note: TFile, title: string): Promise<void> {
    const base = titled(note.basename, title);
    if (!base || base === note.basename) return;
    try {
      const path = this.freePath(note.parent?.path ?? '', base, 'md');
      await this.app.fileManager.renameFile(note, path);
    } catch (e) {
      new Notice(`The note could not be named: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** A handwritten note renamed (here, in the file list, anywhere): its ink file and the picture beside it take the
   *  same name when they still carried the old one, so a drawing is never "Handwritten note 3" beside a note with a
   *  name of its own (1.15.5). Obsidian keeps the links. */
  private async inkFollowsNote(file: TFile, oldPath: string) {
    if (file.extension !== 'md') return;
    const oldBase = oldPath.replace(/^.*\//, '').replace(/\.md$/, '');
    if (oldBase === file.basename) return;
    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
    if (!isHandwritingNote(fm)) return;
    const target = linkTarget(fm?.ink_file);
    const ink = target ? this.app.metadataCache.getFirstLinkpathDest(target, file.path) : null;
    if (!(ink instanceof TFile)) return;
    const next = inkFollows(oldBase, file.basename, ink.basename);
    if (!next) return;
    // a moment first: when Sync brings a rename made on another device, it brings the ink file's rename too
    await new Promise((r) => window.setTimeout(r, 1500));
    const folder = ink.parent?.path ?? '';
    const svgPath = normalizePath(`${folder}/${next}.svg`), pngPath = normalizePath(`${folder}/${next}.png`);
    if (!this.app.vault.getAbstractFileByPath(ink.path) || this.app.vault.getAbstractFileByPath(svgPath)) return;
    const png = this.app.vault.getAbstractFileByPath(normalizePath(`${folder}/${ink.basename}.png`));
    try {
      await this.app.fileManager.renameFile(ink, svgPath);
      if (png instanceof TFile && !this.app.vault.getAbstractFileByPath(pngPath)) await this.app.fileManager.renameFile(png, pngPath);
    } catch (e) {
      new Notice(`The ink file kept its old name: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** Processed: the note is marked so and filed in its home folder, links intact. */
  async archive(view: InkView): Promise<void> {
    const note = view.file;
    if (!note) return;
    await view.flush();
    const folder = await this.markProcessed(note, undefined, true);
    if (folder !== FILE_FAILED) new Notice(folder ? `Archived to ${folder}` : 'Marked as processed');
  }
}
