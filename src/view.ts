/* The Ink view: one handwritten note, drawn on its paper. It is a FileView of the note's markdown file, so
 * Obsidian (and ICOR Objects' Connections) know which note is open; the strokes live in the SVG the note links to.
 *
 * Input is pointer events only, so the same code serves an Apple Pencil on Obsidian for iPad, a mouse and a trackpad.
 * Palm rejection: once a pen has touched the paper, a touch never draws again in this view; it scrolls, and two
 * fingers pinch. Before that, a finger draws when the setting says so.
 *
 * Two canvases: the paper and the saved ink below, the stroke being drawn (and the lasso) above, so a new stroke never
 * redraws the page. Each saved stroke's Path2D is kept, and only strokes in view are painted. */
import { FileView, Menu, Notice, Platform, TFile, parseYaml, setIcon } from 'obsidian';
import type { WorkspaceLeaf } from 'obsidian';
import { boxesMeet, hitsStroke, inBox, lassoSelect, strokeBox, unionBox } from './geometry';
import type { Box } from './geometry';
import { History, apply as applyStep, removeStep } from './history';
import type { Step } from './history';
import { COLOURS, PAPERS, WIDTHS, emptyDoc, isMode, isPaper, isPicked, newId, paperSize, picked, roundPts } from './model';
import type { Colour, InkDoc, Kind, Mode, Paper, Stroke, StrokeColour } from './model';
import { mergeStrokes } from './merge';
import { recognise } from './shapes';
import { altitudeOf, fingerDraws, inkPressure, pans, tapAction, toolFor } from './input';
import type { Tool } from './input';
import { isHandwritingNote, linkTarget } from './note';
import { drawPath } from './outline';
import { notebookHeight, paperMarks } from './paper';
import { MODE_WORDS, PAPER_WORDS } from './settings';
import { PENCIL_ALPHA, fromSvg, toSvg } from './svg';
import type InkPlugin from './main';

export const VIEW_INK = 'icor-for-life-ink';

const TOOL_WORDS: Record<Tool, { label: string; icon: string; key: string }> = {
  pen: { label: 'Pen', icon: 'pen-line', key: 'P' },
  eraser: { label: 'Eraser', icon: 'eraser', key: 'E' },
  lasso: { label: 'Lasso', icon: 'lasso', key: 'L' },
  hand: { label: 'Hand, to move the page', icon: 'hand', key: 'H' },
};
/** The ink types in the toolbar (Tom, 2026-11-30): each writes with the pen tool. */
const KIND_WORDS: Record<Kind, { label: string; icon: string; key: string }> = {
  pen: { label: 'Pen', icon: 'pen-line', key: 'P' },
  pencil: { label: 'Pencil', icon: 'pencil', key: 'N' },
  ink: { label: 'Ink, a fountain pen', icon: 'pen-tool', key: 'I' },
};
/** How long the pen rests at the end of a stroke before it snaps to a shape, and how far it may wander (screen px). */
const HOLD_MS = 500;
const HOLD_SLACK = 3;
const WIDTH_WORDS = ['Fine', 'Medium', 'Bold'];
const COLOUR_WORDS: Record<Colour, string> = { ink: 'Ink', blue: 'Blue', red: 'Red', green: 'Green' };
const SIZE_CHOICES = [16, 24, 32, 40, 48];
const ERASER_RADIUS = 10;
const SAVE_AFTER = 700;
const PAD = 24;

interface Theme { page: string; desk: string; line: string; dot: string; sel: string; ink: Record<Colour, string> }
interface Gesture { kind: 'pan' | 'pinch'; startCam: { x: number; y: number; z: number }; sx: number; sy: number; dist: number }

export class InkView extends FileView {
  override allowNoFile = false;
  override navigation = true;

  private doc: InkDoc = emptyDoc();
  private inkFile: TFile | null = null;
  private lastWritten = '';
  /** the strokes of the file as last read or written here: what a merge with another device's file starts from */
  private synced: Stroke[] = [];
  /** the note names an ink file this device does not have yet (Sync brought the note first) */
  private waiting = false;
  private dirty = false;
  private saveTimer: number | null = null;
  private readOnly = false;
  private history = new History();
  private cache = new Map<string, { path: Path2D; box: Box; stroke: Stroke }>();

  private stage!: HTMLElement;
  private base!: HTMLCanvasElement;
  private live!: HTMLCanvasElement;
  private bar!: HTMLElement;
  private statusEl!: HTMLElement;
  private theme: Theme | null = null;

  private cam = { x: -PAD, y: -PAD, z: 1 };
  private size = { w: 0, h: 0, dpr: 1 };
  private fitted = false;

  private tool: Tool = 'pen';
  private colour: StrokeColour = 'ink';
  private kind: Kind = 'pen';
  private width: number = WIDTHS[1];
  private toText: HTMLButtonElement | null = null;
  /** which To text request is the current one: a new request or Close moves it on, so a late answer is dropped */
  readRun = 0;
  private textPanel: HTMLElement | null = null;
  private grains = new Map<string, CanvasPattern>();
  /** the shape converter: when the pen is held still this long at the end of a stroke, the stroke becomes a shape */
  private holdTimer: number | null = null;
  private holdAt: { x: number; y: number } | null = null;
  /** the points the browser predicts the pen will reach next: drawn ahead of the stroke, never saved */
  private predicted: number[] = [];
  /** a multi-finger touch that may be a tap (undo, redo) */
  private tap: { start: number; fingers: number; moved: number; origin: Map<number, { x: number; y: number }> } | null = null;
  private spaceDown = false;

  /** the stroke being drawn; `rough` is set once it has snapped to a shape, and keeps the stroke as drawn */
  private drawing: { id: number; stroke: Stroke; rough?: Stroke } | null = null;
  private erasing: { id: number; ids: Set<string> } | null = null;
  private lasso: { id: number; loop: number[] } | null = null;
  private moving: { id: number; x: number; y: number; dx: number; dy: number } | null = null;
  private selection = new Set<string>();
  private touches = new Map<number, { x: number; y: number }>();
  private gesture: Gesture | null = null;
  private panning: { id: number; x: number; y: number; cam: { x: number; y: number } } | null = null;
  private hover: { x: number; y: number; pen: boolean } | null = null;
  private frame = 0;

  constructor(leaf: WorkspaceLeaf, private plugin: InkPlugin) {
    super(leaf);
  }

  getViewType(): string { return VIEW_INK; }
  override getIcon(): string { return 'pen-line'; }
  override getDisplayText(): string { return this.file?.basename ?? 'Handwritten note'; }
  /* false, though Ink shows .md files: Obsidian reuses a view that accepts a file's extension when another file
     opens in its tab, and every other note must open as a note, never in Ink. Ink is only ever asked for by name. */
  override canAcceptExtension(): boolean { return false; }

