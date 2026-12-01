/* ICOR Ink: handwritten notes in Obsidian. A note is a markdown file of type `handwriting` that lands in the inbox;
 * its strokes are an SVG in 10 Files/Images/Handwriting. Open it and it opens in Ink, a notebook or a canvas on its
 * paper. Process it by hand (beside a normal note) or, on request only, by AI through ICOR AI Chat; then link it as
 * context or archive it.
 *
 * What it touches: the notes it makes, the SVG and PNG beside each, a note's properties when you change its paper or
 * process it, and the end of a note you link it into (one embed line). Its one network request is To text's: a
 * picture of the page to the AI the person chose, with their own key (see reader.ts), counted against the spending
 * limits in usage.ts and recorded in usage.jsonl in Ink's own folder. Read with AI hands the note to ICOR AI Chat,
 * which is its own plugin with its own settings. */
import { MarkdownView, Menu, Notice, Platform, Plugin, TFile, TFolder, arrayBufferToBase64, normalizePath, requestUrl } from 'obsidian';
import type { Editor, WorkspaceLeaf } from 'obsidian';
import { CHAT_ENGINE_KEY, WAIT_MS, aiSeesPictures, subscriptionFound, within } from './ask';
import { emptyDoc } from './model';
import { NOTE_LABEL, TYPE, aiPrompt, day, linkTarget, noteBase, noteText, transcribePrompt, withAiText, withContext, withInkLinks, withSentText } from './note';
import { NotePicker } from './picker';
import { PROVIDER, readAnswer, readRequest } from './reader';
import type { Provider } from './reader';
import { renderPng } from './render';
import { DEFAULT_SETTINGS, InkSettingTab, normaliseSettings } from './settings';
import type { InkSettings } from './settings';
import { toSvg } from './svg';
import { LIMITS_KEY, checkLimits, isPriced, limitsOn, normaliseLimits, parseUsage, readingLine, spendFrom, spendLine, tokensOf, unpricedModelMessage, usageRow } from './usage';
import type { SpendLimits, UsageRow } from './usage';
import { InkView, VIEW_INK } from './view';

const CHAT_PLUGIN = 'icor-for-life-chat';
const PEN_SEEN = 'icor-ink-pen-seen';

/** ICOR AI Chat's stable way in (its session, 2026-11-30): a fresh chat that sends `handover` once, as the first message. */
interface ChatPlugin {
  openChat(resumeSessionId?: string, provider?: string, opts?: { handover?: string }): Promise<void>;
  /** sends a message into a bot's own chat and resolves with its answer */
  relayToBot?(id: string, message: string): Promise<string>;
  bots?: { lead?: { id: string; name?: string } | null };
  /** whether the AI it talks to on this device can see a picture, when it says so itself */
  canSeeImages?(): boolean;
  /** 1.0.5: the subscription runtimes found on this computer, and whether each is signed in (see ask.ts) */
  detectedProviders?(): Array<{ id: string }>;
  detections?: Record<string, { signedIn?: boolean } | undefined>;
}

export default class InkPlugin extends Plugin {
  override settings: InkSettings = { ...DEFAULT_SETTINGS };
  /** leaves the member switched to the note itself; they stay a note until another file opens in them */
  private asNote = new WeakMap<WorkspaceLeaf, string>();
  /** the "Open in Ink" action on a note view showing a handwritten note */
  private noteActions = new WeakMap<MarkdownView, HTMLElement>();
  /** leaves on their way to Ink, so a second layout change does not switch them twice */
  private switching = new WeakSet<WorkspaceLeaf>();