  override async onOpen(): Promise<void> {
    const root = this.contentEl;
    root.empty();
    root.addClass('icor-ink');
    root.setAttr('data-ink-plugin', '');
    this.stage = root.createDiv({ cls: 'icor-ink__stage' });
    this.base = this.stage.createEl('canvas', { cls: 'icor-ink__base' });
    this.live = this.stage.createEl('canvas', { cls: 'icor-ink__live' });
    this.stage.tabIndex = 0;
    this.bar = root.createDiv({ cls: 'icor-ink__bar ik-float' });
    this.statusEl = root.createDiv({ cls: 'icor-ink__status ik-meta' });

    this.addAction('file-text', 'Open as note', () => void this.plugin.openAsNote(this.leaf));
    // the live layer is drawn on every pen move: a low-latency canvas where the browser has one (Chromium; WebKit
    // ignores the hint), asked for before any other context
    this.live.getContext('2d', { desynchronized: true });
    // To text, bottom left (Tom, 2026-11-30, where the double-tap stand-in was): the page, or what the lasso holds,
    // read by the person's own AI and shown right here as typed text
    this.toText = root.createEl('button', { cls: 'icor-ink__totext ik-btn ik-float', attr: { type: 'button', 'aria-label': 'Convert the handwriting to typed text' } });
    setIcon(this.toText.createSpan({ cls: 'icor-ink__totext-icon' }), 'scan-text');
    this.toText.createSpan({ text: 'To text' });
    this.toText.addEventListener('click', () => void this.plugin.toText(this));

    this.wireInput();
    // resized on the next frame: sizing the canvases inside the observer's own callback loops it
    const ro = new ResizeObserver(() => window.requestAnimationFrame(() => this.resize()));
    ro.observe(this.stage);
    this.register(() => ro.disconnect());
    this.registerEvent(this.app.workspace.on('css-change', () => { this.theme = null; this.grains.clear(); this.paint(); }));
    this.registerEvent(this.app.vault.on('modify', (f) => { if (f === this.inkFile) void this.onInkChanged(); }));
    this.registerEvent(this.app.vault.on('create', (f) => this.onFileArrived(f)));
    this.registerEvent(this.app.vault.on('rename', (f) => this.onFileArrived(f)));
    this.registerEvent(this.app.metadataCache.on('resolved', () => { if (this.waiting && this.file) this.onFileArrived(this.resolveInkOf(this.file)); }));
    this.registerEvent(this.app.metadataCache.on('changed', (f) => { if (f === this.file) this.onPropsChanged(); }));
    this.drawBar();
  }

  override async onClose(): Promise<void> {
    await this.flush();
  }

  /* ---------------------------------------------------------------- the file */

  override async onLoadFile(file: TFile): Promise<void> {
    this.history.clear();
    this.selection.clear();
    this.fitted = false;
    this.readOnly = false;
    const fm = await this.frontmatter(file);
    // only a handwritten note opens here: anything else goes back to being a note, and nothing is written to it
    if (!isHandwritingNote(fm)) {
      this.readOnly = true;
      this.doc = emptyDoc();
      window.setTimeout(() => void this.leaf.setViewState({ type: 'markdown', state: { file: file.path } }), 0);
      return;
    }
    let ink = this.resolveInk(file, fm.ink_file);
    if (!ink && linkTarget(fm.ink_file)) {
      // the note names its ink file, but it is not on this device yet: Sync carries the note and its SVG one by one.
      // A new file here would be empty, and could win over the drawing on the other device, so wait for the real one
      this.inkFile = null;
      this.waiting = true;
      this.readOnly = true;
      this.doc = emptyDoc(this.plugin.settings.mode, this.plugin.settings.paper, this.plugin.settings.size);
      this.synced = [];
      this.takeProps(fm);
      this.rebuildCache();
      this.fit();
      this.drawBar();
      this.paint();
      this.setStatus('Waiting for the ink to arrive through Sync…');
      return;
    }
    this.waiting = false;
    this.setStatus('');
    if (!ink) ink = await this.plugin.makeInkFile(file);
    this.inkFile = ink;
    const text = await this.app.vault.read(ink);
    const parsed = text.trim() ? fromSvg(text) : null;
    if (text.trim() && !parsed) {
      // the linked SVG is not an ink file: show nothing and never write over it
      this.readOnly = true;
      this.doc = emptyDoc();
      new Notice(`${ink.name} is not an ICOR Ink file, so it is shown read-only and never changed.`);
    } else {
      this.doc = parsed ?? emptyDoc(this.plugin.settings.mode, this.plugin.settings.paper, this.plugin.settings.size);
    }
    this.synced = this.doc.strokes.slice();
    this.lastWritten = text;
    this.takeProps(fm);
    this.rebuildCache();
    this.fit();
    this.drawBar();
    this.paint();
  }

  override async onUnloadFile(): Promise<void> {
    await this.flush();
    this.inkFile = null;
  }

  private async frontmatter(file: TFile): Promise<Record<string, unknown>> {
    const cached = this.app.metadataCache.getFileCache(file)?.frontmatter;
    if (cached) return cached;
    const text = await this.app.vault.cachedRead(file);
    const m = /^---\n([\s\S]*?)\n---/.exec(text);
    try {
      const parsed: unknown = m ? parseYaml(m[1] ?? '') : null;
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch { return {}; }
  }

  private resolveInkOf(file: TFile): TFile | null {
    return this.resolveInk(file, this.app.metadataCache.getFileCache(file)?.frontmatter?.ink_file);
  }

  private resolveInk(file: TFile, value: unknown): TFile | null {
    const target = linkTarget(value);
    if (!target) return null;
    const f = this.app.metadataCache.getFirstLinkpathDest(target, file.path);
    return f instanceof TFile ? f : null;
  }

  /** The note's properties say how its paper looks; the file only remembers it for a reader without the plugin. */
  private takeProps(fm: Record<string, unknown>) {
    if (isMode(fm.ink_mode)) this.doc.mode = fm.ink_mode;
    if (isPaper(fm.paper)) this.doc.paper = fm.paper;
    if (fm.paper_size !== undefined && fm.paper_size !== null && fm.paper_size !== '') this.doc.size = paperSize(fm.paper_size);
  }

  private onPropsChanged() {
    if (!this.file) return;
    const fm = this.app.metadataCache.getFileCache(this.file)?.frontmatter ?? {};
    const before = `${this.doc.mode}|${this.doc.paper}|${this.doc.size}`;
    this.takeProps(fm);
    if (`${this.doc.mode}|${this.doc.paper}|${this.doc.size}` !== before) {
      this.fitted = false;
      this.fit();
      this.drawBar();
      this.paint();
      this.schedule();
    }
  }

  private async onInkChanged() {
    if (!this.inkFile) return;
    const text = await this.app.vault.read(this.inkFile);
    if (text === this.lastWritten) return;
    const doc = fromSvg(text);
    if (!doc) return;
    // a change from elsewhere (Sync, another window): taken, merged with what this view has not saved yet, so neither
    // device's strokes are lost; this note's paper stays as its properties say
    this.takeRemote(text, doc.strokes);
    this.rebuildCache();
    this.paint();
  }

  /** Another device's file, merged into this view: its strokes, with this view's unsaved changes on top. */
  private takeRemote(text: string, strokes: Stroke[]) {
    const merged = this.dirty || this.saveTimer !== null ? mergeStrokes(this.synced, this.doc.strokes, strokes) : strokes;
    this.doc = { ...this.doc, strokes: merged };
    this.synced = strokes.slice();
    this.lastWritten = text;
    const ids = new Set(merged.map((s) => s.id));
    for (const id of [...this.selection]) if (!ids.has(id)) this.selection.delete(id);
  }

  /** The ink file this note waits for has arrived (or the note was pointed at another): open it. */
  private onFileArrived(f: unknown) {
    if (!this.waiting || !this.file || !(f instanceof TFile) || f.extension !== 'svg') return;
    const fm = this.app.metadataCache.getFileCache(this.file)?.frontmatter;
    if (fm && this.resolveInk(this.file, fm.ink_file)) void this.onLoadFile(this.file);
  }

  private schedule() {
    if (this.readOnly) return;
    this.dirty = true;
    this.setStatus('Saving…');
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void this.flush(), SAVE_AFTER);
  }

  async flush(): Promise<void> {
    if (this.saveTimer !== null) { window.clearTimeout(this.saveTimer); this.saveTimer = null; }
    if (!this.dirty || !this.inkFile || this.readOnly) return;
    this.dirty = false;
    // the file may have changed since it was read here (Sync brought the other device's strokes): merge, never write
    // over it
    const onDisk = await this.app.vault.read(this.inkFile);
    if (onDisk !== this.lastWritten) {
      const theirs = fromSvg(onDisk);
      if (theirs) { this.doc = { ...this.doc, strokes: mergeStrokes(this.synced, this.doc.strokes, theirs.strokes) }; this.rebuildCache(); this.paint(); }
    }
    const text = toSvg(this.doc);
    if (text === onDisk) { this.lastWritten = text; this.synced = this.doc.strokes.slice(); this.setStatus(''); return; }
    this.lastWritten = text;
    this.synced = this.doc.strokes.slice();
    await this.app.vault.modify(this.inkFile, text);
    this.setStatus('Saved');
  }

  private setStatus(text: string) {
    this.statusEl.setText(text);
    this.statusEl.toggleClass('is-shown', text !== '');
  }

  /** The doc as it is now, saved first; for the processing actions. */
  async current(): Promise<{ doc: InkDoc; ink: TFile | null }> {
    this.dirty = this.dirty || this.saveTimer !== null;
    await this.flush();
    return { doc: this.doc, ink: this.inkFile };
  }

  /** Changes the note's paper or mode: in the view, in its properties, and in its file. */
  private async setPaper(change: { mode?: Mode; paper?: Paper; size?: number }) {
    if (!this.file) return;
    if (change.mode) this.doc.mode = change.mode;
    if (change.paper) this.doc.paper = change.paper;
    if (change.size) this.doc.size = paperSize(change.size);
    await this.app.fileManager.processFrontMatter(this.file, (fm: Record<string, unknown>) => {
      fm.ink_mode = this.doc.mode;
      fm.paper = this.doc.paper;
      fm.paper_size = this.doc.size;
    });
    if (change.mode) { this.fitted = false; this.fit(); }
    this.drawBar();
    this.paint();
    this.schedule();
  }

  /* ---------------------------------------------------------------- the toolbar */

  private drawBar() {
    const bar = this.bar;
    if (!bar) return;
    bar.empty();
    const iconBtn = (parent: HTMLElement, icon: string, label: string, onClick: (ev: MouseEvent) => void, opts: { pressed?: boolean; disabled?: boolean } = {}) => {
      const b = parent.createEl('button', { cls: 'ik-icon-btn', attr: { type: 'button', 'aria-label': label } });
      setIcon(b, icon);
      if (opts.pressed !== undefined) b.setAttr('aria-pressed', String(opts.pressed));
      if (opts.disabled) b.disabled = true;
      b.addEventListener('click', onClick);
      return b;
    };

    // one pen button with a dropdown for pen, pencil and ink (1.2.0, Tom); the eraser and the lasso edit; the hand moves
    const tools = bar.createDiv({ cls: 'ik-seg icor-ink__tools', attr: { role: 'group', 'aria-label': 'Tool' } });
    const kw = KIND_WORDS[this.kind];
    const pen = tools.createEl('button', { cls: 'icor-ink__pen', attr: { type: 'button', 'aria-label': `${kw.label} (${kw.key})`, 'aria-pressed': String(this.tool === 'pen') } });
    setIcon(pen, kw.icon);
    // a tap picks the pen; on the pen already, it opens the choice, like the second tap on a tool in a drawing app
    pen.addEventListener('click', () => { if (this.tool === 'pen') this.kindMenu(pen); else this.setTool('pen'); });
    const more = tools.createEl('button', { cls: 'icor-ink__pen-more', attr: { type: 'button', 'aria-label': 'Choose the pen type', 'aria-haspopup': 'menu' } });
    setIcon(more, 'chevron-down');
    more.addEventListener('click', () => this.kindMenu(pen));
    for (const t of ['eraser', 'lasso', 'hand'] as Tool[]) {
      const w = TOOL_WORDS[t];
      const b = tools.createEl('button', { attr: { type: 'button', 'aria-label': `${w.label} (${w.key})`, 'aria-pressed': String(this.tool === t) } });
      setIcon(b, w.icon);
      b.addEventListener('click', () => this.setTool(t));
    }

    const widths = bar.createDiv({ cls: 'ik-seg icor-ink__widths', attr: { role: 'group', 'aria-label': 'Width' } });
    WIDTHS.forEach((w, i) => {
      const b = widths.createEl('button', { attr: { type: 'button', 'aria-label': WIDTH_WORDS[i] ?? '', 'aria-pressed': String(this.width === w) } });
      b.createSpan({ cls: 'icor-ink__width', attr: { style: `--w: ${Math.round(w * 1.4 + 2)}px` } });
      b.addEventListener('click', () => { this.width = w; if (this.tool !== 'pen') this.tool = 'pen'; this.drawBar(); });
    });

    const colours = bar.createDiv({ cls: 'ik-seg icor-ink__colours', attr: { role: 'group', 'aria-label': 'Colour' } });
    for (const c of COLOURS) {
      const b = colours.createEl('button', { attr: { type: 'button', 'aria-label': COLOUR_WORDS[c], 'aria-pressed': String(this.colour === c) } });
      b.createSpan({ cls: `icor-ink__swatch is-${c}` });
      b.addEventListener('click', () => { this.colour = c; if (this.tool !== 'pen') this.tool = 'pen'; this.drawBar(); });
    }
    // the colour picked last, as a swatch of its own
    const custom = this.plugin.settings.picked;
    if (custom) {
      const b = colours.createEl('button', { attr: { type: 'button', 'aria-label': `Colour ${custom}`, 'aria-pressed': String(this.colour === custom) } });
      b.createSpan({ cls: 'icor-ink__swatch is-picked' }).setCssProps({ '--icor-ink-picked': custom });
      b.addEventListener('click', () => { this.colour = custom; if (this.tool !== 'pen') this.tool = 'pen'; this.drawBar(); });
    }
    // any other colour: the system's own colour picker. The colour field itself is what the finger or the Pencil
    // taps (iPadOS opens a picker only for a real tap on it, never for a click made in code)
    const picker = colours.createEl('label', { cls: 'icor-ink__more', attr: { 'aria-label': 'More colours' } });
    picker.createSpan({ cls: 'icor-ink__swatch is-rainbow' });
    const input = picker.createEl('input', { cls: 'icor-ink__picker', attr: { type: 'color', 'aria-label': 'More colours' } });
    input.value = custom ?? '#7a5cff';
    input.addEventListener('input', () => this.pickColour(input.value));
    input.addEventListener('change', () => this.pickColour(input.value));

    const edits = bar.createDiv({ cls: 'icor-ink__group' });
    iconBtn(edits, 'undo-2', 'Undo', () => this.undo(), { disabled: !this.history.canUndo });
    iconBtn(edits, 'redo-2', 'Redo', () => this.redo(), { disabled: !this.history.canRedo });
    iconBtn(edits, 'notebook-tabs', 'Paper', (ev) => this.paperMenu(ev));

    const end = bar.createDiv({ cls: 'icor-ink__end' });
    const process = end.createEl('button', { cls: 'ik-btn ik-btn--sm ik-btn--marker', text: 'Process', attr: { type: 'button' } });
    process.addEventListener('click', (ev) => this.plugin.processMenu(this, ev));
  }