  override async onload(): Promise<void> {
    this.settings = normaliseSettings(await this.loadData());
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
      name: 'Open this handwritten note in Ink',
      icon: 'pen-line',
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!view?.file || !this.isHandwriting(view.file)) return false;
        if (!checking) void this.openInInk(view.leaf, view.file);
        return true;
      },
    });
    const onInk = (id: string, name: string, run: (view: InkView) => Promise<void> | void) => this.addCommand({
      id, name,
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(InkView);
        if (!view?.file) return false;
        if (!checking) void run(view);
        return true;
      },
    });
    onInk('undo', 'Undo the last stroke', (v) => v.undo());
    onInk('redo', 'Redo', (v) => v.redo());
    onInk('open-beside', 'Open a note beside this handwritten note', (v) => this.openBeside(v));
    onInk('read-with-ai', 'Read this handwritten note with AI', (v) => this.readWithAI(v));
    onInk('to-text', 'Convert the handwriting to typed text', (v) => this.toText(v));
    onInk('link-as-context', 'Link this handwritten note as context', (v) => this.linkAsContext(v));
    onInk('archive', 'Archive this handwritten note', (v) => this.archive(v));
    onInk('focus', 'Focus on the page, hiding the rest of Obsidian', (v) => v.toggleFocus());
    onInk('copy-pen-data', "Copy the last stroke's pen data", (v) => v.copyPenLog());

    this.registerEvent(this.app.workspace.on('file-open', (file) => this.onFileOpen(file)));
    this.registerEvent(this.app.workspace.on('layout-change', () => this.dressNoteViews()));
    this.registerEvent(this.app.metadataCache.on('changed', () => this.dressNoteViews()));
    this.registerEvent(this.app.workspace.on('file-menu', (menu, file) => {
      if (!(file instanceof TFile) || !this.isHandwriting(file)) return;
      menu.addItem((i) => i.setTitle('Open in Ink').setIcon('pen-line').setSection('open')
        .onClick(() => void this.openInInk(this.app.workspace.getLeaf('tab'), file)));
    }));
    this.register(() => {
      this.app.workspace.iterateAllLeaves((leaf) => {
        if (leaf.view instanceof MarkdownView) this.noteActions.get(leaf.view)?.remove();
      });
    });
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

  /** Whether ICOR AI Chat found a subscription on this computer that To text can read through. */
  subscriptionHere(): boolean {
    const chat = this.chatPlugin();
    return !!chat?.relayToBot && !!chat.bots?.lead && subscriptionFound(chat, Platform.isDesktopApp);
  }

  isHandwriting(file: TFile): boolean {
    return file.extension === 'md' && this.app.metadataCache.getFileCache(file)?.frontmatter?.type === TYPE;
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
        this.noteActions.set(view, view.addAction('pen-line', 'Open in Ink', () => { if (view.file) void this.openInInk(view.leaf, view.file); }));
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

  /** The first free path for `base` + `ext` in `folder`: "x.md", "x 2.md", … */
  private freePath(folder: string, base: string, ext: string): string {
    for (let n = 1; ; n++) {
      const p = normalizePath(`${folder}/${base}${n > 1 ? ` ${n}` : ''}.${ext}`);
      if (!this.app.vault.getAbstractFileByPath(p)) return p;
    }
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
    await this.ensureFolder(s.inboxFolder);
    await this.ensureFolder(s.inkFolder);
    const notePath = this.freePath(s.inboxFolder, noteBase(now), 'md');
    const base = notePath.replace(/^.*\//, '').replace(/\.md$/, '');
    const inkPath = this.freePath(s.inkFolder, base, 'svg');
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
    new NotePicker(this.app, {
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
    new NotePicker(this.app, {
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
    await this.ensureFolder(s.inkFolder);
    const path = this.freePath(s.inkFolder, note.basename, 'svg');
    const file = await this.app.vault.create(path, toSvg(emptyDoc(s.mode, s.paper, s.size)));
    await this.app.fileManager.processFrontMatter(note, (fm: Record<string, unknown>) => { fm.ink_file = `[[${file.name}]]`; });
    return file;
  }

  private linkTo(file: TFile, from: TFile): string {
    return `[[${this.app.metadataCache.fileToLinktext(file, from.path, true)}]]`;
  }

  private async markProcessed(note: TFile, into?: TFile) {
    await this.app.fileManager.processFrontMatter(note, (fm: Record<string, unknown>) => {
      fm.processed = true;
      if (into) {
        const list = Array.isArray(fm.processed_into) ? fm.processed_into.filter((v): v is string => typeof v === 'string') : [];
        const link = this.linkTo(into, note);
        if (!list.includes(link)) list.push(link);
        fm.processed_into = list;
      }
    });
  }

  /* ---------------------------------------------------------------- processing */

  processMenu(view: InkView, ev: MouseEvent): void {
    const menu = new Menu();
    menu.addItem((i) => i.setTitle('Open beside a note').setIcon('columns-2').onClick(() => void this.openBeside(view)));
    menu.addItem((i) => i.setTitle('Read with AI').setIcon('sparkles').onClick(() => void this.readWithAI(view)));
    menu.addItem((i) => i.setTitle('Link as context').setIcon('link').onClick(() => void this.linkAsContext(view)));
    menu.addSeparator();
    menu.addItem((i) => i.setTitle('Archive').setIcon('archive').onClick(() => void this.archive(view)));
    menu.showAtMouseEvent(ev);
  }

  /** By hand: the ink stays where it is, the note you write in opens beside it. */
  async openBeside(view: InkView): Promise<void> {
    const note = view.file;
    if (!note) return;
    new NotePicker(this.app, {
      placeholder: 'Open which note beside the ink?',
      exclude: note,
      newLabel: 'New note from this handwriting',
      onPick: async (target) => {
        const file = target ?? (await this.newTypedNote(note));
        if (!target) await this.markProcessed(note, file);
        await this.app.workspace.getLeaf('split', 'vertical').openFile(file);
      },
    }).open();
  }

  /** A new note in 04 Notes that embeds the handwriting, from the vault's note template when it has one. */
  private async newTypedNote(from: TFile): Promise<TFile> {
    const folder = '04 Notes';
    await this.ensureFolder(folder);
    const title = `${from.basename.replace(NOTE_LABEL, 'Typed up').replace(/\s+/g, ' ').trim()}`;
    const path = this.freePath(folder, title, 'md');
    const tpl = this.app.vault.getAbstractFileByPath('_System/Templates/note.md');
    let text = tpl instanceof TFile ? await this.app.vault.read(tpl) : '---\ntype: note\nnote_type: \ncreated: {{date}}\ntags: []\n---\n';
    // the template's own comments ("# meeting only - …") are for whoever fills it by hand, not for this note
    text = text.replace(/\{\{date\}\}/g, day(new Date())).replace(/^note_type:[^\n]*$/m, 'note_type: other').replace(/^([\w-]+:[^#\n]*?)\s+#[^\n]*$/gm, '$1');
    return this.app.vault.create(path, withContext(text, from.basename));
  }

  /** AI Chat's plugin, when it is loaded. Obsidian has no public way to reach another plugin, so this reads the app's
   *  plugin list and checks the one method Ink uses. */
  private chatPlugin(): ChatPlugin | null {
    const plugins = (this.app as unknown as { plugins?: { plugins?: Record<string, unknown> } }).plugins?.plugins;
    const chat = plugins?.[CHAT_PLUGIN] as Partial<ChatPlugin> | undefined;
    return chat && typeof chat.openChat === 'function' ? (chat as ChatPlugin) : null;
  }

  private async chatIsOn(): Promise<boolean> {
    try {
      const raw = await this.app.vault.adapter.read(normalizePath(`${this.app.vault.configDir}/community-plugins.json`));
      const list: unknown = JSON.parse(raw);
      return Array.isArray(list) && list.includes(CHAT_PLUGIN);
    } catch {
      return false;
    }
  }

  /** The ink as a PNG beside its SVG, for an AI to read: the whole page, or only `strokes`. */
  private async writePng(note: TFile, ink: TFile | null, png: ArrayBuffer): Promise<string> {
    const folder = ink?.parent?.path ?? this.settings.inkFolder;
    await this.ensureFolder(folder);
    const pngPath = normalizePath(`${folder}/${(ink?.basename ?? note.basename)}.png`);
    const have = this.app.vault.getAbstractFileByPath(pngPath);
    if (have instanceof TFile) await this.app.vault.modifyBinary(have, png);
    else await this.app.vault.createBinary(pngPath, png);
    return pngPath;
  }

  /** To text (Tom, 2026-11-30): the page, or what the lasso holds, read by an AI and shown right in Ink as typed text,
   *  then kept under ## AI Expansion as the AI's reading. On request only; the ink is never changed. Since 1.3.0 (Tom:
   *  "it needs to work stand alone") Ink asks the AI itself, with the person's own key from Obsidian's keychain. Since
   *  1.3.1 a subscription comes first: on a computer where ICOR AI Chat found Claude Code or Codex, its lead bot reads
   *  the picture there and nothing is spent from a key. A key's reading is checked against this device's spending limits
   *  before it goes out, and what it cost is recorded and shown. Without a key, on a computer where ICOR AI Chat can
   *  show its AI a picture, the lead bot reads it as before. */
  async toText(view: InkView, sendTo: TFile | null = null): Promise<void> {
    const note = view.file;
    if (!note) return;
    const chat = this.chatPlugin();
    const lead = chat?.bots?.lead ?? null;
    const canRelay = !!chat?.relayToBot && !!lead;
    const viaSubscription = canRelay && subscriptionFound(chat, Platform.isDesktopApp);
    const own = viaSubscription ? null : this.ownReader();
    const viaChat = viaSubscription || (!own && canRelay && aiSeesPictures({
      mobile: Platform.isMobile,
      stored: this.app.loadLocalStorage(CHAT_ENGINE_KEY),
      // not chat.canSeeImages(): that says a picture attached in the chat reaches the AI, but a relay carries text only,
      // with the picture's path, and only an engine that can open a file as a picture reads it (not the own-key one)
      says: undefined,
    }));
    if (!own && !viaChat) {
      view.showText({ error: `To text reads your handwriting with your own AI key: add a key for Claude, Gemini or GPT in Ink's settings, under Reading handwriting.${this.settings.readKeys[this.settings.readWith] ? ` The key named "${this.settings.readKeys[this.settings.readWith]}" is not in this device's keychain yet.` : ''}` });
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
    const run = ++view.readRun;
    view.showText({ reading: true });
    const who = own ? PROVIDER[own.provider].name : (lead?.name ?? 'your AI');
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
        asked = chat!.relayToBot!(lead!.id, transcribePrompt(pngPath));
      }
      const typed = (await within(asked, WAIT_MS, `${who} did not answer within ${WAIT_MS / 60000} minutes.`, window)).trim();
      if (view.readRun !== run) return;
      if (!typed) throw new Error('the AI sent back no text');
      const when = day(new Date());
      await this.app.vault.process(note, (text) => withAiText(text, typed, when));
      // sent to another note too (1.9.0): there as a callout naming the handwritten note it came from
      if (sendTo) await this.app.vault.process(sendTo, (text) => withSentText(text, typed, this.app.metadataCache.fileToLinktext(note, sendTo.path, true), when));
      view.showText({ text: typed, note: sendTo ? `Read by ${who}, sent to ${sendTo.basename} and kept under AI Expansion` : `Read by ${who}, kept under AI Expansion`, cost: await this.costLines(spent, viaSubscription, limits) });
    } catch (e) {
      if (view.readRun !== run) return;
      view.showText({ error: `It could not be read: ${e instanceof Error ? e.message : String(e)}`, cost: spent ? await this.costLines(spent, false, limits) : undefined });
    }
  }

  /** Under a reading: what it cost and where today and the month stand, or that the subscription paid for it. */
  private async costLines(row: UsageRow | null, viaSubscription: boolean, limits: SpendLimits): Promise<string[]> {
    if (viaSubscription) return ['Through your subscription in ICOR AI Chat: nothing spent from your key.'];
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

  /** By AI, on request only: the ink as a PNG beside its SVG, handed to ICOR AI Chat with the skill to follow. */
  async readWithAI(view: InkView): Promise<void> {
    const note = view.file;
    if (!note) return;
    if (!(await this.chatIsOn())) {
      new Notice('Read with AI needs ICOR AI Chat. Without it, ask your AI to follow the skill process-handwriting on this note.');
      return;
    }
    const { doc, ink } = await view.current();
    if (!doc.strokes.length) { new Notice('Nothing is written on this note yet.'); return; }
    try {
      const pngPath = await this.writePng(note, ink, await renderPng(doc));
      const chat = this.chatPlugin();
      if (!chat) { new Notice('ICOR AI Chat is not loaded. Turn it on, or ask your AI to follow the skill process-handwriting on this note.'); return; }
      await chat.openChat(undefined, undefined, { handover: aiPrompt(note.path, pngPath) });
    } catch (e) {
      new Notice(`The note could not be handed to AI Chat: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** The ink embedded at the end of another note (a Workbench brief, a project note), and the link kept on the ink. */
  async linkAsContext(view: InkView): Promise<void> {
    const note = view.file;
    if (!note) return;
    new NotePicker(this.app, {
      placeholder: 'Link the ink into which note?',
      exclude: note,
      workbenchFirst: true,
      onPick: async (target) => {
        if (!target) return;
        await this.app.vault.process(target, (text) => withContext(text, note.basename));
        await this.markProcessed(note, target);
        new Notice(`Linked into ${target.basename}`);
      },
    }).open();
  }

  /** Processed: the note is marked so and filed in its home folder, links intact. */
  async archive(view: InkView): Promise<void> {
    const note = view.file;
    if (!note) return;
    await view.flush();
    await this.markProcessed(note);
    const folder = this.settings.archiveFolder;
    if (note.parent?.path === normalizePath(folder)) { new Notice('Marked as processed'); return; }
    await this.ensureFolder(folder);
    const path = this.freePath(folder, note.basename, 'md');
    await this.app.fileManager.renameFile(note, path);
    new Notice(`Archived to ${folder}`);
  }
}