  /** Pen, pencil or ink, under the pen button: the choice writes at once. */
  private kindMenu(anchor: HTMLElement) {
    const menu = new Menu();
    for (const k of Object.keys(KIND_WORDS) as Kind[]) {
      const w = KIND_WORDS[k];
      menu.addItem((i) => i.setTitle(w.label).setIcon(w.icon).setChecked(this.kind === k)
        .onClick(() => { this.kind = k; this.setTool('pen'); }));
    }
    const r = anchor.getBoundingClientRect();
    menu.showAtPosition({ x: r.left, y: r.bottom + 4 });
  }

  private paperMenu(ev: MouseEvent) {
    const menu = new Menu();
    for (const m of ['notebook', 'canvas'] as Mode[]) {
      menu.addItem((i) => i.setTitle(MODE_WORDS[m]).setIcon(m === 'notebook' ? 'notebook' : 'infinity').setChecked(this.doc.mode === m)
        .setSection('mode').onClick(() => void this.setPaper({ mode: m })));
    }
    for (const p of PAPERS) {
      menu.addItem((i) => i.setTitle(PAPER_WORDS[p]).setIcon({ blank: 'square', lines: 'rows-3', grid: 'layout-grid', dots: 'grip' }[p])
        .setChecked(this.doc.paper === p).setSection('paper').onClick(() => void this.setPaper({ paper: p })));
    }
    const sizeWord = this.doc.paper === 'grid' ? 'Grid size' : this.doc.paper === 'dots' ? 'Dot spacing' : 'Line height';
    for (const n of SIZE_CHOICES) {
      menu.addItem((i) => i.setTitle(`${sizeWord} ${n}`).setChecked(this.doc.size === n).setSection('size')
        .onClick(() => void this.setPaper({ size: n })));
    }
    menu.showAtMouseEvent(ev);
  }

  /** A colour from the system picker: drawn with at once, and kept on the picker's swatch for next time. */
  private pickColour(value: string) {
    const c = picked(value);
    if (!c || (c === this.colour && c === this.plugin.settings.picked)) return;
    this.colour = c;
    this.tool = 'pen';
    this.plugin.settings.picked = c;
    void this.plugin.saveSettings();
    this.drawBar();
  }

  /** The strokes To text reads: what the lasso holds, else the whole page. */
  targetStrokes(): Stroke[] {
    return this.selection.size ? this.doc.strokes.filter((s) => this.selection.has(s.id)) : this.doc.strokes;
  }

  /** The text To text brought back, in a panel over the page: selectable, with Copy; `null` closes it. */
  showText(state: { reading: true } | { text: string; note: string; cost?: string[] } | { error: string; cost?: string[] } | null) {
    this.textPanel?.remove();
    this.textPanel = null;
    if (this.toText) this.toText.disabled = !!state && 'reading' in state;
    if (!state) return;
    const panel = this.contentEl.createDiv({ cls: 'icor-ink__text ik-panel' });
    this.textPanel = panel;
    const head = panel.createDiv({ cls: 'icor-ink__text-head' });
    head.createSpan({ cls: 'ik-section-head', text: 'reading' in state ? 'Reading your handwriting…' : 'error' in state ? 'Could not read it' : 'Typed text' });
    const close = head.createEl('button', { cls: 'ik-icon-btn', attr: { type: 'button', 'aria-label': 'Close' } });
    setIcon(close, 'x');
    close.addEventListener('click', () => { if ('reading' in state) this.readRun++; this.showText(null); });
    if ('reading' in state) { panel.createDiv({ cls: 'ik-skel ik-skel--line' }); panel.createDiv({ cls: 'ik-skel ik-skel--line' }); return; }
    // what a reading with a key cost, and today and the month against the limits (1.3.1)
    const costs = (lines: string[] | undefined) => {
      if (!lines?.length) return;
      const box = panel.createDiv({ cls: 'icor-ink__text-cost' });
      for (const line of lines) box.createDiv({ cls: 'ik-meta', text: line });
    };
    if ('error' in state) { panel.createDiv({ cls: 'icor-ink__text-body', text: state.error }); costs(state.cost); return; }
    panel.createDiv({ cls: 'icor-ink__text-body', text: state.text });
    const foot = panel.createDiv({ cls: 'icor-ink__text-foot' });
    foot.createSpan({ cls: 'ik-meta', text: state.note });
    const copy = foot.createEl('button', { cls: 'ik-btn ik-btn--sm', text: 'Copy', attr: { type: 'button' } });
    copy.addEventListener('click', () => { void navigator.clipboard.writeText(state.text).then(() => copy.setText('Copied')); });
    costs(state.cost);
  }

  private setTool(t: Tool) {
    this.tool = t;
    if (t !== 'lasso') this.selection.clear();
    this.drawBar();
    this.paint();
  }

  /* ---------------------------------------------------------------- the camera */

  private resize() {
    const r = this.stage.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.size = { w: r.width, h: r.height, dpr };
    for (const c of [this.base, this.live]) {
      c.width = Math.max(1, Math.round(r.width * dpr));
      c.height = Math.max(1, Math.round(r.height * dpr));
    }
    if (!this.fitted) this.fit();
    else this.clamp();
    this.paint();
  }

  /** A notebook's page fills the width (at most at 1:1, at least half); a canvas starts at 1:1 on its ink. */
  private fit() {
    const { w, h } = this.size;
    if (w <= 0 || h <= 0) return;
    this.fitted = true;
    if (this.doc.mode === 'notebook') {
      const z = Math.max(0.5, Math.min(1, (w - 2 * PAD) / this.doc.width));
      this.cam = { z, x: -(w / z - this.doc.width) / 2, y: -PAD / z };
    } else {
      const box = unionBox(this.doc.strokes);
      this.cam = { z: 1, x: box ? box.x - PAD : -PAD, y: box ? box.y - PAD : -PAD };
    }
    this.clamp();
  }

  /** A notebook scrolls only down its page; a canvas anywhere. */
  private clamp() {
    if (this.doc.mode !== 'notebook') return;
    const { w, h } = this.size, z = this.cam.z;
    const viewW = w / z, viewH = h / z;
    if (viewW >= this.doc.width + 2 * PAD) this.cam.x = -(viewW - this.doc.width) / 2;
    else this.cam.x = Math.min(this.doc.width + PAD - viewW, Math.max(-PAD, this.cam.x));
    const bottom = notebookHeight(this.inkBottom(), viewH, this.doc.size);
    this.cam.y = Math.min(bottom - viewH, Math.max(-PAD / z, this.cam.y));
  }

  private inkBottom(): number {
    let b = 0;
    for (const c of this.cache.values()) b = Math.max(b, c.box.y + c.box.h);
    return b;
  }

  private toPage(clientX: number, clientY: number): { x: number; y: number } {
    const r = this.stage.getBoundingClientRect();
    return { x: (clientX - r.left) / this.cam.z + this.cam.x, y: (clientY - r.top) / this.cam.z + this.cam.y };
  }

  private zoomAt(clientX: number, clientY: number, factor: number) {
    const r = this.stage.getBoundingClientRect();
    const sx = clientX - r.left, sy = clientY - r.top;
    const before = { x: sx / this.cam.z + this.cam.x, y: sy / this.cam.z + this.cam.y };
    const min = this.doc.mode === 'notebook' ? 0.5 : 0.1;
    this.cam.z = Math.min(6, Math.max(min, this.cam.z * factor));
    this.cam.x = before.x - sx / this.cam.z;
    this.cam.y = before.y - sy / this.cam.z;
    this.clamp();
    this.paint();
  }

  /* ---------------------------------------------------------------- input */

  private wireInput() {
    const el = this.live;
    el.addEventListener('pointerdown', (e) => this.down(e));
    el.addEventListener('pointermove', (e) => this.move(e));
    el.addEventListener('pointerup', (e) => this.up(e));
    el.addEventListener('pointercancel', (e) => this.up(e, true));
    el.addEventListener('pointerleave', () => { this.hover = null; this.paintLive(); });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    // Safari's own pinch, which arrives as gesture events on iPadOS when touch-action is not enough
    el.addEventListener('gesturestart', (e) => e.preventDefault());
    // on a phone or tablet, Obsidian opens its sidebars with a swipe from the edge: a swipe on the paper is ink or a
    // pan, so the paper keeps its touches to itself
    for (const type of ['touchstart', 'touchmove', 'touchend'] as const) {
      el.addEventListener(type, (e) => { e.stopPropagation(); if (type === 'touchmove') e.preventDefault(); }, { passive: false });
    }
    this.stage.addEventListener('keydown', (e) => this.key(e));
    // the space bar is heard wherever the focus is while this view is the active one (after a toolbar tap the focus is
    // on no element, and a focused button would take the space as a click), so holding it always grabs the page
    this.registerDomEvent(window, 'keydown', (e) => this.windowKey(e, true), { capture: true });
    this.registerDomEvent(window, 'keyup', (e) => this.windowKey(e, false), { capture: true });
    this.registerDomEvent(window, 'blur', () => this.setSpace(false));
  }

  /** Keeps a pointer's moves coming here when it leaves the paper. A pointer the browser does not know (a synthetic
   *  one) cannot be captured, and that must not stop the stroke. */
  private capture(id: number) {
    try { this.live.setPointerCapture(id); } catch { /* not an active pointer */ }
  }

  private down(e: PointerEvent) {
    this.stage.focus({ preventScroll: true });
    if (e.pointerType === 'pen') { this.hover = null; if (!this.plugin.penSeenHere) { this.plugin.notePenSeen(); this.drawBar(); } }
    if (e.pointerType === 'touch') this.tapDown(e);
    // the hand tool, the space bar or the middle button move the page; fingers then pan and pinch as two fingers do
    const pan = pans(e, this.tool, this.spaceDown);
    const touchScrolls = e.pointerType === 'touch' && (pan || !fingerDraws(this.plugin.settings.fingerDraws, this.plugin.penSeenHere) || this.touches.size > 0);
    if (e.pointerType === 'touch' && (touchScrolls || this.drawing)) {
      e.preventDefault();
      // a second finger while a finger draws: that stroke was a gesture, not ink
      if (this.drawing && e.pointerType === 'touch') { this.drawing = null; this.paintLive(); }
      this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.capture(e.pointerId);
      this.startGesture();
      return;
    }
    if (pan && e.pointerType !== 'touch') {
      e.preventDefault();
      this.capture(e.pointerId);
      this.panning = { id: e.pointerId, x: e.clientX, y: e.clientY, cam: { x: this.cam.x, y: this.cam.y } };
      this.cursor();
      return;
    }
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (this.drawing || this.erasing || this.lasso || this.moving) return;
    e.preventDefault();
    this.capture(e.pointerId);
    if (e.pointerType === 'touch') this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const p = this.toPage(e.clientX, e.clientY);
    // a pen's eraser end and barrel button erase while held, whatever tool is chosen
    const tool: Tool = e.pointerType === 'pen' ? toolFor(e.buttons, this.tool) : this.tool;
    if (this.readOnly) return;
    if (tool === 'eraser') {
      this.erasing = { id: e.pointerId, ids: new Set() };
      this.eraseAt(p.x, p.y);
      return;
    }
    if (tool === 'lasso') {
      const sel = this.selectionBox();
      if (sel && inBox(sel, p.x, p.y)) { this.moving = { id: e.pointerId, x: p.x, y: p.y, dx: 0, dy: 0 }; return; }
      this.selection.clear();
      this.lasso = { id: e.pointerId, loop: [p.x, p.y] };
      this.paint();
      return;
    }
    const pressure = inkPressure(e.pressure, altitudeOf(e), e.pointerType === 'pen');
    this.predicted = [];
    const stroke: Stroke = { id: newId(), colour: this.colour, width: this.width, pen: e.pointerType === 'pen', pts: [p.x, p.y, pressure] };
    if (this.kind !== 'pen') stroke.kind = this.kind;
    this.drawing = { id: e.pointerId, stroke };
    this.armHold(e.clientX, e.clientY);
    this.paintLive();
  }

  private move(e: PointerEvent) {
    if (e.pointerType === 'touch') this.tapMove(e);
    if (this.touches.has(e.pointerId) && !this.drawing) {
      this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.moveGesture();
      return;
    }
    if (this.panning && this.panning.id === e.pointerId) {
      this.cam.x = this.panning.cam.x - (e.clientX - this.panning.x) / this.cam.z;
      this.cam.y = this.panning.cam.y - (e.clientY - this.panning.y) / this.cam.z;
      this.clamp();
      this.paint();
      return;
    }
    const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    const all = events.length ? events : [e];
    if (this.drawing && this.drawing.id === e.pointerId) {
      // once snapped to a shape, the shape stays until the pen lifts
      if (this.drawing.rough) return;
      if (!this.holdAt || Math.hypot(e.clientX - this.holdAt.x, e.clientY - this.holdAt.y) > HOLD_SLACK) this.armHold(e.clientX, e.clientY);
      for (const ev of all) {
        const p = this.toPage(ev.clientX, ev.clientY);
        this.drawing.stroke.pts.push(p.x, p.y, inkPressure(ev.pressure, altitudeOf(ev), ev.pointerType === 'pen'));
      }
      // where the pen is about to be, drawn ahead so the ink keeps up with the tip
      this.predicted = [];
      const ahead = typeof e.getPredictedEvents === 'function' ? e.getPredictedEvents() : [];
      for (const ev of ahead) {
        const p = this.toPage(ev.clientX, ev.clientY);
        this.predicted.push(p.x, p.y, inkPressure(ev.pressure, altitudeOf(ev), ev.pointerType === 'pen'));
      }
      this.paintLive();
      return;
    }
    if (this.erasing && this.erasing.id === e.pointerId) {
      for (const ev of all) { const p = this.toPage(ev.clientX, ev.clientY); this.eraseAt(p.x, p.y); }
      this.hover = { ...this.toPage(e.clientX, e.clientY), pen: e.pointerType === 'pen' };
      this.paintLive();
      return;
    }
    if (this.lasso && this.lasso.id === e.pointerId) {
      for (const ev of all) { const p = this.toPage(ev.clientX, ev.clientY); this.lasso.loop.push(p.x, p.y); }
      this.paintLive();
      return;
    }
    if (this.moving && this.moving.id === e.pointerId) {
      const p = this.toPage(e.clientX, e.clientY);
      this.moving.dx = p.x - this.moving.x;
      this.moving.dy = p.y - this.moving.y;
      this.paint();
      return;
    }
    // a pen above the glass (Apple Pencil hover, a Windows or Android pen in range) or a mouse: show where it would write
    if (e.pointerType !== 'touch' && e.buttons === 0) {
      this.hover = { ...this.toPage(e.clientX, e.clientY), pen: e.pointerType === 'pen' };
      this.paintLive();
    }
  }

  private up(e: PointerEvent, cancelled = false) {
    if (e.pointerType === 'touch') this.tapUp(e, cancelled);
    if (this.touches.has(e.pointerId)) {
      this.touches.delete(e.pointerId);
      if (!this.drawing) { this.startGesture(); return; }
    }
    if (this.panning?.id === e.pointerId) { this.panning = null; this.cursor(); return; }
    if (this.drawing?.id === e.pointerId) {
      const { stroke, rough } = this.drawing;
      this.drawing = null;
      this.predicted = [];
      this.disarmHold();
      if (!cancelled && rough) {
        // the rough stroke and its clean shape as two steps, so undo brings the rough stroke back first
        const drawn = { ...rough, pts: roundPts(rough.pts) };
        this.commit({ kind: 'add', strokes: [drawn] }, false);
        this.commit({ kind: 'replace', from: drawn, to: stroke });
      } else if (!cancelled) this.commit({ kind: 'add', strokes: [{ ...stroke, pts: roundPts(stroke.pts) }] });
      this.paintLive();
      return;
    }
    if (this.erasing?.id === e.pointerId) {
      const step = removeStep(this.doc.strokes, this.erasing.ids);
      this.erasing = null;
      // the erased strokes were hidden as the eraser passed; now they go for good, as one step
      if (step) this.commit(step);
      else this.paint();
      return;
    }
    if (this.lasso?.id === e.pointerId) {
      const loop = this.lasso.loop;
      this.lasso = null;
      for (const id of lassoSelect(this.doc.strokes, loop)) this.selection.add(id);
      this.paint();
      return;
    }
    if (this.moving?.id === e.pointerId) {
      const { dx, dy } = this.moving;
      this.moving = null;
      if (Math.abs(dx) + Math.abs(dy) > 0.5) this.commit({ kind: 'move', ids: [...this.selection], dx: Math.round(dx * 10) / 10, dy: Math.round(dy * 10) / 10 });
      else this.paint();
    }
  }

  /* two fingers tapped is undo, three is redo; a tap is short and does not move */
  private tapDown(e: PointerEvent) {
    const now = performance.now();
    if (!this.tap || now - this.tap.start > 300) this.tap = { start: now, fingers: 0, moved: 0, origin: new Map() };
    this.tap.origin.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.tap.fingers = Math.max(this.tap.fingers, this.tap.origin.size);
  }

  private tapMove(e: PointerEvent) {
    const o = this.tap?.origin.get(e.pointerId);
    if (this.tap && o) this.tap.moved = Math.max(this.tap.moved, Math.hypot(e.clientX - o.x, e.clientY - o.y));
  }

  private tapUp(e: PointerEvent, cancelled: boolean) {
    const t = this.tap;
    if (!t || !t.origin.has(e.pointerId)) return;
    t.origin.delete(e.pointerId);
    if (t.origin.size > 0) return;
    this.tap = null;
    if (cancelled) return;
    const act = tapAction({ fingers: t.fingers, ms: performance.now() - t.start, moved: t.moved });
    if (act === 'undo') this.undo();
    else if (act === 'redo') this.redo();
  }

  private startGesture() {
    const pts = [...this.touches.values()];
    if (pts.length === 0) { this.gesture = null; return; }
    const startCam = { ...this.cam };
    if (pts.length === 1) {
      const a = pts[0] as { x: number; y: number };
      this.gesture = { kind: 'pan', startCam, sx: a.x, sy: a.y, dist: 0 };
    } else {
      const a = pts[0] as { x: number; y: number }, b = pts[1] as { x: number; y: number };
      this.gesture = { kind: 'pinch', startCam, sx: (a.x + b.x) / 2, sy: (a.y + b.y) / 2, dist: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
    }
  }

  private moveGesture() {
    const g = this.gesture;
    if (!g) return;
    const pts = [...this.touches.values()];
    const r = this.stage.getBoundingClientRect();
    if (g.kind === 'pan' && pts.length === 1) {
      const a = pts[0] as { x: number; y: number };
      this.cam.x = g.startCam.x - (a.x - g.sx) / this.cam.z;
      this.cam.y = g.startCam.y - (a.y - g.sy) / this.cam.z;
    } else if (g.kind === 'pinch' && pts.length >= 2) {
      const a = pts[0] as { x: number; y: number }, b = pts[1] as { x: number; y: number };
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const min = this.doc.mode === 'notebook' ? 0.5 : 0.1;
      const z = Math.min(6, Math.max(min, g.startCam.z * (Math.hypot(a.x - b.x, a.y - b.y) / g.dist)));
      // the page point under the fingers' first midpoint stays under their midpoint now
      const px = (g.sx - r.left) / g.startCam.z + g.startCam.x, py = (g.sy - r.top) / g.startCam.z + g.startCam.y;
      this.cam = { z, x: px - (mx - r.left) / z, y: py - (my - r.top) / z };
    }
    this.clamp();
    this.paint();
  }

  private wheel(e: WheelEvent) {
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.size.h : 1;
    if (e.ctrlKey || e.metaKey) {
      // a trackpad pinch arrives as a wheel with ctrl held
      this.zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * unit * 0.01));
      return;
    }
    const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
    const dy = e.shiftKey && !e.deltaX ? 0 : e.deltaY;
    this.cam.x += (dx * unit) / this.cam.z;
    this.cam.y += (dy * unit) / this.cam.z;
    this.clamp();
    this.paint();
  }

  private key(e: KeyboardEvent) {
    const mod = Platform.isMacOS ? e.metaKey : e.ctrlKey;
    const k = e.key.toLowerCase();
    if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) this.redo(); else this.undo(); return; }
    if (mod && k === 'y') { e.preventDefault(); this.redo(); return; }
    if (mod || e.altKey) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.selection.size) { e.preventDefault(); this.deleteSelection(); return; }
    if (e.key === 'Escape' && this.selection.size) { this.selection.clear(); this.paint(); return; }
    if (k === 'p') { this.kind = 'pen'; this.setTool('pen'); }
    else if (k === 'n') { this.kind = 'pencil'; this.setTool('pen'); }
    else if (k === 'i') { this.kind = 'ink'; this.setTool('pen'); }
    else if (k === 'e') this.setTool('eraser');
    else if (k === 'l') this.setTool('lasso');
    else if (k === 'h') this.setTool('hand');
  }

  /** Keys while this view is the active one: the space bar held grabs the page; the tool keys work after a toolbar
   *  tap too (the stage itself hears them when it has the focus). Typing in a field is left alone. */
  private windowKey(e: KeyboardEvent, down: boolean) {
    if (e.key === ' ' && !down) {
      if (this.spaceDown) { e.preventDefault(); e.stopPropagation(); this.setSpace(false); }
      return;
    }
    if (this.app.workspace.getActiveViewOfType(InkView) !== this || !this.containerEl.isShown()) return;
    const t = e.target instanceof HTMLElement ? e.target : null;
    if (t && (t.isContentEditable || t.closest('input, textarea, select, .modal-container, .menu'))) return;
    if (e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) this.setSpace(true);
      return;
    }
    if (down && t !== this.stage && (!t || t === document.body || this.containerEl.contains(t))) this.key(e);
  }

  private setSpace(on: boolean) {
    if (this.spaceDown === on) return;
    this.spaceDown = on;
    this.cursor();
  }

  /** The pointer over the paper: an open hand where a drag moves the page, a closed one while it does. */
  private cursor() {
    if (!this.live) return;
    this.live.toggleClass('is-erasing', this.tool === 'eraser');
    this.live.toggleClass('is-lasso', this.tool === 'lasso');
    this.live.toggleClass('is-hand', this.tool === 'hand' || this.spaceDown);
    this.live.toggleClass('is-grabbing', this.panning !== null);
  }

  /* ---------------------------------------------------------------- editing */

  private commit(step: Step, settle = true) {
    this.doc.strokes = applyStep(this.doc.strokes, step);
    this.history.push(step);
    if (settle) this.afterChange();
  }

  /* the shape converter: a stroke whose pen rests still for HOLD_MS becomes the clean shape it stands for */
  private armHold(x: number, y: number) {
    this.disarmHold();
    this.holdAt = { x, y };
    this.holdTimer = window.setTimeout(() => this.snap(), HOLD_MS);
  }

  private disarmHold() {
    if (this.holdTimer !== null) window.clearTimeout(this.holdTimer);
    this.holdTimer = null;
    this.holdAt = null;
  }

  private snap() {
    this.holdTimer = null;
    const d = this.drawing;
    if (!d || d.rough) return;
    const shape = recognise(d.stroke.pts);
    if (!shape) return;
    d.rough = { ...d.stroke, pts: d.stroke.pts.slice() };
    d.stroke = { ...d.stroke, id: newId(), pts: shape.pts, pen: true, shape: true };
    this.predicted = [];
    this.paintLive();
  }

  undo() { if (!this.history.canUndo) return; this.doc.strokes = this.history.undo(this.doc.strokes); this.selection.clear(); this.afterChange(); }
  redo() { if (!this.history.canRedo) return; this.doc.strokes = this.history.redo(this.doc.strokes); this.selection.clear(); this.afterChange(); }

  private deleteSelection() {
    const step = removeStep(this.doc.strokes, this.selection);
    this.selection.clear();
    if (step) this.commit(step);
  }

  private afterChange() {
    for (const id of [...this.selection]) if (!this.doc.strokes.some((s) => s.id === id)) this.selection.delete(id);
    this.rebuildCache();
    this.clamp();
    this.drawBar();
    this.paint();
    this.schedule();
  }

  private eraseAt(x: number, y: number) {
    if (!this.erasing) return;
    const r = ERASER_RADIUS / this.cam.z;
    let changed = false;
    for (const c of this.cache.values()) {
      if (this.erasing.ids.has(c.stroke.id)) continue;
      if (hitsStroke(c.stroke, x, y, r)) { this.erasing.ids.add(c.stroke.id); changed = true; }
    }
    if (changed) this.paint();
  }

  private selectionBox(): Box | null {
    if (!this.selection.size) return null;
    const box = unionBox(this.doc.strokes.filter((s) => this.selection.has(s.id)));
    if (!box) return null;
    const pad = 6 / this.cam.z;
    return { x: box.x - pad, y: box.y - pad, w: box.w + 2 * pad, h: box.h + 2 * pad };
  }

  private rebuildCache() {
    const keep = new Map<string, { path: Path2D; box: Box; stroke: Stroke }>();
    for (const s of this.doc.strokes) {
      const have = this.cache.get(s.id);
      keep.set(s.id, have && have.stroke === s ? have : { path: new Path2D(drawPath(s)), box: strokeBox(s), stroke: s });
    }
    this.cache = keep;
  }

  /* ---------------------------------------------------------------- painting */

  private colours(): Theme {
    if (this.theme) return this.theme;
    const cs = getComputedStyle(this.contentEl);
    const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
    // before the stylesheet has loaded (a reload, a new window) the values are empty: paint with Obsidian's own
    // colours this once and read again next time, never keep the stand-ins
    const ready = cs.getPropertyValue('--icor-ink-page').trim() !== '';
    const theme: Theme = {
      page: v('--icor-ink-page', v('--background-primary', 'white')),
      desk: v('--icor-ink-desk', v('--background-secondary', 'whitesmoke')),
      line: v('--icor-ink-line', 'rgba(0,0,0,0.14)'),
      dot: v('--icor-ink-dot', 'rgba(0,0,0,0.22)'),
      sel: v('--icor-ink-sel', 'gray'),
      ink: { ink: v('--icor-ink-c-ink', v('--text-normal', 'black')), blue: v('--icor-ink-c-blue', 'blue'), red: v('--icor-ink-c-red', 'red'), green: v('--icor-ink-c-green', 'green') },
    };
    if (ready) this.theme = theme;
    else window.setTimeout(() => this.paint(), 200);
    return theme;
  }

  /** A stroke's colour on screen: the four named ones follow the theme, a picked one is itself. */
  private inkColour(c: StrokeColour): string {
    return isPicked(c) ? c : this.colours().ink[c];
  }

  /** How a stroke is filled: its colour, and for a pencil a see-through fill with grain. Leaves globalAlpha set;
   *  the base layer resets it per stroke. */
  private inkStyle(ctx: CanvasRenderingContext2D, s: Stroke) {
    const colour = this.inkColour(s.colour);
    if (s.kind !== 'pencil') { ctx.globalAlpha = 1; ctx.fillStyle = colour; return; }
    ctx.globalAlpha = PENCIL_ALPHA;
    let grain = this.grains.get(colour);
    if (!grain) {
      // graphite: the colour with about a third of its pixels missing, the same random pattern every time
      const tile = createEl('canvas');
      tile.width = tile.height = 48;
      const g = tile.getContext('2d');
      if (g) {
        g.fillStyle = colour;
        g.fillRect(0, 0, 48, 48);
        const img = g.getImageData(0, 0, 48, 48);
        let seed = 11;
        for (let i = 3; i < img.data.length; i += 4) { seed = (seed * 16807) % 2147483647; const r = seed % 100; img.data[i] = r < 30 ? 0 : r < 55 ? 110 : 255; }
        g.putImageData(img, 0, 0);
        const pattern = ctx.createPattern(tile, 'repeat');
        if (pattern) { grain = pattern; this.grains.set(colour, grain); }
      }
    }
    if (!grain) { ctx.fillStyle = colour; return; }
    // one grain per screen pixel, whatever the zoom (where the browser can scale a pattern; else it scales with the page)
    try { grain.setTransform(new DOMMatrix().scale(1 / this.cam.z)); } catch { /* an older WebKit */ }
    ctx.fillStyle = grain;
  }

  /** Fills freehand ink; strokes a clean shape's line at its width, in the style inkStyle set. */
  private inkDraw(ctx: CanvasRenderingContext2D, s: Stroke, path: Path2D) {
    if (!s.shape) { ctx.fill(path); return; }
    ctx.strokeStyle = ctx.fillStyle;
    ctx.lineWidth = s.width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke(path);
  }

  paint() {
    if (this.frame) return;
    this.frame = window.requestAnimationFrame(() => { this.frame = 0; this.paintBase(); this.paintLive(); });
  }

  private prepare(c: HTMLCanvasElement): CanvasRenderingContext2D | null {
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    const { dpr } = this.size;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.setTransform(dpr * this.cam.z, 0, 0, dpr * this.cam.z, -this.cam.x * dpr * this.cam.z, -this.cam.y * dpr * this.cam.z);
    return ctx;
  }

  private paintBase() {
    const ctx = this.prepare(this.base);
    if (!ctx) return;
    const t = this.colours();
    const { w, h } = this.size, z = this.cam.z;
    const view = { x: this.cam.x, y: this.cam.y, w: w / z, h: h / z };
    const notebook = this.doc.mode === 'notebook';
    ctx.fillStyle = notebook ? t.desk : t.page;
    ctx.fillRect(view.x, view.y, view.w, view.h);
    if (notebook) {
      ctx.fillStyle = t.page;
      ctx.fillRect(0, Math.max(view.y, -PAD / 2), this.doc.width, view.y + view.h);
    }
    const marks = paperMarks(this.doc.paper, this.doc.size, view, z, notebook ? 0 : view.x, notebook ? this.doc.width : view.x + view.w);
    const hair = 1 / z;
    ctx.fillStyle = t.line;
    const xl = notebook ? Math.max(0, view.x) : view.x, xr = notebook ? Math.min(this.doc.width, view.x + view.w) : view.x + view.w;
    for (const y of marks.rows) ctx.fillRect(xl, y - hair / 2, xr - xl, hair);
    for (const x of marks.cols) ctx.fillRect(x - hair / 2, Math.max(view.y, notebook ? 0 : view.y), hair, view.h);
    ctx.fillStyle = t.dot;
    const r = Math.max(1, 1.2 / z);
    for (let i = 0; i < marks.dots.length; i += 2) {
      ctx.beginPath();
      ctx.arc(marks.dots[i] ?? 0, marks.dots[i + 1] ?? 0, Math.min(r, 1.6), 0, Math.PI * 2);
      ctx.fill();
    }

    const erased = this.erasing?.ids;
    const mv = this.moving;
    for (const c of this.cache.values()) {
      if (erased?.has(c.stroke.id)) continue;
      const shift = mv && this.selection.has(c.stroke.id);
      const box = shift ? { ...c.box, x: c.box.x + mv.dx, y: c.box.y + mv.dy } : c.box;
      if (!boxesMeet(box, view)) continue;
      this.inkStyle(ctx, c.stroke);
      if (shift) { ctx.save(); ctx.translate(mv.dx, mv.dy); this.inkDraw(ctx, c.stroke, c.path); ctx.restore(); }
      else this.inkDraw(ctx, c.stroke, c.path);
    }

    ctx.globalAlpha = 1;
    const sel = this.selectionBox();
    if (sel) {
      const box = mv ? { ...sel, x: sel.x + mv.dx, y: sel.y + mv.dy } : sel;
      ctx.strokeStyle = t.sel;
      ctx.lineWidth = 1 / z;
      ctx.setLineDash([4 / z, 4 / z]);
      ctx.strokeRect(box.x, box.y, box.w, box.h);
      ctx.setLineDash([]);
    }
  }

  private paintLive() {
    const ctx = this.prepare(this.live);
    if (!ctx) return;
    const t = this.colours();
    if (this.drawing) {
      const st = this.drawing.stroke;
      this.inkStyle(ctx, st);
      this.inkDraw(ctx, st, new Path2D(drawPath(this.predicted.length && !st.shape ? { ...st, pts: st.pts.concat(this.predicted) } : st, false)));
      ctx.globalAlpha = 1;
    }
    if (this.lasso && this.lasso.loop.length >= 4) {
      const l = this.lasso.loop;
      ctx.beginPath();
      ctx.moveTo(l[0] ?? 0, l[1] ?? 0);
      for (let i = 2; i < l.length; i += 2) ctx.lineTo(l[i] ?? 0, l[i + 1] ?? 0);
      ctx.closePath();
      ctx.strokeStyle = t.sel;
      ctx.lineWidth = 1 / this.cam.z;
      ctx.setLineDash([4 / this.cam.z, 4 / this.cam.z]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (this.hover && this.hover.pen && this.tool === 'pen' && !this.drawing) {
      // the Pencil above the glass: a dot of the ink it will write, so the tip is seen before it lands
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = this.inkColour(this.colour);
      ctx.beginPath();
      ctx.arc(this.hover.x, this.hover.y, Math.max(this.width / 2, 1.5 / this.cam.z), 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    if (this.hover && this.tool === 'eraser') {
      ctx.beginPath();
      ctx.arc(this.hover.x, this.hover.y, ERASER_RADIUS / this.cam.z, 0, Math.PI * 2);
      ctx.strokeStyle = t.sel;
      ctx.lineWidth = 1 / this.cam.z;
      ctx.stroke();
    }
    this.cursor();
  }
}

