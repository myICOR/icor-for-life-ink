/* The Ink view: one handwritten note, drawn on its paper. It is a FileView of the note's markdown file, so
 * Obsidian (and ICOR Objects' Connections) know which note is open; the strokes live in the SVG the note links to.
 *
 * Input is pointer events only, so the same code serves an Apple Pencil on Obsidian for iPad, a mouse and a trackpad.
 * Palm rejection: once a pen has touched the paper, a touch never draws again in this view; it scrolls, and two
 * fingers pinch. Before that, a finger draws when the setting says so.
 *
 * Two canvases: the paper and the saved ink below, the stroke being drawn (and the lasso) above, so a new stroke never
 * redraws the page. Each saved stroke's Path2D is kept, and only strokes in view are painted. */
import { EditableFileView, Menu, Notice, Platform, TFile, loadPdfJs, parseYaml, setIcon } from 'obsidian';
import type { WorkspaceLeaf } from 'obsidian';
import { boxesMeet, hitsStroke, inBox, lassoSelect, strokeBox, unionBox } from './geometry';
import type { Box } from './geometry';
import { History, apply as applyStep, removeStep } from './history';
import type { Step } from './history';
import { COLOURS, DEFAULT_PEN_STYLE, inkLinks, pdfTops, INK_HEX, INK_HEX_ON_DARK, PAGE_SIZES, PAPER_COLOURS, PAPER_HEX, UNITS_PER_MM, inMm, isColour, pageCount, pageHeight, HIGHLIGHT_COLOURS, HIGHLIGHT_WIDTHS, PAPERS, WIDTHS, drawnAsLine, emptyDoc, pencilAlpha, plainInk, isMode, isPaper, isPicked, newId, paperSize, picked, roundPts, sheetKey, withSheet } from './model';
import type { Colour, InkDoc, Mode, PageSize, Paper, PaperColour, PenKind, Stroke, StrokeColour } from './model';
import { Cut, thinLine } from './erase';
import { PdfPicker } from './picker';
import { bareTitle, isDefaultName, lastAiText, nameSuggestion, suggestionLine } from './name';
import { guide } from './guides';
import { adjustHeld, closed, geomPts, insideGeom, latticeOf, moveVertex, snapGeom, snapLine, snapMove, snapPoint, vertexAt, vertices } from './geom';
import type { Lattice } from './geom';
import type { Geom } from './geom';
import { copies, dragScale, handleAt, isLoop, loopOf, onStroke, oppositeCorner, recoloured, rewidthed, rotated, scaled, snapAngle } from './transform';
import { isScribble, scribbleTargets, straighten } from './scribble';
import { mergeStrokes } from './merge';
import { recognise } from './shapes';
import { altitudeOf, fingerDraws, freshSamples, hasTilt, inkPressure, pans, tapAction, tiltOf, toolFor } from './input';
import { repairSample } from './smooth';
import type { Tool } from './input';
import { isHandwritingNote, linkTarget } from './note';
import { inkPath } from './render';
import { LiveTrace, tracesNib } from './trace';
import { barPlan, pageShift } from './fit';
import { notebookHeight, paperMarks } from './paper';
import { MODE_WORDS, PAPER_WORDS } from './settings';
import { HIGHLIGHT_ALPHA, SHAPE_FILL_ALPHA, fromSvg, toSvg } from './svg';
import type InkPlugin from './main';

export const VIEW_INK = 'icor-for-life-ink';

/** The little of PDF.js that Ink uses (1.13.0): Obsidian ships it and loadPdfJs hands it over. */
interface PdfViewport { width: number; height: number }
interface PdfPage { getViewport(o: { scale: number }): PdfViewport; render(o: { canvasContext: CanvasRenderingContext2D; viewport: PdfViewport }): { promise: Promise<void> } }
interface PdfDoc { numPages: number; getPage(n: number): Promise<PdfPage>; destroy?(): Promise<void> }
interface PdfLib { getDocument(o: { data: Uint8Array }): { promise: Promise<PdfDoc> } }

/** A shape without its fill. */
function plainFill(s: Stroke): Stroke {
  const out = { ...s };
  delete out.fill;
  return out;
}

const TOOL_WORDS: Record<Tool, { label: string; icon: string; key: string }> = {
  pen: { label: 'Pen', icon: 'pen-line', key: 'P' },
  highlighter: { label: 'Highlighter', icon: 'highlighter', key: 'K' },
  eraser: { label: 'Eraser', icon: 'eraser', key: 'E' },
  lasso: { label: 'Lasso', icon: 'lasso', key: 'L' },
  hand: { label: 'Hand, to move the page', icon: 'hand', key: 'H' },
};
/** The ink types in the toolbar (2026-11-30): each writes with the pen tool. */
const KIND_WORDS: Record<PenKind, { label: string; icon: string; key: string }> = {
  pen: { label: 'Pen', icon: 'pen-line', key: 'P' },
  pencil: { label: 'Pencil', icon: 'pencil', key: 'N' },
  ink: { label: 'Ink, a fountain pen', icon: 'pen-tool', key: 'I' },
};
/** How long the pen rests at the end of a stroke before it snaps to a shape, and how far it may wander (screen px). */
const HOLD_MS = 500;
const HOLD_SLACK = 3;
const WIDTH_WORDS = ['Fine', 'Medium', 'Bold'];
const COLOUR_WORDS: Record<Colour, string> = { ink: 'Ink', blue: 'Blue', red: 'Red', green: 'Green' };
/** Line height, grid size and dot spacing in millimetres (1.8.0: real units). */
const SIZE_MM = [5, 6, 7, 8, 10, 12];
const PAGE_WORDS: Record<PageSize, string> = { a4: 'A4 pages', letter: 'Letter pages', a5: 'A5 pages' };
const PAPER_COLOUR_WORDS: Record<PaperColour, string> = { white: 'White paper', cream: 'Cream paper', dark: 'Dark paper' };
/** The eraser's three sizes, as its radius on screen. */
const ERASER_SIZES = [6, 12, 22];
const ERASER_WORDS = ['Small eraser', 'Medium eraser', 'Large eraser'];
const HIGHLIGHT_WORDS = ['Thin highlighter', 'Medium highlighter', 'Wide highlighter'];
const HIGHLIGHT_COLOUR_WORDS = ['Yellow', 'Green', 'Blue', 'Pink'];
const SAVE_AFTER = 700;
const PAD = 24;
/** How far above the selection its rotate handle sits, and how far a handle reaches, on screen. */
const ROTATE_LIFT = 26;
const HANDLE_REACH = 14;
/** Where the bar was put on this device (1.14.0). */
const BAR_AT = 'icor-ink-bar-at';
/** What ⌘C or Copy took, for ⌘V or a paste in any Ink note. */
let clipboard: Stroke[] = [];

interface Theme { page: string; desk: string; line: string; dot: string; sel: string; link: string; ink: Record<Colour, string> }
interface Gesture { kind: 'pan' | 'pinch'; startCam: { x: number; y: number; z: number }; sx: number; sy: number; dist: number }

/* An EditableFileView since 1.19.0 (ICOR-77): its title in the view header is Obsidian's own, renamed in place (↵ or
 * leaving it), as an image's or a PDF's. Naming a handwritten note happens there, never in a dialog; the plugin's
 * rename listener keeps the ink file in step. */
export class InkView extends EditableFileView {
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
  private kind: PenKind = 'pen';
  private width: number = WIDTHS[1];
  private toText: HTMLButtonElement | null = null;
  /** which To text request is the current one: a new request or Close moves it on, so a late answer is dropped */
  readRun = 0;
  private textPanel: HTMLElement | null = null;
  /** the name read from the handwriting, offered under the title while the note has the name it was made with */
  private suggestion = '';
  private suggestEl: HTMLElement | null = null;
  private grains = new Map<string, CanvasPattern>();
  /** the shape converter: when the pen is held still this long at the end of a stroke, the stroke becomes a shape */
  private holdTimer: number | null = null;
  private holdAt: { x: number; y: number } | null = null;
  /** the points the browser predicts the pen will reach next: drawn ahead of the stroke, never saved */
  private predicted: number[] = [];
  /** the last stroke's pen samples as they came, for *Copy the last stroke's pen data* (1.15.0): what the iPad really
   *  sends, so a broken line can be traced to its cause */
  private penLog: number[][] = [];
  /** a multi-finger touch that may be a tap (undo, redo) */
  private tap: { start: number; fingers: number; moved: number; origin: Map<number, { x: number; y: number }> } | null = null;
  private spaceDown = false;

  /** the stroke being drawn; `rough` is set once it has snapped to a shape, and keeps the stroke as drawn */
  /** the stroke being drawn; once it has snapped to a shape, `rough` keeps it as drawn, and `held` the shape as it
   *  snapped and where the pen was, so moving the pen still holding adjusts it (1.11.0) */
  private drawing: { id: number; stroke: Stroke; rough?: Stroke; held?: { geom: Geom; at: [number, number] }; trace?: LiveTrace<Path2D>; last?: { pressure: number; tilted: boolean; altitude: number }; at?: number } | null = null;
  /** an eraser gesture: whole strokes taken (`ids`), or, cutting, the path so far, the strokes it cut (`hit`, as they
   *  were) and what is left of each (`pieces`) */
  private erasing: { id: number; ids: Set<string>; path: number[]; hit: Map<string, { stroke: Stroke; at: number }>; pieces: Map<string, { stroke: Stroke; path: Path2D }[]>; cuts: Map<string, { cut: Cut; stroke: Stroke; at: number }>; seen: number; frame: number } | null = null;
  private lasso: { id: number; loop: number[]; x: number; y: number } | null = null;
  private moving: { id: number; x: number; y: number; dx: number; dy: number } | null = null;
  /** the writing magnifier (1.12.0): the box on the page that the pane at the bottom shows enlarged, where the next
   *  line starts, and the pointer writing in the pane right now */
  private mag: { x: number; y: number; w: number; h: number; left: number } | null = null;
  private magPane!: HTMLElement;
  private magCanvas!: HTMLCanvasElement;
  private magPointer: number | null = null;
  /** the element a pointer went down on, so its moves keep coming there */
  private inputEl: HTMLElement | null = null;
  /** the PDF the notebook is written on (1.13.0): its pages drawn at the current zoom, as they come */
  private pdf: { path: string; doc: PdfDoc | null; pages: Map<number, { w: number; canvas: HTMLCanvasElement }>; busy: Set<number> } | null = null;
  /** the alignment guides while a selection moves (1.11.0) */
  private guides: { gx: number | null; gy: number | null } | null = null;
  private selection = new Set<string>();
  /** a corner or the rotate handle being dragged: the selection as it was, and as it would be now (1.5.0) */
  private transform: { id: number; kind: 'scale' | 'rotate'; corner: number; box: Box; from: Stroke[]; to: Stroke[]; paths: Map<string, Path2D>; start: number } | null = null;
  /** a shape's corner, end or side being dragged (1.6.0) */
  private reshaping: { id: number; index: number; from: Stroke; to: Stroke; path: Path2D } | null = null;
  private fillBtn: HTMLElement | null = null;
  private openBtn: HTMLElement | null = null;
  /** the links the handwritten note's "Links in the ink" section was last kept to (1.9.0) */
  private noteLinks = '';
  /** "Page 2 of 5", while a notebook has pages (1.8.0) */
  private pageEl!: HTMLElement;
  /** the pen card, open under the pen button (1.7.0) */
  private card: HTMLElement | null = null;
  /** focus: Obsidian's own interface hidden around the page (1.14.0) */
  private focused = false;
  /** The tab group that holds this view while it has the focus: it stays, every other group is hidden. */
  private focusTabs: Element | null = null;
  /** the colour card, open under the More colours button (1.14.0) */
  private colourPop: HTMLElement | null = null;
  /** the eyedropper: the next tap on the page picks a colour from the ink there */
  private picking = false;
  /** the lasso draws freely or as a rectangle */
  private lassoShape: 'free' | 'rect' = 'free';
  private selBar!: HTMLElement;
  /** after a loop is drawn around ink with the pen: the chip that turns it into a selection */
  private loopChip: { el: HTMLElement; timer: number } | null = null;
  /** where the pointer last was on the page, for a paste */
  private lastAt: { x: number; y: number } | null = null;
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
    // Obsidian's editable title in the view header (EditableFileView wires it here)
    await super.onOpen();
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
    this.selBar = root.createDiv({ cls: 'icor-ink__selbar ik-float', attr: { role: 'toolbar', 'aria-label': 'Selection' } });
    this.pageEl = root.createDiv({ cls: 'icor-ink__pages ik-meta ik-float' });
    this.pageEl.hide();
    // the writing magnifier (1.12.0): write large in the pane, it lands small on the page
    this.magPane = root.createDiv({ cls: 'icor-ink__mag', attr: { role: 'region', 'aria-label': 'Writing magnifier' } });
    this.magCanvas = this.magPane.createEl('canvas', { cls: 'icor-ink__magcanvas' });
    const magBar = this.magPane.createDiv({ cls: 'icor-ink__magbar ik-float' });
    const magBtn = (icon: string, label: string, run: () => void) => {
      const b = magBar.createEl('button', { cls: 'ik-icon-btn', attr: { type: 'button', 'aria-label': label } });
      setIcon(b, icon);
      b.addEventListener('click', run);
    };
    magBtn('arrow-left', 'Move the magnifier back', () => this.stepMag(-1));
    magBtn('arrow-right', 'Move the magnifier on', () => this.stepMag(1));
    magBtn('corner-down-left', 'Next line', () => this.newMagLine());
    magBtn('x', 'Close the magnifier', () => this.toggleMag(false));
    this.magPane.hide();
    this.buildSelBar();

    this.addAction('file-text', 'Open as note', () => void this.plugin.openAsNote(this.leaf));
    // the live layer is drawn on every pen move: a low-latency canvas where the browser has one (Chromium; WebKit
    // ignores the hint), asked for before any other context
    this.live.getContext('2d', { desynchronized: true });
    // To text, bottom left (2026-11-30, where the double-tap stand-in was): the page, or what the lasso holds,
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
    this.applyBarPlace();
    this.wireTitle();
    // focus never outlives the view; leaving the desktop's full screen (its own Escape) leaves focus too
    this.register(() => this.toggleFocus(false));
    this.registerDomEvent(document, 'fullscreenchange', () => { if (this.focused && Platform.isDesktopApp && !document.fullscreenElement) this.toggleFocus(false); });
  }

  override async onClose(): Promise<void> {
    this.toggleFocus(false);
    this.closeColourCard();
    this.toggleOverflow(false);
    this.closeCard();
    await this.flush();
  }

  /* ---------------------------------------------------------------- the file */

  override async onLoadFile(file: TFile): Promise<void> {
    this.setSuggestion(nameSuggestion(file.basename, lastAiText(await this.app.vault.cachedRead(file))));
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
      new Notice(`${ink.name} is not an ICOR Handwriting file, so it is shown read-only and never changed.`);
    } else {
      this.doc = parsed ?? emptyDoc(this.plugin.settings.mode, this.plugin.settings.paper, this.plugin.settings.size);
    }
    this.synced = this.doc.strokes.slice();
    this.noteLinks = inkLinks(this.doc.strokes).sort().join('\n');
    void this.loadPdf();
    this.lastWritten = text;
    this.takeProps(fm);
    this.rebuildCache();
    this.fit();
    this.drawBar();
    this.paint();
  }

  /** Named (here, in the file list, anywhere): the offer under the title goes with the name it was made with. */
  override async onRename(file: TFile): Promise<void> {
    await super.onRename(file);
    if (!isDefaultName(file.basename)) this.setSuggestion('');
  }

  override async onUnloadFile(file: TFile): Promise<void> {
    this.setSuggestion('');
    await super.onUnloadFile(file);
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
    // device's strokes are lost; its paper and pages too, unless this view has a paper change not yet saved (1.15.3)
    const sheet = sheetKey(this.doc);
    this.takeRemote(text, doc.strokes);
    if (!this.sheetDirty) this.takeSheet(doc, sheet);
    this.rebuildCache();
    this.paint();
  }

  /** A paper or page change here that is not saved yet: a file from another device does not take it back. */
  private sheetDirty = false;

  /** Another device's sheet, taken: paper, pages, colour and PDF, fitting the view again when the mode changed. */
  private takeSheet(from: InkDoc, before: string) {
    const mode = this.doc.mode, pdf = this.doc.pdf;
    this.doc = withSheet(this.doc, from);
    if (sheetKey(this.doc) === before) return;
    if (this.doc.pdf !== pdf) void this.loadPdf();
    if (this.doc.mode !== mode) { this.fitted = false; this.fit(); }
    this.clamp();
    this.drawBar();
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
      if (theirs) {
        const sheet = sheetKey(this.doc);
        this.doc = { ...this.doc, strokes: mergeStrokes(this.synced, this.doc.strokes, theirs.strokes) };
        if (!this.sheetDirty) this.takeSheet(theirs, sheet);
        this.rebuildCache();
        this.paint();
      }
    }
    const text = toSvg(this.doc);
    this.sheetDirty = false;
    if (text === onDisk) { this.lastWritten = text; this.synced = this.doc.strokes.slice(); this.setStatus(''); return; }
    this.lastWritten = text;
    this.synced = this.doc.strokes.slice();
    await this.app.vault.modify(this.inkFile, text);
    this.setStatus('Saved');
    // the note lists what its ink links to, so backlinks and the graph see it (1.9.0)
    const links = inkLinks(this.doc.strokes).sort().join('\n');
    if (this.file && links !== this.noteLinks) { this.noteLinks = links; await this.plugin.syncInkLinks(this.file, links ? links.split('\n') : []); }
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
    this.sheetDirty = true;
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

    // the grip: drag the bar anywhere on the page; a double-tap puts it back on top (1.14.0)
    const grip = bar.createEl('button', { cls: 'icor-ink__grip', attr: { type: 'button', 'aria-label': 'Move the toolbar' } });
    setIcon(grip, 'grip-vertical');
    grip.addEventListener('pointerdown', (e) => this.dragBar(e, grip));
    grip.addEventListener('dblclick', () => this.placeBar(null));

    // one pen button with a dropdown for pen, pencil and ink (1.2.0); the eraser and the lasso edit; the hand moves
    const tools = bar.createDiv({ cls: 'ik-seg icor-ink__tools', attr: { role: 'group', 'aria-label': 'Tool' } });
    const kw = KIND_WORDS[this.kind];
    const pen = tools.createEl('button', { cls: 'icor-ink__pen', attr: { type: 'button', 'aria-label': `${kw.label} (${kw.key})`, 'aria-pressed': String(this.tool === 'pen') } });
    setIcon(pen, kw.icon);
    // a tap picks the pen; on the pen already, it opens the choice, like the second tap on a tool in a drawing app
    pen.addEventListener('click', () => { if (this.tool === 'pen') this.penCard(pen); else this.setTool('pen'); });
    const more = tools.createEl('button', { cls: 'icor-ink__pen-more', attr: { type: 'button', 'aria-label': 'Choose the pen type', 'aria-haspopup': 'menu' } });
    setIcon(more, 'chevron-down');
    more.addEventListener('click', () => this.penCard(pen));
    for (const t of ['highlighter', 'eraser', 'lasso', 'hand'] as Tool[]) {
      const w = TOOL_WORDS[t];
      const b = tools.createEl('button', { attr: { type: 'button', 'aria-label': `${w.label} (${w.key})`, 'aria-pressed': String(this.tool === t) } });
      setIcon(b, w.icon);
      // a second tap on the eraser opens its choices: cut or whole strokes, and what it erases (1.4.0)
      if (t === 'eraser' || t === 'lasso') b.setAttr('aria-haspopup', 'menu');
      b.addEventListener('click', () => {
        if (t === 'eraser' && this.tool === 'eraser') this.eraserMenu(b);
        else if (t === 'lasso' && this.tool === 'lasso') this.lassoMenu(b);
        else this.setTool(t);
      });
    }

    // the row under the tools follows the tool, as in the best handwriting apps: the eraser's sizes, the highlighter's
    // widths and colours, or the pen's
    const st = this.plugin.settings;
    const widths = bar.createDiv({ cls: 'ik-seg icor-ink__widths', attr: { role: 'group', 'aria-label': this.tool === 'eraser' ? 'Eraser size' : 'Width' } });
    if (this.tool === 'eraser') {
      ERASER_SIZES.forEach((r, i) => {
        const b = widths.createEl('button', { attr: { type: 'button', 'aria-label': ERASER_WORDS[i] ?? '', 'aria-pressed': String(st.eraserSize === i) } });
        b.createSpan({ cls: 'icor-ink__dot', attr: { style: `--w: ${Math.round(r * 0.9 + 3)}px` } });
        b.addEventListener('click', () => { st.eraserSize = i; void this.plugin.saveSettings(); this.drawBar(); });
      });
    } else if (this.tool === 'highlighter') {
      HIGHLIGHT_WIDTHS.forEach((w, i) => {
        const b = widths.createEl('button', { attr: { type: 'button', 'aria-label': HIGHLIGHT_WORDS[i] ?? '', 'aria-pressed': String(st.highlightWidth === w) } });
        b.createSpan({ cls: 'icor-ink__width is-highlight', attr: { style: `--w: ${Math.round(w * 0.45 + 2)}px` } });
        b.addEventListener('click', () => { st.highlightWidth = w; void this.plugin.saveSettings(); this.drawBar(); });
      });
    } else {
      WIDTHS.forEach((w, i) => {
        const b = widths.createEl('button', { attr: { type: 'button', 'aria-label': WIDTH_WORDS[i] ?? '', 'aria-pressed': String(this.width === w) } });
        b.createSpan({ cls: 'icor-ink__width', attr: { style: `--w: ${Math.round(w * 1.4 + 2)}px` } });
        b.addEventListener('click', () => { this.width = w; if (this.tool !== 'pen') this.tool = 'pen'; this.drawBar(); });
      });
    }

    const colours = bar.createDiv({ cls: 'ik-seg icor-ink__colours', attr: { role: 'group', 'aria-label': 'Colour' } });
    if (this.tool === 'highlighter') {
      HIGHLIGHT_COLOURS.forEach((c, i) => {
        const b = colours.createEl('button', { attr: { type: 'button', 'aria-label': HIGHLIGHT_COLOUR_WORDS[i] ?? c, 'aria-pressed': String(st.highlightColour === c) } });
        b.createSpan({ cls: 'icor-ink__swatch is-picked is-highlight' }).setCssProps({ '--icor-ink-picked': c });
        b.addEventListener('click', () => { st.highlightColour = c; void this.plugin.saveSettings(); this.drawBar(); });
      });
    } else for (const c of COLOURS) {
      const b = colours.createEl('button', { attr: { type: 'button', 'aria-label': COLOUR_WORDS[c], 'aria-pressed': String(this.colour === c) } });
      b.createSpan({ cls: `icor-ink__swatch is-${c}` });
      b.addEventListener('click', () => { this.colour = c; if (this.tool !== 'pen') this.tool = 'pen'; this.drawBar(); });
    }
    // one more button holds the rest (1.14.0: the bar "looks bad this way with the huge process button and two
    // rows"): the colours picked last, the system's picker and the eyedropper
    const custom = this.plugin.settings.picked;
    if (this.tool !== 'highlighter') {
      const isOther = !isColour(this.colour);
      const more = colours.createEl('button', { cls: 'icor-ink__morecolours', attr: { type: 'button', 'aria-label': 'More colours', 'aria-haspopup': 'dialog', 'aria-pressed': String(isOther || this.picking) } });
      const sw = more.createSpan({ cls: `icor-ink__swatch ${isOther ? 'is-picked' : 'is-rainbow'}` });
      if (isOther) sw.setCssProps({ '--icor-ink-picked': this.colour });
      more.addEventListener('click', () => this.colourCard(more, custom));
    }

    const edits = bar.createDiv({ cls: 'icor-ink__group' });
    iconBtn(edits, 'undo-2', 'Undo', () => this.undo(), { disabled: !this.history.canUndo });
    iconBtn(edits, 'redo-2', 'Redo', () => this.redo(), { disabled: !this.history.canRedo });
    iconBtn(edits, 'notebook-tabs', 'Paper', (ev) => this.paperMenu(ev));
    iconBtn(edits, 'zoom-in', 'Writing magnifier (M)', () => this.toggleMag(!this.mag), { pressed: !!this.mag });
    iconBtn(edits, this.focused ? 'minimize' : 'maximize', this.focused ? 'Leave focus (F)' : 'Focus on the page (F)', () => this.toggleFocus(), { pressed: this.focused });

    // what does not fit the page goes into More (1.15.6); hidden while everything fits
    const overflowBtn = bar.createEl('button', { cls: 'ik-icon-btn icor-ink__overflowbtn', attr: { type: 'button', 'aria-label': 'More tools', 'aria-expanded': String(this.overflowOpen) } });
    setIcon(overflowBtn, 'more-horizontal');
    overflowBtn.addEventListener('click', () => this.toggleOverflow(!this.overflowOpen));
    // Process: a calm button that shows its key, not a filled marker (1.16.1, INKLINER: "removing the prominent accent
    // color buttons … distracting from the calm and clear approach"); the page is the view's one focus
    const end = bar.createDiv({ cls: 'icor-ink__end' });
    const process = end.createEl('button', { cls: 'ik-btn ik-btn--sm icor-ink__process', attr: { type: 'button', 'aria-label': `Process (${Platform.isMacOS ? '⌘' : 'Ctrl+'}↵)` } });
    setIcon(process, 'check-check');
    this.processKey = Platform.isDesktop ? process.createSpan({ cls: 'ik-key', text: Platform.isMacOS ? '⌘↵' : 'Ctrl ↵' }) : null;
    process.addEventListener('click', (ev) => this.plugin.processMenu(this, ev));
    this.processBtn = process;
    this.barGroups = [tools, widths, colours, edits];
    this.barMore = overflowBtn;
    this.barEnd = end;
    this.fitBar();
  }

  /* ---------------------------------------------------------------- the bar on any page width (1.15.6) */

  private barGroups: HTMLElement[] = [];
  private processBtn: HTMLElement | null = null;
  private processKey: HTMLElement | null = null;

  /** Opens Process from the keyboard or a command, under its button. */
  openProcess() {
    const r = this.processBtn?.getBoundingClientRect();
    this.plugin.processMenu(this, r ? { x: r.left, y: r.bottom + 4 } : null);
  }
  private barMore: HTMLElement | null = null;
  private barEnd: HTMLElement | null = null;
  /** the groups that did not fit, in the bar's order, shown in the More card while it is open */
  private overflowed: HTMLElement[] = [];
  private overflowOpen = false;
  private overflowCard: HTMLElement | null = null;
  private overflowOff: (() => void) | null = null;

  /** Fits the bar to the page: every group back in its place, then as many as needed from the end into More. */
  private fitBar() {
    const bar = this.bar, more = this.barMore, end = this.barEnd;
    if (!bar || !more || !end || !this.barGroups.length) return;
    for (const g of this.barGroups) bar.insertBefore(g, more);
    more.show();
    const upright = bar.hasClass('is-vertical');
    const along = (el: Element) => { const r = el.getBoundingClientRect(); return upright ? r.height : r.width; };
    const room = (upright ? this.contentEl.clientHeight : this.contentEl.clientWidth) - 24;
    bar.appendChild(end);
    const key = this.processKey;
    key?.show();
    const grip = bar.querySelector('.icor-ink__grip');
    // groups into More from the end; then Process without its key cap; then Process into More (1.17.1): never clipped
    const plan = room > 0
      ? barPlan({ groups: this.barGroups.map(along), grip: (grip ? along(grip) : 0) + 10, process: along(end), keyCap: key ? along(key) + 6 : 0, more: along(more), gap: 6, room })
      : { overflow: 0, keyCap: true, processInMore: false };
    const k = plan.overflow;
    this.overflowed = k > 0 ? this.barGroups.slice(this.barGroups.length - k) : [];
    if (plan.processInMore) this.overflowed.push(end);
    for (const g of this.overflowed) g.detach();
    key?.toggle(plan.keyCap);
    more.toggle(this.overflowed.length > 0);
    if (!this.overflowed.length) this.toggleOverflow(false);
    else if (this.overflowOpen) this.fillOverflow();
  }

  /** Opens or closes the More card under its button. */
  private toggleOverflow(open: boolean) {
    this.overflowOpen = open && this.overflowed.length > 0;
    this.barMore?.setAttr('aria-expanded', String(this.overflowOpen));
    if (!this.overflowOpen) {
      this.overflowOff?.();
      this.overflowOff = null;
      for (const g of this.overflowed) g.detach();
      this.overflowCard?.remove();
      this.overflowCard = null;
      this.stage?.removeClass('is-shifted');
      return;
    }
    this.fillOverflow();
  }

  private fillOverflow() {
    const more = this.barMore;
    if (!more) return;
    let card = this.overflowCard;
    if (!card) {
      const made = this.contentEl.createDiv({ cls: 'icor-ink__overflow ik-panel ik-float', attr: { role: 'dialog', 'aria-label': 'More tools' } });
      card = made;
      this.overflowCard = made;
      const away = (ev: PointerEvent) => {
        const t = ev.target;
        // a card or menu opened from inside it (colours, paper) does not close it
        if (!(t instanceof Node) || made.contains(t) || more.contains(t) || this.colourPop?.contains(t) || (t.instanceOf(Element) && t.closest('.menu'))) return;
        this.toggleOverflow(false);
      };
      window.setTimeout(() => document.addEventListener('pointerdown', away, true), 0);
      this.overflowOff = () => document.removeEventListener('pointerdown', away, true);
    }
    card.empty();
    for (const g of this.overflowed) card.appendChild(g);
    const r = more.getBoundingClientRect(), host = this.contentEl.getBoundingClientRect();
    const x = Math.max(8, Math.min(r.right - host.left - card.offsetWidth, host.width - card.offsetWidth - 8));
    card.setCssProps({ '--x': `${Math.round(x)}px`, '--y': `${Math.round(r.bottom - host.top + 8)}px` });
    // the page moves down by the card while it is open, so nothing written lies under it (1.17.1)
    const c = card.getBoundingClientRect();
    this.stage.setCssProps({ '--icor-ink-shift': `${pageShift(c.bottom, c.top)}px` });
    this.stage.addClass('is-shifted');
  }

  /** The eraser's choices (1.4.0): cut away only what it touches (the default) or take whole strokes, and what it
   *  erases, so a highlight can stay while the ink over it goes, or the other way round. */
  private eraserMenu(anchor: HTMLElement) {
    const st = this.plugin.settings;
    const save = () => { void this.plugin.saveSettings(); this.drawBar(); };
    const menu = new Menu();
    menu.addItem((i) => i.setTitle('Erase what it touches').setIcon('scissors').setChecked(st.eraserMode === 'cut').setSection('mode')
      .onClick(() => { st.eraserMode = 'cut'; save(); }));
    menu.addItem((i) => i.setTitle('Erase whole strokes').setIcon('eraser').setChecked(st.eraserMode === 'stroke').setSection('mode')
      .onClick(() => { st.eraserMode = 'stroke'; save(); }));
    menu.addItem((i) => i.setTitle('Erases pen and pencil').setIcon('pen-line').setChecked(st.eraseInk).setSection('what')
      .onClick(() => { st.eraseInk = !st.eraseInk || !st.eraseHighlight; save(); }));
    menu.addItem((i) => i.setTitle('Erases highlighter').setIcon('highlighter').setChecked(st.eraseHighlight).setSection('what')
      .onClick(() => { st.eraseHighlight = !st.eraseHighlight || !st.eraseInk; save(); }));
    const r = anchor.getBoundingClientRect();
    menu.showAtPosition({ x: r.left, y: r.bottom + 4 });
  }

  /** The lasso draws freely around ink, or as a rectangle (1.5.0). */
  private lassoMenu(anchor: HTMLElement) {
    const menu = new Menu();
    menu.addItem((i) => i.setTitle('Freehand selection').setIcon('lasso').setChecked(this.lassoShape === 'free').onClick(() => { this.lassoShape = 'free'; }));
    menu.addItem((i) => i.setTitle('Rectangle selection').setIcon('square-dashed').setChecked(this.lassoShape === 'rect').onClick(() => { this.lassoShape = 'rect'; }));
    menu.addSeparator();
    menu.addItem((i) => i.setTitle('Select all').setIcon('box-select').onClick(() => this.selectAll()));
    const r = anchor.getBoundingClientRect();
    menu.showAtPosition({ x: r.left, y: r.bottom + 4 });
  }

  /* ---------------------------------------------------------------- the selection (1.5.0) */

  /** The bar under a selection, as in the best handwriting apps: colour, width, duplicate, copy, delete, To text. */
  private buildSelBar() {
    const bar = this.selBar;
    bar.empty();
    const btn = (icon: string, label: string, onClick: (b: HTMLElement) => void, cls = '') => {
      const b = bar.createEl('button', { cls: `ik-icon-btn ${cls}`.trim(), attr: { type: 'button', 'aria-label': label } });
      setIcon(b, icon);
      b.addEventListener('click', (ev) => { ev.stopPropagation(); onClick(b); });
      return b;
    };
    btn('palette', 'Colour', (b) => this.selColourMenu(b));
    btn('baseline', 'Width', (b) => this.selWidthMenu(b));
    this.fillBtn = btn('paint-bucket', 'Fill', () => this.editSelection((ss) => ss.map((s) => (s.geom && closed(s.geom) ? (s.fill ? plainFill(s) : { ...s, fill: true }) : s))));
    btn('copy-plus', 'Duplicate', () => this.duplicateSelection());
    btn('copy', 'Copy', () => this.copySelection());
    // into the vault (1.9.0): link the writing to a note, open the note it links to, send its text to a note
    btn('link', 'Link to a note', () => this.plugin.linkSelection(this));
    this.openBtn = btn('external-link', 'Open the linked note', () => this.openLink(this.selected().find((s) => s.link)?.link ?? null));
    btn('send', 'Send as text to a note', () => this.plugin.sendSelection(this));
    btn('scan-text', 'To text', () => void this.plugin.toText(this));
    btn('trash-2', 'Delete', () => this.deleteSelection(), 'is-danger');
    bar.hide();
  }

  /** The selected ink linked to a note (1.9.0); an empty link text takes the link away. */
  linkSelection(link: string) {
    this.editSelection((ss) => ss.map((s) => { const out = { ...s }; if (link) out.link = link; else delete out.link; return out; }));
  }

  /** Opens a note the ink links to, in a tab beside this one. */
  private openLink(link: string | null) {
    if (!link || !this.file) return;
    void this.app.workspace.openLinkText(link, this.file.path, 'split');
  }

  /** The linked ink under a point, for a tap that opens its note. */
  private linkAt(x: number, y: number): string | null {
    const hit = [...this.doc.strokes].reverse().find((s) => s.link && onStroke(s, x, y, 10 / this.cam.z));
    return hit?.link ?? null;
  }

  private selected(): Stroke[] {
    return this.doc.strokes.filter((s) => this.selection.has(s.id));
  }

  private editSelection(f: (strokes: Stroke[]) => Stroke[]) {
    const before = this.selected();
    if (!before.length) return;
    const after = f(before);
    if (after.every((s, i) => s === before[i])) return;
    this.commit({ kind: 'edit', before, after });
  }

  private selColourMenu(anchor: HTMLElement) {
    const menu = new Menu();
    for (const c of COLOURS) menu.addItem((i) => i.setTitle(COLOUR_WORDS[c]).onClick(() => this.editSelection((ss) => recoloured(ss, c))));
    const custom = this.plugin.settings.picked;
    if (custom) menu.addItem((i) => i.setTitle(`Colour ${custom}`).onClick(() => this.editSelection((ss) => recoloured(ss, custom))));
    const r = anchor.getBoundingClientRect();
    menu.showAtPosition({ x: r.left, y: r.bottom + 4 });
  }

  private selWidthMenu(anchor: HTMLElement) {
    const menu = new Menu();
    WIDTHS.forEach((w, i) => menu.addItem((it) => it.setTitle(WIDTH_WORDS[i] ?? String(w)).onClick(() => this.editSelection((ss) => rewidthed(ss, w)))));
    const r = anchor.getBoundingClientRect();
    menu.showAtPosition({ x: r.left, y: r.bottom + 4 });
  }

  private duplicateSelection() {
    const sel = this.selected();
    if (!sel.length) return;
    const made = copies(sel, 16 / this.cam.z, 16 / this.cam.z);
    this.commit({ kind: 'add', strokes: made });
    this.selection = new Set(made.map((s) => s.id));
    this.paint();
  }

  private copySelection(): boolean {
    const sel = this.selected();
    if (!sel.length) return false;
    clipboard = sel.map((s) => ({ ...s, pts: s.pts.slice() }));
    new Notice(sel.length === 1 ? 'Copied 1 stroke' : `Copied ${sel.length} strokes`);
    return true;
  }

  private paste() {
    if (!clipboard.length || this.readOnly) return;
    const box = unionBox(clipboard);
    let dx = 16 / this.cam.z, dy = 16 / this.cam.z;
    // where the pointer is, when it is over the page; else just beside the original
    if (box && this.lastAt) { dx = this.lastAt.x - (box.x + box.w / 2); dy = this.lastAt.y - (box.y + box.h / 2); }
    const made = copies(clipboard, dx, dy);
    this.tool = 'lasso';
    this.commit({ kind: 'add', strokes: made });
    this.selection = new Set(made.map((s) => s.id));
    this.drawBar();
    this.paint();
  }

  private selectAll() {
    if (!this.doc.strokes.length) return;
    this.tool = 'lasso';
    this.selection = new Set(this.doc.strokes.map((s) => s.id));
    this.drawBar();
    this.paint();
  }

  /** Puts the selection bar under the selection (above it near the bottom), or hides it. */
  private placeSelBar(box: Box | null) {
    const bar = this.selBar;
    if (!bar) return;
    if (!box || this.moving || this.transform || this.reshaping || this.lasso || this.readOnly) { bar.hide(); return; }
    const shape = this.selectedShape();
    this.fillBtn?.toggle(!!shape?.geom && closed(shape.geom));
    this.openBtn?.toggle(this.selected().some((s) => s.link));
    this.fillBtn?.setAttr('aria-pressed', String(!!shape?.fill));
    const z = this.cam.z;
    bar.show();
    const w = bar.offsetWidth || 260, h = bar.offsetHeight || 40;
    const left = (box.x + box.w / 2 - this.cam.x) * z - w / 2;
    let top = (box.y + box.h - this.cam.y) * z + 14;
    if (top + h > this.size.h - 8) top = (box.y - this.cam.y) * z - h - ROTATE_LIFT - 18;
    bar.setCssProps({ '--x': `${Math.round(Math.max(8, Math.min(this.size.w - w - 8, left)))}px`, '--y': `${Math.round(Math.max(8, top))}px` });
  }

  /** After a loop drawn around ink with the pen (Circle to lasso): a chip that turns the loop into a selection. */
  private offerLoop(loopStroke: Stroke, ids: string[]) {
    this.dropChip();
    const end = loopStroke.pts;
    const x = (end[end.length - 3] ?? 0), y = (end[end.length - 2] ?? 0);
    const el = this.contentEl.createEl('button', { cls: 'icor-ink__chip ik-btn ik-btn--sm ik-float', attr: { type: 'button' } });
    setIcon(el.createSpan(), 'lasso');
    el.createSpan({ text: 'Select' });
    el.setCssProps({ '--x': `${Math.round((x - this.cam.x) * this.cam.z + 12)}px`, '--y': `${Math.round((y - this.cam.y) * this.cam.z + 12)}px` });
    el.addEventListener('click', () => {
      this.dropChip();
      const step = removeStep(this.doc.strokes, [loopStroke.id]);
      if (step) this.commit(step);
      this.tool = 'lasso';
      this.selection = new Set(ids.filter((id) => this.doc.strokes.some((s) => s.id === id)));
      this.drawBar();
      this.paint();
    });
    this.loopChip = { el, timer: window.setTimeout(() => this.dropChip(), 4000) };
  }

  private dropChip() {
    if (!this.loopChip) return;
    window.clearTimeout(this.loopChip.timer);
    this.loopChip.el.remove();
    this.loopChip = null;
  }

  private paperMenu(ev: MouseEvent) {
    const menu = new Menu();
    for (const m of ['notebook', 'canvas'] as Mode[]) {
      menu.addItem((i) => i.setTitle(MODE_WORDS[m]).setIcon(m === 'notebook' ? 'notebook' : 'infinity').setChecked(this.doc.mode === m)
        .setSection('mode').onClick(() => void this.setPaper({ mode: m })));
    }
    for (const p of PAPERS) {
      menu.addItem((i) => i.setTitle(PAPER_WORDS[p]).setIcon({ blank: 'square', lines: 'rows-3', grid: 'layout-grid', dots: 'grip', margin: 'text', cornell: 'layout-panel-left', isometric: 'triangle', music: 'music' }[p])
        .setChecked(this.doc.paper === p).setSection('paper').onClick(() => void this.setPaper({ paper: p })));
    }
    const sizeWord = this.doc.paper === 'grid' ? 'Grid size' : this.doc.paper === 'dots' ? 'Dot spacing' : 'Line height';
    if (this.doc.mode === 'notebook') {
      // pages (1.8.0): one endless page, or sheets one after another with a fresh one always waiting at the end
      menu.addItem((i) => i.setTitle('One endless page').setIcon('scroll').setChecked(!this.doc.page).setSection('pages').onClick(() => this.setSheet({ page: null })));
      for (const ps of PAGE_SIZES) menu.addItem((i) => i.setTitle(PAGE_WORDS[ps]).setIcon('file').setChecked(this.doc.page === ps && !this.doc.pdf).setSection('pages').onClick(() => { if (this.doc.pdf) this.dropPdf(); this.setSheet({ page: ps }); }));
      // a PDF from the vault as the pages (1.13.0)
      menu.addItem((i) => i.setTitle(this.doc.pdf ? `On ${this.doc.pdf.replace(/^.*\//, '')}` : 'Write on a PDF…').setIcon('file-text').setChecked(!!this.doc.pdf).setSection('pages').onClick(() => this.choosePdf()));
      if (this.doc.pdf) menu.addItem((i) => i.setTitle('Back to plain pages').setIcon('file-x').setSection('pages').onClick(() => this.dropPdf()));
    }
    menu.addItem((i) => i.setTitle('Paper follows the theme').setIcon('sun-moon').setChecked(!this.doc.paperColour).setSection('colour').onClick(() => this.setSheet({ paperColour: null })));
    for (const pc of PAPER_COLOURS) menu.addItem((i) => i.setTitle(PAPER_COLOUR_WORDS[pc]).setIcon(pc === 'dark' ? 'moon' : 'sun').setChecked(this.doc.paperColour === pc).setSection('colour').onClick(() => this.setSheet({ paperColour: pc })));
    for (const mm of SIZE_MM) {
      const n = Math.round(mm * UNITS_PER_MM);
      menu.addItem((i) => i.setTitle(`${sizeWord} ${mm} mm`).setChecked(Math.abs(inMm(this.doc.size) - mm) < 0.3).setSection('size')
        .onClick(() => void this.setPaper({ size: n })));
    }
    // when a line looks wrong: what the device really sent for the last stroke, to paste into a message (1.15.1)
    if (this.penLog.length) menu.addItem((i) => i.setTitle("Copy the last stroke's pen data").setIcon('clipboard-copy').setSection('help').onClick(() => void this.copyPenLog()));
    menu.showAtMouseEvent(ev);
  }

  /** Pages and the paper's colour (1.8.0): kept with the ink in its file, not as properties of the note. */
  private setSheet(change: { page?: PageSize | null; paperColour?: PaperColour | null }) {
    if (change.page !== undefined) { if (change.page) this.doc.page = change.page; else delete this.doc.page; }
    if (change.paperColour !== undefined) { if (change.paperColour) this.doc.paperColour = change.paperColour; else delete this.doc.paperColour; }
    this.sheetDirty = true;
    this.clamp();
    this.paint();
    this.schedule();
  }

  /** A colour from the system picker: drawn with at once, and kept on the picker's swatch for next time. */
  private pickColour(value: string) {
    const c = picked(value);
    if (!c || (c === this.colour && c === this.plugin.settings.picked)) return;
    this.colour = c;
    this.tool = 'pen';
    this.plugin.settings.picked = c;
    this.rememberColour(c);
    void this.plugin.saveSettings();
    this.drawBar();
  }

  /* ---------------------------------------------------------------- the bar (1.14.0) */

  /** The colours beyond the four: the ones picked last, the system's picker and the eyedropper, in a small card. The
   *  picker's colour field is what the finger or the Pencil taps (iPadOS opens it only for a real tap on it). */
  private colourCard(anchor: HTMLElement, custom: StrokeColour | null) {
    if (this.colourPop) { this.closeColourCard(); return; }
    const pop = this.contentEl.createDiv({ cls: 'icor-ink__colourcard ik-panel ik-float', attr: { role: 'dialog', 'aria-label': 'More colours' } });
    this.colourPop = pop;
    const r = anchor.getBoundingClientRect(), host = this.contentEl.getBoundingClientRect();
    pop.setCssProps({ '--x': `${Math.round(Math.max(8, r.left - host.left - 8))}px`, '--y': `${Math.round(r.bottom - host.top + 8)}px` });
    const row = pop.createDiv({ cls: 'ik-seg icor-ink__colourrow' });
    const recent = this.plugin.settings.recentColours.length ? this.plugin.settings.recentColours : custom && isPicked(custom) ? [custom] : [];
    for (const rc of recent) {
      const b = row.createEl('button', { attr: { type: 'button', 'aria-label': `Colour ${rc}`, 'aria-pressed': String(this.colour === rc) } });
      b.createSpan({ cls: 'icor-ink__swatch is-picked' }).setCssProps({ '--icor-ink-picked': rc });
      b.addEventListener('click', () => { this.colour = rc; this.tool = 'pen'; this.closeColourCard(); this.drawBar(); });
    }
    const picker = row.createEl('label', { cls: 'icor-ink__more', attr: { 'aria-label': 'Any colour' } });
    picker.createSpan({ cls: 'icor-ink__swatch is-rainbow' });
    const input = picker.createEl('input', { cls: 'icor-ink__picker', attr: { type: 'color', 'aria-label': 'Any colour' } });
    input.value = custom && isPicked(custom) ? custom : '#7a5cff';
    input.addEventListener('input', () => this.pickColour(input.value));
    input.addEventListener('change', () => { this.pickColour(input.value); this.closeColourCard(); });
    const drop = row.createEl('button', { cls: 'icor-ink__drop', attr: { type: 'button', 'aria-label': 'Pick a colour from the page', 'aria-pressed': String(this.picking) } });
    setIcon(drop, 'pipette');
    drop.addEventListener('click', () => { this.picking = true; this.closeColourCard(); this.drawBar(); this.cursor(); });
    const away = (ev: PointerEvent) => { if (!pop.contains(ev.target as Node) && !anchor.contains(ev.target as Node)) this.closeColourCard(); };
    window.setTimeout(() => document.addEventListener('pointerdown', away, true), 0);
    this.colourOff = () => document.removeEventListener('pointerdown', away, true);
  }

  private colourOff: (() => void) | null = null;

  private closeColourCard() {
    this.colourOff?.();
    this.colourOff = null;
    this.colourPop?.remove();
    this.colourPop = null;
  }

  /** Where the bar sits on the page, kept per device: its middle as a share of the width, its top as a share of the
   *  height; null puts it back on top in the middle. */
  private placeBar(at: { fx: number; fy: number; side?: 'left' | 'right' } | null) {
    if (at) this.app.saveLocalStorage(BAR_AT, at); else this.app.saveLocalStorage(BAR_AT, null);
    this.applyBarPlace();
  }

  private applyBarPlace() {
    const raw: unknown = this.app.loadLocalStorage(BAR_AT);
    const at = raw && typeof raw === 'object' ? (raw as { fx?: unknown; fy?: unknown; side?: unknown }) : null;
    const ok = at && typeof at.fx === 'number' && typeof at.fy === 'number';
    const side = ok && (at.side === 'left' || at.side === 'right') ? at.side : null;
    this.bar.toggleClass('is-placed', !!ok);
    // docked on a side, the bar stands upright, where it fits a tablet held upright (1.14.0)
    this.bar.toggleClass('is-vertical', !!side);
    this.bar.toggleClass('is-left', side === 'left');
    this.bar.toggleClass('is-right', side === 'right');
    if (ok) this.bar.setCssProps({ '--bar-x': `${(at.fx as number) * 100}%`, '--bar-y': `${(at.fy as number) * 100}%` });
    this.fitBar();
  }

  /** Drags the bar by its grip, kept inside the view. */
  private dragBar(e: PointerEvent, grip: HTMLElement) {
    e.preventDefault();
    const host = this.contentEl.getBoundingClientRect(), b = this.bar.getBoundingClientRect();
    const dx = e.clientX - (b.left + b.width / 2), dy = e.clientY - b.top;
    try { grip.setPointerCapture(e.pointerId); } catch { /* not an active pointer */ }
    let at: { fx: number; fy: number; side?: 'left' | 'right' } | null = null;
    const move = (ev: PointerEvent) => {
      // the pointer near the left or right edge docks the bar there, upright; anywhere else it lies flat
      const px = ev.clientX - host.left;
      const side = px < 56 ? 'left' : px > host.width - 56 ? 'right' : undefined;
      const nb = this.bar.getBoundingClientRect();
      const cx = Math.max(nb.width / 2 + 4, Math.min(host.width - nb.width / 2 - 4, ev.clientX - dx - host.left));
      const top = Math.max(4, Math.min(host.height - nb.height - 4, ev.clientY - (side ? 16 : dy) - host.top));
      at = side ? { fx: cx / host.width, fy: top / host.height, side } : { fx: cx / host.width, fy: top / host.height };
      this.app.saveLocalStorage(BAR_AT, at);
      this.applyBarPlace();
    };
    const up = () => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
      grip.removeEventListener('pointercancel', up);
      if (at) this.placeBar(at);
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', up);
  }

  /** Focus on the page: Obsidian's own interface (sidebars, ribbon, tabs, header, status bar) hidden around Ink, and
   *  on the desktop the window full screen. Escape, F or the button again bring it all back. */
  toggleFocus(on = !this.focused) {
    if (on === this.focused) return;
    this.focused = on;
    const leaf = this.containerEl.closest('.workspace-leaf');
    document.body.toggleClass('icor-ink-focus', on);
    leaf?.toggleClass('is-ink-focus', on);
    this.focusTabs?.removeClass('icor-ink-focus-tabs');
    this.focusTabs = on ? leaf?.closest('.workspace-tabs') ?? null : null;
    this.focusTabs?.addClass('icor-ink-focus-tabs');
    if (Platform.isDesktopApp) {
      try {
        if (on && !document.fullscreenElement) void document.documentElement.requestFullscreen();
        if (!on && document.fullscreenElement) void document.exitFullscreen();
      } catch { /* full screen refused: the interface stays hidden all the same */ }
    }
    this.drawBar();
    window.requestAnimationFrame(() => this.resize());
  }

  /** A colour at the front of the recent swatches, four at most. */
  private rememberColour(c: StrokeColour) {
    if (!isPicked(c)) return;
    const st = this.plugin.settings;
    st.recentColours = [c, ...st.recentColours.filter((x) => x !== c)].slice(0, 4);
  }

  /* ---------------------------------------------------------------- the pen card (1.7.0) */

  /** The pen card, under the pen button: a sample stroke that shows the settings as they change, the three pens, and
   *  the sliders for pressure, smoothing and (for ink) the nib angle, as in the best handwriting apps. */
  private penCard(anchor: HTMLElement) {
    if (this.card) { this.closeCard(); return; }
    const card = this.contentEl.createDiv({ cls: 'icor-ink__card ik-panel ik-float', attr: { role: 'dialog', 'aria-label': 'Pen' } });
    this.card = card;
    const r = anchor.getBoundingClientRect(), host = this.contentEl.getBoundingClientRect();
    card.setCssProps({ '--x': `${Math.round(Math.max(8, r.left - host.left - 8))}px`, '--y': `${Math.round(r.bottom - host.top + 8)}px` });
    const sample = card.createEl('canvas', { cls: 'icor-ink__sample' });
    const kinds = card.createDiv({ cls: 'ik-seg icor-ink__cardkinds', attr: { role: 'group', 'aria-label': 'Pen type' } });
    const body = card.createDiv({ cls: 'icor-ink__cardbody' });
    const draw = () => this.drawSample(sample);
    const build = () => {
      kinds.empty();
      for (const k of Object.keys(KIND_WORDS) as PenKind[]) {
        const w = KIND_WORDS[k];
        const b = kinds.createEl('button', { attr: { type: 'button', 'aria-label': `${w.label} (${w.key})`, 'aria-pressed': String(this.kind === k) } });
        setIcon(b, w.icon);
        b.createSpan({ text: k === 'ink' ? 'Ink' : w.label });
        b.addEventListener('click', () => { this.kind = k; this.tool = 'pen'; this.drawBar(); build(); });
      }
      body.empty();
      const style = this.plugin.settings.penStyles[this.kind];
      const slider = (label: string, value: number, min: number, max: number, step: number, show: (v: number) => string, set: (v: number) => void) => {
        const row = body.createDiv({ cls: 'icor-ink__slider' });
        const head = row.createDiv({ cls: 'icor-ink__sliderhead' });
        head.createSpan({ cls: 'ik-section-head', text: label });
        const out = head.createSpan({ cls: 'ik-meta', text: show(value) });
        const input = row.createEl('input', { attr: { type: 'range', min: String(min), max: String(max), step: String(step), 'aria-label': label } });
        input.value = String(value);
        input.addEventListener('input', () => { const v = Number(input.value); set(v); out.setText(show(v)); draw(); });
        input.addEventListener('change', () => void this.plugin.saveSettings());
      };
      const pct = (v: number) => `${Math.round(v * 100)}%`;
      slider('Pressure', style.ps, 0, 1, 0.05, pct, (v) => { style.ps = v; });
      slider('Smoothing', style.sm, 0, 1, 0.05, pct, (v) => { style.sm = v; });
      if (this.kind === 'ink') {
        slider('Nib angle', style.nib, -90, 90, 5, (v) => `${v}°`, (v) => { style.nib = v; });
        const hands = body.createDiv({ cls: 'icor-ink__hands' });
        const hand = (label: string, nib: number) => {
          const b = hands.createEl('button', { cls: 'ik-btn ik-btn--sm', text: label, attr: { type: 'button' } });
          b.addEventListener('click', () => { style.nib = nib; void this.plugin.saveSettings(); build(); });
        };
        hand('Right hand', -45);
        hand('Left hand', 45);
      }
      const reset = body.createEl('button', { cls: 'ik-btn ik-btn--sm', text: 'Reset this pen', attr: { type: 'button' } });
      reset.addEventListener('click', () => { Object.assign(style, DEFAULT_PEN_STYLE); void this.plugin.saveSettings(); build(); });
      draw();
    };
    build();
    // the card closes on a tap elsewhere or Escape
    const away = (ev: PointerEvent) => { if (!card.contains(ev.target as Node) && !anchor.contains(ev.target as Node)) this.closeCard(); };
    const esc = (ev: KeyboardEvent) => { if (ev.key === 'Escape') this.closeCard(); };
    window.setTimeout(() => { document.addEventListener('pointerdown', away, true); document.addEventListener('keydown', esc, true); }, 0);
    this.cardOff = () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', esc, true); };
  }

  private cardOff: (() => void) | null = null;

  private closeCard() {
    this.cardOff?.();
    this.cardOff = null;
    this.card?.remove();
    this.card = null;
  }

  /** The card's sample: an S-curve written with the pen as it is set now, pressing harder in the middle. */
  private drawSample(c: HTMLCanvasElement) {
    const w = 248, h = 64, dpr = window.devicePixelRatio || 1;
    c.width = w * dpr; c.height = h * dpr;
    c.setCssProps({ width: `${w}px`, height: `${h}px` });
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const style = this.plugin.settings.penStyles[this.kind];
    const pts: number[] = [];
    for (let i = 0; i <= 60; i++) { const t = i / 60; pts.push(16 + t * (w - 32), h / 2 - Math.sin(t * Math.PI * 2) * (h / 2 - 14), 0.2 + 0.8 * Math.sin(t * Math.PI)); }
    const stroke: Stroke = { id: 'sample', colour: this.colour, width: this.width * 1.6, pen: true, pts, ps: style.ps, sm: style.sm };
    if (this.kind !== 'pen') stroke.kind = this.kind;
    if (this.kind === 'ink') stroke.nib = style.nib;
    ctx.globalAlpha = this.kind === 'pencil' ? pencilAlpha(stroke) : 1;
    ctx.fillStyle = this.inkColour(this.colour);
    ctx.fill(inkPath(stroke));
  }

  /** The strokes To text reads: what the lasso holds, else the whole page. */
  targetStrokes(): Stroke[] {
    return this.selection.size ? this.doc.strokes.filter((s) => this.selection.has(s.id)) : this.doc.strokes;
  }

  /** The text To text brought back, in a panel over the page: selectable, with Copy; `null` closes it. */
  showText(state: { reading: true } | { text: string; note: string; cost?: string[]; suggest?: string } | { error: string; cost?: string[] } | null) {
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
    // a note still called "Handwritten note": its first words offered as its name, as one quiet line under the
    // title (1.19.0, ICOR-77; a button in this panel before)
    if (state.suggest) this.setSuggestion(state.suggest);
    costs(state.cost);
  }

  /* ---------------------------------------------------------------- naming, in the title (1.19.0, ICOR-77) */

  /** The view header's title: Obsidian's own, editable (EditableFileView). 1.19.1: not called titleEl, which Obsidian
   *  1.15 sets on every view as an element (the method was shadowed: "this.titleEl is not a function", the view failed
   *  to open). */
  headerTitle(): HTMLElement | null {
    return this.containerEl.querySelector<HTMLElement>('.view-header-title');
  }

  /** Puts the cursor in the title with the name after its date selected, so typing names the note and the date stays
   *  in front. Obsidian renames on ↵ or when the title is left. */
  focusTitle() {
    const t = this.headerTitle();
    const file = this.file;
    if (!t || !file) return;
    t.focus();
    const node = t.firstChild;
    const sel = t.doc.getSelection();
    if (!sel) return;
    const r = t.doc.createRange();
    const text = node?.textContent ?? '';
    const from = text.length - bareTitle(text).length;
    if (node && node.nodeType === Node.TEXT_NODE) { r.setStart(node, from); r.setEnd(node, text.length); } else r.selectNodeContents(t);
    sel.removeAllRanges();
    sel.addRange(r);
  }

  /** ↵ in the title while it still says the name the note was made with, and a name was read: that name, through the
   *  plugin's nameNote (the date kept in front). A title the person changed is Obsidian's to rename. */
  private wireTitle() {
    const t = this.headerTitle();
    if (!t) return;
    this.registerDomEvent(t, 'keydown', (e: KeyboardEvent) => {
      const file = this.file;
      if (e.key !== 'Enter' || e.isComposing || !this.suggestion || !file || (t.textContent ?? '').trim() !== file.basename) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.applySuggestion();
    }, { capture: true });
  }

  /** The quiet line under the title, "Name it “Roof plan”? ↵", or none. */
  setSuggestion(name: string) {
    this.suggestion = this.file && isDefaultName(this.file.basename) ? name : '';
    this.suggestEl?.remove();
    this.suggestEl = null;
    if (!this.suggestion) return;
    const line = this.contentEl.createDiv({ cls: 'icor-ink__suggest ik-meta', attr: { role: 'button', tabindex: '0', 'aria-label': `${suggestionLine(this.suggestion)} Enter names it` } });
    line.createSpan({ text: suggestionLine(this.suggestion) });
    line.createSpan({ cls: 'ik-key ik-key--quiet', text: '↵', attr: { 'aria-hidden': 'true' } });
    line.addEventListener('click', () => this.applySuggestion());
    line.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); this.applySuggestion(); } });
    this.suggestEl = line;
  }

  private applySuggestion() {
    const file = this.file;
    const name = this.suggestion;
    if (!file || !name) return;
    this.setSuggestion('');
    this.headerTitle()?.blur();
    void this.plugin.nameNote(file, name);
  }

  private setTool(t: Tool) {
    this.tool = t;
    if (t !== 'lasso') this.selection.clear();
    this.dropChip();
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
    this.sizeMag();
    this.fitBar();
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
    const ph = pageHeight(this.doc);
    // with pages, down to the end of the empty page after the last one written on
    const pdfEnd = this.doc.pdf && this.doc.pdfHeights?.length ? pdfTops(this.doc.pdfHeights).end : 0;
    const bottom = pdfEnd ? Math.max(viewH, pdfEnd + PAD, this.inkBottom() + PAD) : ph ? Math.max(viewH, pageCount(this.inkBottom(), ph) * ph + PAD) : notebookHeight(this.inkBottom(), viewH, this.doc.size);
    this.cam.y = Math.min(bottom - viewH, Math.max(-PAD / z, this.cam.y));
  }

  private inkBottom(): number {
    let b = 0;
    for (const c of this.cache.values()) b = Math.max(b, c.box.y + c.box.h);
    return b;
  }

  private toPage(clientX: number, clientY: number): { x: number; y: number } {
    // in the magnifier (or a stroke begun there): its box, enlarged to the pane (1.12.0)
    if (this.mag && this.magCanvas) {
      const mr = this.magCanvas.getBoundingClientRect();
      const inPane = mr.width > 0 && clientX >= mr.left && clientX <= mr.right && clientY >= mr.top && clientY <= mr.bottom;
      if (this.magPointer !== null || inPane) { const k = mr.width / this.mag.w; return { x: this.mag.x + (clientX - mr.left) / k, y: this.mag.y + (clientY - mr.top) / k }; }
    }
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
    for (const el of [this.live, this.magCanvas]) this.wireCanvas(el);
    this.stage.addEventListener('keydown', (e) => this.key(e));
    // the space bar is heard wherever the focus is while this view is the active one (after a toolbar tap the focus is
    // on no element, and a focused button would take the space as a click), so holding it always grabs the page
    this.registerDomEvent(window, 'keydown', (e) => this.windowKey(e, true), { capture: true });
    this.registerDomEvent(window, 'keyup', (e) => this.windowKey(e, false), { capture: true });
    this.registerDomEvent(window, 'blur', () => this.setSpace(false));
  }

  /** A canvas that takes the pen: the page's own, and the magnifier's (1.12.0). */
  private wireCanvas(el: HTMLElement) {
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
  }

  /** Keeps a pointer's moves coming here when it leaves the paper. A pointer the browser does not know (a synthetic
   *  one) cannot be captured, and that must not stop the stroke. */
  private capture(id: number) {
    try { (this.inputEl ?? this.live).setPointerCapture(id); } catch { /* not an active pointer */ }
  }

  private down(e: PointerEvent) {
    this.inputEl = e.currentTarget instanceof HTMLElement ? e.currentTarget : this.live;
    if (this.inputEl === this.magCanvas && e.pointerType !== 'touch') this.magPointer = e.pointerId;
    this.stage.focus({ preventScroll: true });
    this.dropChip();
    this.lastAt = this.toPage(e.clientX, e.clientY);
    if (e.pointerType === 'pen') { this.hover = null; if (!this.plugin.penSeenHere) { this.plugin.notePenSeen(); this.drawBar(); } }
    if (e.pointerType === 'touch') this.tapDown(e);
    // the hand tool, the space bar or the middle button move the page; fingers then pan and pinch as two fingers do
    const pan = pans(e, this.tool, this.spaceDown);
    // a finger on a selection's handle or inside it edits the selection, even where fingers otherwise scroll
    const onSel = this.tool === 'lasso' && this.touches.size === 0 && this.onSelection(e.clientX, e.clientY);
    const touchScrolls = e.pointerType === 'touch' && !onSel && (pan || !fingerDraws(this.plugin.settings.fingerDraws, this.plugin.penSeenHere) || this.touches.size > 0);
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
    if (this.drawing || this.erasing || this.lasso || this.moving || this.transform || this.reshaping) return;
    e.preventDefault();
    this.capture(e.pointerId);
    if (e.pointerType === 'touch') this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const p = this.toPage(e.clientX, e.clientY);
    if (this.picking) {
      // the eyedropper: the colour of the ink under the tap (1.7.0)
      this.picking = false;
      const hit = [...this.doc.strokes].reverse().find((s) => onStroke(s, p.x, p.y, 8 / this.cam.z) || (s.fill && s.geom && insideGeom(s.geom, p.x, p.y)));
      if (hit) {
        if (hit.kind === 'highlighter' && isPicked(hit.colour)) { this.plugin.settings.highlightColour = hit.colour; this.tool = 'highlighter'; }
        else { this.colour = hit.colour; this.rememberColour(hit.colour); this.tool = 'pen'; }
        void this.plugin.saveSettings();
      }
      this.drawBar();
      this.cursor();
      return;
    }
    // a pen's eraser end and barrel button erase while held, whatever tool is chosen
    const tool: Tool = e.pointerType === 'pen' ? toolFor(e.buttons, this.tool) : this.tool;
    if (this.readOnly) return;
    if (tool === 'eraser') {
      this.erasing = { id: e.pointerId, ids: new Set(), path: [], hit: new Map(), pieces: new Map(), cuts: new Map(), seen: 0, frame: 0 };
      this.eraseAt(p.x, p.y);
      return;
    }
    if (tool === 'lasso') {
      const shape = this.selectedShape();
      if (shape?.geom) {
        // a shape's own handles: drag a corner, an end or a side (1.6.0)
        const v = vertexAt(shape.geom, p.x, p.y, HANDLE_REACH / this.cam.z);
        if (v >= 0) {
          this.reshaping = { id: e.pointerId, index: v, from: shape, to: shape, path: inkPath(shape) };
          this.paint();
          return;
        }
      }
      const sel = this.selectionBox();
      if (sel) {
        // a corner resizes, the handle above turns, inside moves (1.5.0)
        const h = handleAt(sel, p.x, p.y, HANDLE_REACH / this.cam.z, ROTATE_LIFT / this.cam.z);
        if (h >= 0) {
          const from = this.selected();
          const cx = sel.x + sel.w / 2, cy = sel.y + sel.h / 2;
          this.transform = { id: e.pointerId, kind: h === 4 ? 'rotate' : 'scale', corner: h, box: sel, from, to: from, paths: new Map(), start: Math.atan2(p.y - cy, p.x - cx) };
          this.paint();
          return;
        }
        if (inBox(sel, p.x, p.y)) { this.moving = { id: e.pointerId, x: p.x, y: p.y, dx: 0, dy: 0 }; this.paint(); return; }
      }
      this.selection.clear();
      this.lasso = { id: e.pointerId, loop: [p.x, p.y], x: p.x, y: p.y };
      this.paint();
      return;
    }
    const hl = tool === 'highlighter';
    // the pencil keeps the pen's tilt per point, to shade with the side of the lead (1.14.0)
    const shades = !hl && this.kind === 'pencil' && e.pointerType === 'pen';
    const first = { pressure: e.pressure, tilted: hasTilt(e), altitude: altitudeOf(e) };
    const pressure = inkPressure(first.pressure, first.altitude, e.pointerType === 'pen', !shades);
    this.predicted = [];
    const st = this.plugin.settings;
    const stroke: Stroke = { id: newId(), colour: hl ? st.highlightColour : this.colour, width: hl ? st.highlightWidth : this.width, pen: e.pointerType === 'pen', pts: [p.x, p.y, pressure] };
    if (hl) stroke.kind = 'highlighter';
    else {
      if (this.kind !== 'pen') stroke.kind = this.kind;
      // the pen card's style rides on the stroke, so it looks the same everywhere and later (1.7.0)
      const style = st.penStyles[this.kind];
      if (style.ps !== DEFAULT_PEN_STYLE.ps) stroke.ps = style.ps;
      if (style.sm !== DEFAULT_PEN_STYLE.sm) stroke.sm = style.sm;
      if (this.kind === 'ink' && style.nib !== DEFAULT_PEN_STYLE.nib) stroke.nib = style.nib;
      if (shades) stroke.tilt = [tiltOf(first.altitude)];
    }
    this.penLog = [[0, e.timeStamp, e.clientX, e.clientY, e.pressure, e.tiltX ?? 0, e.tiltY ?? 0, e.altitudeAngle ?? -1]];
    this.dried = 0;
    this.drawing = { id: e.pointerId, stroke, trace: new LiveTrace(() => new Path2D(), (into, part) => into.addPath(part)), last: first.pressure > 0 ? first : { ...first, pressure: 0 } };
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
    this.lastAt = this.toPage(e.clientX, e.clientY);
    if (this.reshaping && this.reshaping.id === e.pointerId) {
      const r = this.reshaping, g = r.from.geom;
      if (!g) return;
      let [x, y] = [this.lastAt.x, this.lastAt.y];
      if (this.plugin.settings.snapShapes && g.t !== 'ellipse') {
        const { targets, step } = this.snapTargets(r.from.id);
        // the shape's own other corners count too, so a side can be made level by eye
        [x, y] = snapPoint(x, y, targets, 10 / this.cam.z, step, step ? Math.min(step.step * 0.3, 8 / this.cam.z) : 0);
      }
      let geom = moveVertex(g, r.index, x, y);
      // a line's dragged end levels, stands upright or goes diagonal when nearly so
      if (geom.t === 'line') { const [ax = 0, ay = 0, bx = 0, by = 0] = geom.p; geom = { ...geom, p: r.index === 1 ? snapLine(ax, ay, bx, by) : (() => { const q = snapLine(bx, by, ax, ay); return [q[2] ?? 0, q[3] ?? 0, bx, by]; })() }; }
      r.to = { ...r.from, geom, pts: geomPts(geom) };
      r.path = inkPath(r.to);
      this.paint();
      return;
    }
    if (this.transform && this.transform.id === e.pointerId) {
      const t = this.transform;
      const p = this.lastAt;
      if (t.kind === 'scale') {
        const o = oppositeCorner(t.box, t.corner);
        t.to = scaled(t.from, o.x, o.y, dragScale(t.box, t.corner, p.x, p.y));
      } else {
        const cx = t.box.x + t.box.w / 2, cy = t.box.y + t.box.h / 2;
        t.to = rotated(t.from, cx, cy, snapAngle(Math.atan2(p.y - cy, p.x - cx) - t.start));
      }
      t.paths = new Map(t.to.map((s) => [s.id, inkPath(s)]));
      this.paint();
      return;
    }
    if (this.drawing && this.drawing.id === e.pointerId) {
      // once snapped to a shape, moving the pen still holding adjusts it (1.11.0): a line's end follows; any other shape
      // grows, shrinks and turns about its middle
      if (this.drawing.rough) {
        const h = this.drawing.held;
        if (h) {
          const p = this.toPage(e.clientX, e.clientY);
          const geom = adjustHeld(h.geom, h.at, [p.x, p.y]);
          this.drawing.stroke = { ...this.drawing.stroke, geom, pts: geomPts(geom) };
          this.paintLive();
        }
        return;
      }
      if (!this.holdAt || Math.hypot(e.clientX - this.holdAt.x, e.clientY - this.holdAt.y) > HOLD_SLACK) this.armHold(e.clientX, e.clientY);
      const d = this.drawing;
      const tilt = d.stroke.tilt;
      // each sample made whole first: one without its pressure or tilt keeps the last real one (1.15.0)
      const sample = (ev: PointerEvent) => {
        const prev = d.last ?? null;
        const fixed = repairSample(prev, ev.pressure, altitudeOf(ev), hasTilt(ev));
        return { pressure: fixed.pressure, altitude: fixed.altitude, tilted: hasTilt(ev) || !!prev?.tilted };
      };
      if (this.penLog.length < 6000) {
        // kind 1: the event itself, with how many coalesced and predicted samples it brought; kind 2: each coalesced one
        this.penLog.push([1, e.timeStamp, e.clientX, e.clientY, e.pressure, e.tiltX ?? 0, e.tiltY ?? 0, e.altitudeAngle ?? -1, events.length, typeof e.getPredictedEvents === 'function' ? e.getPredictedEvents().length : -1]);
        for (const ev of events) this.penLog.push([2, ev.timeStamp, ev.clientX, ev.clientY, ev.pressure, ev.tiltX ?? 0, ev.tiltY ?? 0, ev.altitudeAngle ?? -1]);
      }
      for (const ev of freshSamples(all, d.at ?? -Infinity)) {
        d.at = ev.timeStamp;
        const p = this.toPage(ev.clientX, ev.clientY);
        const got = sample(ev);
        if (ev.pointerType === 'pen') d.last = got;
        d.stroke.pts.push(p.x, p.y, inkPressure(got.pressure, got.altitude, ev.pointerType === 'pen', !tilt));
        if (tilt) tilt.push(tiltOf(got.altitude));
      }
      // where the pen is about to be is no longer drawn (1.15.1): a guess redrawn every frame made the tip swing, the
      // "jitter" seen on the iPad; MyScript keeps prediction off by default for the same reason
      this.predicted = [];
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
      if (this.lassoShape === 'rect') {
        const l = this.lasso, p = this.lastAt;
        l.loop = [l.x, l.y, p.x, l.y, p.x, p.y, l.x, p.y];
      } else for (const ev of all) { const p = this.toPage(ev.clientX, ev.clientY); this.lasso.loop.push(p.x, p.y); }
      this.paintLive();
      return;
    }
    if (this.moving && this.moving.id === e.pointerId) {
      const p = this.toPage(e.clientX, e.clientY);
      let dx = p.x - this.moving.x, dy = p.y - this.moving.y;
      // alignment guides (1.11.0): the selection's edges and middle snap to other ink and the page's middle
      const box = unionBox(this.selected());
      if (box) {
        const z = this.cam.z, view = { x: this.cam.x, y: this.cam.y, w: this.size.w / z, h: this.size.h / z };
        const others: Box[] = [];
        for (const c of this.cache.values()) if (!this.selection.has(c.stroke.id) && boxesMeet(c.box, view)) others.push(c.box);
        const xs = this.doc.mode === 'notebook' ? [this.doc.width / 2] : [];
        const g = guide(box, dx, dy, others.slice(0, 400), xs, [], 5 / z);
        dx = g.dx; dy = g.dy;
        this.guides = g.gx !== null || g.gy !== null ? { gx: g.gx, gy: g.gy } : null;
        // shapes land on the paper's points, on grid, dot and isometric paper alike (1.15.4)
        const lattice = this.plugin.settings.snapShapes ? latticeOf(this.doc.paper, this.doc.size) : null;
        if (lattice) {
          const corners: number[] = [];
          for (const st of this.selected()) if (st.geom) corners.push(...(st.geom.t === 'ellipse' ? [st.geom.c[0] ?? 0, st.geom.c[1] ?? 0] : vertices(st.geom)));
          const on = corners.length ? snapMove(corners, dx, dy, lattice, Math.min(lattice.step * 0.3, 12 / z)) : null;
          if (on) { [dx, dy] = on; this.guides = null; }
        }
      }
      this.moving.dx = dx;
      this.moving.dy = dy;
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
    const fromMag = this.magPointer === e.pointerId;
    try { this.upInner(e, cancelled, fromMag); } finally { if (fromMag) this.magPointer = null; }
  }

  private upInner(e: PointerEvent, cancelled: boolean, fromMag: boolean) {
    if (e.pointerType === 'touch') this.tapUp(e, cancelled);
    if (this.touches.has(e.pointerId)) {
      this.touches.delete(e.pointerId);
      if (!this.drawing) { this.startGesture(); return; }
    }
    if (this.panning?.id === e.pointerId) {
      const pn = this.panning;
      this.panning = null;
      this.cursor();
      // a tap with the hand on linked ink opens its note (1.9.0): the hand is for reading
      if (Math.hypot(e.clientX - pn.x, e.clientY - pn.y) < 5) {
        const p = this.toPage(e.clientX, e.clientY);
        const link = this.linkAt(p.x, p.y);
        if (link) this.openLink(link);
        // with the magnifier open, a tap with the hand puts its box there (1.12.0)
        else if (this.mag) { this.mag.x = p.x; this.mag.y = p.y - this.mag.h / 2; this.mag.left = this.doc.mode === 'notebook' ? this.mag.left : p.x; this.paint(); }
      }
      return;
    }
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
      } else if (!cancelled) {
        // scribble to erase (1.4.0): a pen scribble over ink takes away what it covers, and is not kept itself
        const scribbles = this.plugin.settings.scribbleErase && (stroke.kind === undefined || stroke.kind === 'ink') && isScribble(stroke.pts);
        const gone = scribbles ? scribbleTargets(stroke, this.doc.strokes) : [];
        const step = gone.length ? removeStep(this.doc.strokes, gone) : null;
        if (step) this.commit(step);
        else {
          // a loop drawn around ink: it stays ink, and a chip offers to select what it holds instead (1.5.0)
          const held = stroke.kind !== 'highlighter' && this.plugin.settings.circleSelect && isLoop(stroke.pts) ? lassoSelect(this.doc.strokes, loopOf(stroke.pts)) : [];
          const kept = { ...stroke, pts: roundPts(stroke.kind === 'highlighter' ? thinLine(stroke.pts) : stroke.pts) };
          this.commit({ kind: 'add', strokes: [kept] });
          // written in the magnifier near its right edge: the box moves on, as a typewriter does (1.12.0)
          if (fromMag) this.advanceMag(kept);
          if (held.length) this.offerLoop(kept, held);
        }
      }
      this.paintLive();
      return;
    }
    if (this.erasing?.id === e.pointerId) {
      const er = this.erasing;
      // the last samples are cut before the erase is kept
      if (er.frame) { window.cancelAnimationFrame(er.frame); er.frame = 0; this.cutFrame(); }
      this.erasing = null;
      let step: Step | null = null;
      if (er.hit.size) {
        // the cut strokes go and their pieces come in where they were, as one step
        const hit = [...er.hit.values()].sort((a, b) => a.at - b.at);
        const added: Stroke[] = [];
        for (const h of hit) for (const piece of er.pieces.get(h.stroke.id) ?? []) added.push({ ...piece.stroke, pts: roundPts(piece.stroke.pts) });
        step = { kind: 'swap', removed: hit.map((h) => h.stroke), at: hit.map((h) => h.at), added };
      } else step = removeStep(this.doc.strokes, er.ids);
      // the erased ink was hidden as the eraser passed; now it goes for good, as one step
      if (step) this.commit(step);
      else this.paint();
      return;
    }
    if (this.lasso?.id === e.pointerId) {
      const loop = this.lasso.loop;
      const start = { x: this.lasso.x, y: this.lasso.y };
      this.lasso = null;
      let travel = 0;
      for (let i = 2; i < loop.length; i += 2) travel += Math.hypot((loop[i] ?? 0) - (loop[i - 2] ?? 0), (loop[i + 1] ?? 0) - (loop[i - 1] ?? 0));
      if (travel * this.cam.z < 6) {
        // a tap picks the top stroke under it, or a filled shape it is inside (1.6.0)
        const hit = [...this.doc.strokes].reverse().find((s) => onStroke(s, start.x, start.y, 6 / this.cam.z) || (s.fill && s.geom && insideGeom(s.geom, start.x, start.y)));
        if (hit) this.selection.add(hit.id);
      } else for (const id of lassoSelect(this.doc.strokes, loop)) this.selection.add(id);
      this.paint();
      return;
    }
    if (this.reshaping?.id === e.pointerId) {
      const r = this.reshaping;
      this.reshaping = null;
      if (!cancelled && r.to !== r.from) this.commit({ kind: 'edit', before: [r.from], after: [r.to] });
      else this.paint();
      return;
    }
    if (this.transform?.id === e.pointerId) {
      const t = this.transform;
      this.transform = null;
      if (!cancelled && t.to !== t.from) this.commit({ kind: 'edit', before: t.from, after: t.to });
      else this.paint();
      return;
    }
    if (this.moving?.id === e.pointerId) {
      const { dx, dy } = this.moving;
      this.moving = null;
      this.guides = null;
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
    // copy, cut, paste, duplicate and select all (1.5.0)
    if (mod && k === 'c' && this.selection.size) { e.preventDefault(); this.copySelection(); return; }
    if (mod && k === 'x' && this.selection.size) { e.preventDefault(); if (this.copySelection()) this.deleteSelection(); return; }
    if (mod && k === 'v' && clipboard.length) { e.preventDefault(); this.paste(); return; }
    if (mod && k === 'd' && this.selection.size) { e.preventDefault(); this.duplicateSelection(); return; }
    if (mod && k === 'a') { e.preventDefault(); this.selectAll(); return; }
    if (mod && e.key === 'Enter') { e.preventDefault(); this.openProcess(); return; }
    if (mod || e.altKey) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.selection.size) { e.preventDefault(); this.deleteSelection(); return; }
    if (e.key === 'Escape' && this.selection.size) { this.selection.clear(); this.paint(); return; }
    if (k === 'm') { this.toggleMag(!this.mag); return; }
    if (k === 'f') { this.toggleFocus(); return; }
    if (e.key === 'Escape' && this.focused && !this.selection.size) { this.toggleFocus(false); return; }
    if (k === 'p') { this.kind = 'pen'; this.setTool('pen'); }
    else if (k === 'n') { this.kind = 'pencil'; this.setTool('pen'); }
    else if (k === 'i') { this.kind = 'ink'; this.setTool('pen'); }
    else if (k === 'k') this.setTool('highlighter');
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
    this.live.toggleClass('is-picking', this.picking);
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
    // a highlight held still at its end becomes a straight line, level when it is nearly level (1.4.0)
    if (d.stroke.kind === 'highlighter') {
      if (d.stroke.pts.length < 9) return;
      d.rough = { ...d.stroke, pts: d.stroke.pts.slice() };
      d.stroke = { ...d.stroke, id: newId(), pts: straighten(d.stroke.pts) };
      this.predicted = [];
      this.paintLive();
      return;
    }
    const shape = recognise(d.stroke.pts);
    if (!shape) return;
    d.rough = { ...d.stroke, pts: d.stroke.pts.slice() };
    // corners snap to other shapes and, on grid or dot paper, to the paper; a closed shape gets its fill (1.6.0)
    const geom = this.snapShape(shape.geom, null);
    d.stroke = { ...d.stroke, id: newId(), pts: geomPts(geom), pen: true, shape: true, geom };
    // a shape is an even line: the pencil's tilt belonged to the rough stroke
    delete d.stroke.tilt;
    const end = d.rough.pts;
    d.held = { geom, at: [end[end.length - 3] ?? 0, end[end.length - 2] ?? 0] };
    if (closed(geom) && this.plugin.settings.fillShapes) d.stroke.fill = true;
    this.predicted = [];
    this.paintLive();
  }

  /* ---------------------------------------------------------------- a PDF as paper (1.13.0) */

  /** Opens the notebook's PDF with Obsidian's own PDF.js, and measures its pages the first time. */
  private async loadPdf(): Promise<void> {
    const path = this.doc.mode === 'notebook' ? this.doc.pdf : undefined;
    if (!path) { void this.pdf?.doc?.destroy?.(); this.pdf = null; return; }
    if (this.pdf?.path === path) return;
    void this.pdf?.doc?.destroy?.();
    const state: NonNullable<InkView['pdf']> = { path, doc: null, pages: new Map(), busy: new Set() };
    this.pdf = state;
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) { this.setStatus('The PDF is not on this device yet'); this.paint(); return; }
    try {
      const lib = (await loadPdfJs()) as PdfLib;
      const doc = await lib.getDocument({ data: new Uint8Array(await this.app.vault.readBinary(file)) }).promise;
      if (this.pdf !== state) { void doc.destroy?.(); return; }
      state.doc = doc;
      if (this.doc.pdfHeights?.length !== doc.numPages) {
        const heights: number[] = [];
        for (let i = 1; i <= doc.numPages; i++) { const vp = (await doc.getPage(i)).getViewport({ scale: 1 }); heights.push(Math.round((this.doc.width * vp.height) / vp.width)); }
        this.doc.pdfHeights = heights;
        this.schedule();
      }
      this.clamp();
      this.paint();
    } catch (e) {
      new Notice(`The PDF could not be opened: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** A PDF page drawn sharply at the current zoom: the picture made before while a sharper one is made. */
  private pdfPage(i: number): HTMLCanvasElement | null {
    const p = this.pdf;
    if (!p?.doc) return null;
    const want = Math.min(2400, Math.round(this.doc.width * this.cam.z * (window.devicePixelRatio || 1)));
    const have = p.pages.get(i);
    if ((!have || have.w < want * 0.7) && !p.busy.has(i)) {
      p.busy.add(i);
      const doc = p.doc;
      void (async () => {
        try {
          const page = await doc.getPage(i + 1);
          const vp = page.getViewport({ scale: want / page.getViewport({ scale: 1 }).width });
          const c = createEl('canvas');
          c.width = Math.round(vp.width);
          c.height = Math.round(vp.height);
          const ctx = c.getContext('2d');
          if (ctx) { await page.render({ canvasContext: ctx, viewport: vp }).promise; p.pages.set(i, { w: c.width, canvas: c }); }
        } catch { /* a page that will not draw stays blank */ } finally {
          p.busy.delete(i);
          this.paint();
        }
      })();
    }
    return have?.canvas ?? null;
  }

  /** Write on a PDF: the notebook's pages become the PDF's. */
  private choosePdf() {
    new PdfPicker(this.app, (file) => {
      this.doc.mode = 'notebook';
      this.sheetDirty = true;
      this.doc.pdf = file.path;
      delete this.doc.pdfHeights;
      delete this.doc.page;
      void this.loadPdf();
      this.schedule();
    }).open();
  }

  private dropPdf() {
    this.sheetDirty = true;
    delete this.doc.pdf;
    delete this.doc.pdfHeights;
    void this.loadPdf();
    this.clamp();
    this.paint();
    this.schedule();
  }

  /* ---------------------------------------------------------------- the writing magnifier (1.12.0) */

  /** Opens or closes the magnifier: a pane at the bottom that shows a box of the page enlarged, about two lines tall,
   *  starting where the view is. */
  private toggleMag(on: boolean) {
    if (!on) {
      this.mag = null;
      this.magPane.hide();
      this.contentEl.removeClass('has-mag');
      this.drawBar();
      this.paint();
      return;
    }
    const paneH = Math.round(Math.max(140, Math.min(this.size.h * 0.38, 280)));
    this.contentEl.addClass('has-mag');
    this.contentEl.setCssProps({ '--icor-ink-mag-h': `${paneH}px` });
    this.magPane.show();
    const paneW = this.magPane.getBoundingClientRect().width || this.size.w;
    const h = Math.max(this.doc.size * 2, 40), w = h * (paneW / paneH);
    const notebook = this.doc.mode === 'notebook';
    const left = notebook ? Math.round(this.doc.width * 0.06) : this.cam.x + 24 / this.cam.z;
    const step = this.doc.size;
    const y = Math.round((this.cam.y + (this.size.h * 0.2) / this.cam.z) / step) * step - step * 0.5;
    this.mag = { x: left, y, w: Math.min(w, notebook ? this.doc.width - left : w), h, left };
    this.sizeMag();
    this.drawBar();
    this.paint();
  }

  private sizeMag() {
    if (!this.mag) return;
    const r = this.magCanvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    this.magCanvas.width = Math.max(1, Math.round(r.width * dpr));
    this.magCanvas.height = Math.max(1, Math.round(r.height * dpr));
    // the box keeps the pane's shape
    if (r.height > 0) this.mag.w = this.mag.h * (r.width / r.height);
  }

  /** After a stroke in the pane: once the writing reaches the last quarter of the box, the box moves on by half. */
  private advanceMag(s: Stroke) {
    const m = this.mag;
    if (!m) return;
    let right = -Infinity;
    for (let i = 0; i < s.pts.length; i += 3) right = Math.max(right, s.pts[i] ?? 0);
    if (right > m.x + m.w * 0.75) this.stepMag(1);
  }

  /** The box half a width on (1) or back (-1); past the page's right edge, to the next line. */
  private stepMag(dir: number) {
    const m = this.mag;
    if (!m) return;
    m.x += dir * m.w * 0.5;
    if (this.doc.mode === 'notebook' && m.x + m.w * 0.5 > this.doc.width) { this.newMagLine(); return; }
    if (m.x < m.left) m.x = m.left;
    this.keepMagInView();
    this.paint();
  }

  /** The box back to the left, one line down: a ruled line on lined paper, most of the box's height otherwise. */
  private newMagLine() {
    const m = this.mag;
    if (!m) return;
    m.x = m.left;
    const ruled = this.doc.paper === 'lines' || this.doc.paper === 'margin' || this.doc.paper === 'cornell';
    m.y += ruled ? this.doc.size : m.h * 0.75;
    this.keepMagInView();
    this.paint();
  }

  /** Scrolls the page so the box stays in sight above the pane. */
  private keepMagInView() {
    const m = this.mag;
    if (!m) return;
    const z = this.cam.z, paneH = this.magPane.getBoundingClientRect().height || 0;
    const visibleH = (this.size.h - paneH) / z;
    if (m.y < this.cam.y || m.y + m.h > this.cam.y + visibleH) this.cam.y = m.y - visibleH * 0.4;
    if (this.doc.mode !== 'notebook' && (m.x < this.cam.x || m.x + m.w > this.cam.x + this.size.w / z)) this.cam.x = m.x - 24 / z;
    this.clamp();
  }

  /** The pane: the box of the page enlarged, with its paper, its ink and the stroke being written. */
  private paintMag() {
    const m = this.mag;
    if (!m || !this.magCanvas) return;
    const c = this.magCanvas, ctx = c.getContext('2d');
    if (!ctx) return;
    const k = c.width / m.w;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.setTransform(k, 0, 0, k, -m.x * k, -m.y * k);
    const t = this.colours();
    const own = this.doc.paperColour ? PAPER_HEX[this.doc.paperColour] : null;
    ctx.fillStyle = own?.page ?? t.page;
    ctx.fillRect(m.x, m.y, m.w, m.h);
    const dpr = window.devicePixelRatio || 1, z = k / dpr;
    const marks = paperMarks(this.doc.paper, this.doc.size, { x: m.x, y: m.y, w: m.w, h: m.h }, z, m.x, m.x + m.w, this.doc.mode === 'notebook' ? { width: this.doc.width, pageH: pageHeight(this.doc) } : null);
    ctx.fillStyle = own?.line ?? t.line;
    for (const y of marks.rows) ctx.fillRect(m.x, y - 0.5 / z, m.w, 1 / z);
    for (const x of marks.cols) ctx.fillRect(x - 0.5 / z, m.y, 1 / z, m.h);
    // where the box will move on: the last quarter, faintly marked
    ctx.fillStyle = t.link;
    ctx.globalAlpha = 0.07;
    ctx.fillRect(m.x + m.w * 0.75, m.y, m.w * 0.25, m.h);
    ctx.globalAlpha = 1;
    const box = { x: m.x, y: m.y, w: m.w, h: m.h };
    for (const under of [true, false]) for (const cc of this.cache.values()) {
      if ((cc.stroke.kind === 'highlighter') !== under || !boxesMeet(cc.box, box)) continue;
      this.inkStyle(ctx, cc.stroke);
      this.inkDraw(ctx, cc.stroke, cc.path);
    }
    if (this.drawing) { const st = this.drawing.stroke; this.inkStyle(ctx, st); this.inkDraw(ctx, st, this.livePath(st)); }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  /** What a shape's corners may snap to: other shapes' corners and ends, and the paper's grid. */
  private snapTargets(except: string | null): { targets: number[]; step: Lattice | null } {
    const targets: number[] = [];
    for (const s of this.doc.strokes) if (s.geom && s.id !== except && s.geom.t !== 'ellipse') targets.push(...vertices(s.geom));
    return { targets, step: latticeOf(this.doc.paper, this.doc.size) };
  }

  private snapShape(g: Geom, except: string | null): Geom {
    if (!this.plugin.settings.snapShapes) return g;
    const { targets, step } = this.snapTargets(except);
    const out = snapGeom(g, targets, 10 / this.cam.z, step, step ? Math.min(step.step * 0.3, 8 / this.cam.z) : 0);
    // a line snapped at both ends may have lost its level: level it again from its start
    if (out.t === 'line' && g.t === 'line') { const [ax = 0, ay = 0, bx = 0, by = 0] = out.p; return { ...out, p: snapLine(ax, ay, bx, by) }; }
    return out;
  }

  /** The one selected stroke, when it is a shape that can be edited by its corners. */
  private selectedShape(): Stroke | null {
    if (this.selection.size !== 1) return null;
    const s = this.selected()[0];
    return s && s.geom ? s : null;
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

  /** The eraser's radius in page units. */
  private eraserR(): number {
    return (ERASER_SIZES[this.plugin.settings.eraserSize] ?? 12) / this.cam.z;
  }

  /** Whether the eraser may take this stroke, by what the eraser is set to erase. */
  private erasable(s: Stroke): boolean {
    const st = this.plugin.settings;
    return s.kind === 'highlighter' ? st.eraseHighlight : st.eraseInk;
  }

  private eraseAt(x: number, y: number) {
    const er = this.erasing;
    if (!er) return;
    const r = this.eraserR();
    let changed = false;
    if (this.plugin.settings.eraserMode === 'stroke') {
      for (const c of this.cache.values()) {
        if (er.ids.has(c.stroke.id) || !this.erasable(c.stroke)) continue;
        if (hitsStroke(c.stroke, x, y, r)) { er.ids.add(c.stroke.id); changed = true; }
      }
    } else {
      // cutting (1.15.2): the samples are gathered and cut once a frame, never once per sample
      er.path.push(x, y);
      if (!er.frame) er.frame = window.requestAnimationFrame(() => { if (this.erasing === er) { er.frame = 0; this.cutFrame(); } });
    }
    if (changed) this.paint();
  }

  /** One frame of the cutting eraser: strokes the new stretch of its path reaches are taken up, then every stroke it
   *  has taken up is cut by that new stretch only, and only the strokes that changed get new pieces. */
  private cutFrame() {
    const er = this.erasing;
    if (!er) return;
    const r = this.eraserR();
    const path = er.path, m = path.length / 2;
    for (let k = Math.max(0, er.seen - 1); k < m; k++) {
      const x = path[2 * k] ?? 0, y = path[2 * k + 1] ?? 0;
      const px = k > 0 ? path[2 * k - 2] ?? x : x, py = k > 0 ? path[2 * k - 1] ?? y : y;
      this.doc.strokes.forEach((s, at) => {
        if (er.cuts.has(s.id) || !this.erasable(s)) return;
        if (hitsStroke(s, x, y, r) || hitsStroke(s, (px + x) / 2, (py + y) / 2, r)) er.cuts.set(s.id, { cut: new Cut(s, r), stroke: s, at });
      });
    }
    er.seen = m;
    let changed = false;
    for (const [id, c] of er.cuts) {
      if (!c.cut.apply(path)) continue;
      if (!er.hit.has(id)) er.hit.set(id, { stroke: c.stroke, at: c.at });
      er.pieces.set(id, c.cut.pieces().map((pc) => {
        const piece: Stroke = { ...plainInk(c.stroke), id: newId(), pts: pc.pts };
        if (pc.tilt) piece.tilt = pc.tilt; else delete piece.tilt;
        return { stroke: piece, path: inkPath(piece) };
      }));
      changed = true;
    }
    if (changed) this.paint();
  }

  private selectionBox(): Box | null {
    if (!this.selection.size) return null;
    return this.padded(unionBox(this.doc.strokes.filter((s) => this.selection.has(s.id))));
  }

  private padded(box: Box | null): Box | null {
    if (!box) return null;
    const pad = 6 / this.cam.z;
    return { x: box.x - pad, y: box.y - pad, w: box.w + 2 * pad, h: box.h + 2 * pad };
  }

  /** Whether a point on screen is on the selection: a handle or inside its box. */
  private onSelection(clientX: number, clientY: number): boolean {
    const sel = this.selectionBox();
    if (!sel) return false;
    const p = this.toPage(clientX, clientY);
    return inBox(sel, p.x, p.y) || handleAt(sel, p.x, p.y, HANDLE_REACH / this.cam.z, ROTATE_LIFT / this.cam.z) >= 0;
  }

  private rebuildCache() {
    const keep = new Map<string, { path: Path2D; box: Box; stroke: Stroke }>();
    for (const s of this.doc.strokes) {
      const have = this.cache.get(s.id);
      keep.set(s.id, have && have.stroke === s ? have : { path: inkPath(s), box: strokeBox(s), stroke: s });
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
      link: v('--icor-ink-link', v('--link-color', v('--text-accent', '#7a5cff'))),
      ink: { ink: v('--icor-ink-c-ink', v('--text-normal', 'black')), blue: v('--icor-ink-c-blue', 'blue'), red: v('--icor-ink-c-red', 'red'), green: v('--icor-ink-c-green', 'green') },
    };
    if (ready) this.theme = theme;
    else window.setTimeout(() => this.paint(), 200);
    return theme;
  }

  /** A stroke's colour on screen: the four named ones follow the theme, a picked one is itself. */
  private inkColour(c: StrokeColour): string {
    if (isPicked(c)) return c;
    // on paper of its own colour the named inks are fixed: light on dark paper, dark on white or cream (1.8.0)
    const pc = this.doc.paperColour;
    if (pc && isColour(c)) return pc === 'dark' ? INK_HEX_ON_DARK[c] : INK_HEX[c];
    return this.colours().ink[c];
  }

  /** How a stroke is filled: its colour, and for a pencil a see-through fill with grain. Leaves globalAlpha set;
   *  the base layer resets it per stroke. */
  private inkStyle(ctx: CanvasRenderingContext2D, s: Stroke) {
    const colour = this.inkColour(s.colour);
    // a highlight on dark paper brightens it, as light falls on a page, rather than darkening it to mud (1.4.0)
    const darkPaper = this.doc.paperColour ? this.doc.paperColour === 'dark' : document.body.hasClass('theme-dark');
    const dark = s.kind === 'highlighter' && darkPaper;
    ctx.globalCompositeOperation = dark ? 'screen' : 'source-over';
    if (s.kind === 'highlighter') { ctx.globalAlpha = dark ? 0.6 : HIGHLIGHT_ALPHA; ctx.fillStyle = colour; return; }
    if (s.kind !== 'pencil') { ctx.globalAlpha = 1; ctx.fillStyle = colour; return; }
    ctx.globalAlpha = pencilAlpha(s);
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

  /** Fills freehand ink; strokes a clean shape's or a highlight's line at its width, in the style inkStyle set. */
  private inkDraw(ctx: CanvasRenderingContext2D, s: Stroke, path: Path2D) {
    if (!drawnAsLine(s)) { ctx.fill(path); return; }
    if (s.fill) { const a = ctx.globalAlpha; ctx.globalAlpha = a * SHAPE_FILL_ALPHA; ctx.fill(path); ctx.globalAlpha = a; }
    ctx.strokeStyle = ctx.fillStyle;
    ctx.lineWidth = s.width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke(path);
  }

  /** How many finished stretches of the stroke being drawn are already on the page canvas. */
  private dried = 0;

  /** The page canvas's transform, without clearing it. */
  private pageTransform(ctx: CanvasRenderingContext2D) {
    const { dpr } = this.size, z = this.cam.z;
    ctx.setTransform(dpr * z, 0, 0, dpr * z, -this.cam.x * dpr * z, -this.cam.y * dpr * z);
  }

  /** Paints the stroke being drawn (1.15.1). Each finished stretch goes onto the page canvas once, as dry ink, and the
   *  live canvas shows only the end still being drawn and where the pen is about to be: each frame costs the same,
   *  however long the stroke grows, and no extra canvas takes the iPad's memory. */
  private paintWet(ctx: CanvasRenderingContext2D, st: Stroke, trace: LiveTrace<Path2D>) {
    const { kept, tail } = trace.step(st);
    if (this.predicted.length) {
      const pts = st.pts.slice(-9).concat(this.predicted);
      const tilt = st.tilt ? [...st.tilt.slice(-3), ...Array<number>(this.predicted.length / 3).fill(st.tilt[st.tilt.length - 1] ?? 0)] : undefined;
      tail.addPath(inkPath({ ...st, pts, ...(tilt ? { tilt } : {}) }, false));
    }
    if (this.dried < kept.length) {
      const b = this.base.getContext('2d');
      if (b) {
        this.pageTransform(b);
        this.inkStyle(b, st);
        for (let i = this.dried; i < kept.length; i++) { const part = kept[i]; if (part) b.fill(part); }
        b.globalAlpha = 1;
        b.globalCompositeOperation = 'source-over';
      }
      this.dried = kept.length;
    }
    const last = kept[kept.length - 1];
    if (st.kind === 'pencil' && last) {
      // see-through ink: the end leaves out what the last dry stretch already covers, so the seam is not darker
      ctx.fillStyle = '#000';
      ctx.globalAlpha = 1;
      ctx.fill(last);
      ctx.globalCompositeOperation = 'source-out';
    }
    this.inkStyle(ctx, st);
    if (st.kind === 'pencil' && last) ctx.globalCompositeOperation = 'source-out';
    ctx.fill(tail);
  }

  /** The stroke being drawn as one path: its finished stretches kept, only the end traced anew (1.15.1). */
  private livePath(st: Stroke): Path2D {
    const trace = this.drawing?.trace;
    return trace && tracesNib(st) ? trace.path(st) : inkPath(st, false);
  }

  /** Copies the last stroke's pen samples as JSON (1.15.0): each row is [kind, time, x, y, pressure, tiltX, tiltY,
   *  altitude], kind 0 the pen going down, 1 a move event (then its coalesced and predicted counts), 2 a coalesced
   *  sample. */
  async copyPenLog(): Promise<void> {
    if (!this.penLog.length) { new Notice('Draw a stroke with the pen first.'); return; }
    const data = JSON.stringify({ ink: this.plugin.manifest.version, device: Platform.isIosApp ? 'ios' : Platform.isAndroidApp ? 'android' : Platform.isMacOS ? 'mac' : 'other', tablet: Platform.isTablet, rows: this.penLog });
    try {
      await navigator.clipboard.writeText(data);
      new Notice(`Copied the last stroke's pen data (${this.penLog.length} samples).`);
    } catch {
      new Notice('Could not reach the clipboard.');
    }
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
    const own = this.doc.paperColour ? PAPER_HEX[this.doc.paperColour] : null;
    const pageFill = own?.page ?? t.page;
    const ph = pageHeight(this.doc);
    const pages = ph ? pageCount(this.inkBottom(), ph) : 0;
    ctx.fillStyle = notebook ? t.desk : pageFill;
    ctx.fillRect(view.x, view.y, view.w, view.h);
    if (notebook) {
      ctx.fillStyle = pageFill;
      const end = ph ? pages * ph : view.y + view.h;
      ctx.fillRect(0, Math.max(view.y, ph ? 0 : -PAD / 2), this.doc.width, Math.max(0, Math.min(end, view.y + view.h) - Math.max(view.y, ph ? 0 : -PAD / 2)));
    }
    const pdfH = notebook && this.doc.pdf && this.doc.pdfHeights?.length ? this.doc.pdfHeights : null;
    if (pdfH) {
      // the PDF's pages, each drawn at the notebook's width, with a band of the desk between them (1.13.0)
      const { tops, end } = pdfTops(pdfH);
      ctx.fillStyle = t.desk;
      ctx.fillRect(0, end, this.doc.width, Math.max(0, view.y + view.h - end));
      pdfH.forEach((h, i) => {
        const top = tops[i] ?? 0;
        if (top > view.y + view.h || top + h < view.y) return;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, top, this.doc.width, h);
        const img = this.pdfPage(i);
        if (img) ctx.drawImage(img, 0, top, this.doc.width, h);
        ctx.fillStyle = t.desk;
        ctx.fillRect(0, top + h - 3 / z, this.doc.width, 6 / z);
      });
      const mid = this.cam.y + view.h / 2;
      const at = tops.findIndex((tp, i) => mid >= tp && mid < tp + (pdfH[i] ?? 0));
      this.pageEl.setText(`Page ${at < 0 ? pdfH.length : at + 1} of ${pdfH.length}`);
      this.pageEl.show();
    }
    const marks = pdfH ? { rows: [], cols: [], dots: [], segs: [], accent: [] } : paperMarks(this.doc.paper, this.doc.size, view, z, notebook ? 0 : view.x, notebook ? this.doc.width : view.x + view.w, notebook ? { width: this.doc.width, pageH: ph } : null);
    const hair = 1 / z;
    ctx.fillStyle = own?.line ?? t.line;
    const xl = notebook ? Math.max(0, view.x) : view.x, xr = notebook ? Math.min(this.doc.width, view.x + view.w) : view.x + view.w;
    for (const y of marks.rows) ctx.fillRect(xl, y - hair / 2, xr - xl, hair);
    for (const x of marks.cols) ctx.fillRect(x - hair / 2, Math.max(view.y, notebook ? 0 : view.y), hair, view.h);
    // isometric lines and the paper's accent lines: a margin, Cornell's cue column and summary line (1.10.0)
    if (marks.segs.length || marks.accent.length) {
      ctx.lineWidth = hair;
      const seg = (list: number[]) => { ctx.beginPath(); for (let i = 0; i < list.length; i += 4) { ctx.moveTo(list[i] ?? 0, list[i + 1] ?? 0); ctx.lineTo(list[i + 2] ?? 0, list[i + 3] ?? 0); } ctx.stroke(); };
      ctx.strokeStyle = own?.line ?? t.line;
      seg(marks.segs);
      ctx.strokeStyle = 'rgba(217, 63, 63, 0.42)';
      ctx.lineWidth = 1.5 * hair;
      seg(marks.accent);
    }
    ctx.fillStyle = own?.dot ?? t.dot;
    const r = Math.max(1, 1.2 / z);
    for (let i = 0; i < marks.dots.length; i += 2) {
      ctx.beginPath();
      ctx.arc(marks.dots[i] ?? 0, marks.dots[i + 1] ?? 0, Math.min(r, 1.6), 0, Math.PI * 2);
      ctx.fill();
    }

    if (ph && !pdfH) {
      // page breaks: a narrow band of the desk between sheets (1.8.0)
      ctx.fillStyle = t.desk;
      const gap = 6 / z;
      for (let k = 1; k <= pages; k++) { const y = k * ph; if (y > view.y - gap && y < view.y + view.h + gap) ctx.fillRect(0, y - gap / 2, this.doc.width, gap); }
      const mid = (this.cam.y + view.h / 2) / ph;
      this.pageEl.setText(`Page ${Math.min(pages, Math.max(1, Math.floor(mid) + 1))} of ${pages}`);
      this.pageEl.show();
    } else if (!pdfH) this.pageEl?.hide();
    const erased = this.erasing?.ids;
    const cut = this.erasing?.pieces;
    const mv = this.moving;
    // highlights first, under all the ink (1.4.0)
    for (const under of [true, false]) for (const c of this.cache.values()) {
      if ((c.stroke.kind === 'highlighter') !== under) continue;
      if (erased?.has(c.stroke.id)) continue;
      const shift = mv && this.selection.has(c.stroke.id);
      const box = shift ? { ...c.box, x: c.box.x + mv.dx, y: c.box.y + mv.dy } : c.box;
      if (!boxesMeet(box, view)) continue;
      const rs = this.reshaping;
      if (rs && rs.from.id === c.stroke.id) { this.inkStyle(ctx, rs.to); this.inkDraw(ctx, rs.to, rs.path); continue; }
      const tf = this.transform;
      if (tf && this.selection.has(c.stroke.id)) {
        const to = tf.to.find((s) => s.id === c.stroke.id), path = tf.paths.get(c.stroke.id);
        if (to && path) { this.inkStyle(ctx, to); this.inkDraw(ctx, to, path); continue; }
      }
      const pieces = cut?.get(c.stroke.id);
      if (pieces) { for (const piece of pieces) { this.inkStyle(ctx, piece.stroke); this.inkDraw(ctx, piece.stroke, piece.path); } continue; }
      this.inkStyle(ctx, c.stroke);
      if (shift) { ctx.save(); ctx.translate(mv.dx, mv.dy); this.inkDraw(ctx, c.stroke, c.path); ctx.restore(); }
      else this.inkDraw(ctx, c.stroke, c.path);
    }
    // the stroke being drawn: its dry stretches belong on the page too (1.15.1)
    const d = this.drawing;
    if (d?.trace && tracesNib(d.stroke)) {
      this.inkStyle(ctx, d.stroke);
      for (const part of d.trace.parts) ctx.fill(part);
      this.dried = d.trace.parts.length;
    }

    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    // linked ink: a thin underline in the link colour and the note's name at its end (1.9.0)
    const groups = new Map<string, Stroke[]>();
    for (const st of this.doc.strokes) if (st.link) groups.set(st.link, [...(groups.get(st.link) ?? []), st]);
    if (groups.size) {
      ctx.strokeStyle = t.link;
      ctx.fillStyle = t.link;
      ctx.lineWidth = 1.5 / z;
      ctx.font = `${12 / z}px -apple-system, system-ui, sans-serif`;
      for (const [link, strokes] of groups) {
        const b = unionBox(strokes);
        if (!b || !boxesMeet(b, view)) continue;
        ctx.setLineDash([3 / z, 3 / z]);
        ctx.beginPath();
        ctx.moveTo(b.x, b.y + b.h + 3 / z);
        ctx.lineTo(b.x + b.w, b.y + b.h + 3 / z);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillText(`↗ ${link.replace(/^.*\//, '')}`, b.x + b.w + 6 / z, b.y + b.h + 3 / z);
      }
    }
    if (this.guides && mv) {
      ctx.strokeStyle = t.link;
      ctx.lineWidth = 1 / z;
      ctx.beginPath();
      if (this.guides.gx !== null) { ctx.moveTo(this.guides.gx, view.y); ctx.lineTo(this.guides.gx, view.y + view.h); }
      if (this.guides.gy !== null) { ctx.moveTo(view.x, this.guides.gy); ctx.lineTo(view.x + view.w, this.guides.gy); }
      ctx.stroke();
    }
    const shapeSel = this.transform || mv ? null : (this.reshaping?.to ?? this.selectedShape());
    if (shapeSel?.geom) {
      // a selected shape shows its own handles, not a box: corners, ends, sides (1.6.0)
      const v = vertices(shapeSel.geom);
      ctx.fillStyle = t.sel;
      for (let i = 0; i < v.length; i += 2) { ctx.beginPath(); ctx.arc(v[i] ?? 0, v[i + 1] ?? 0, 5 / z, 0, Math.PI * 2); ctx.fill(); }
      this.placeSelBar(this.reshaping ? null : this.padded(unionBox([shapeSel])));
      return;
    }
    const sel = this.transform ? this.padded(unionBox(this.transform.to)) : this.selectionBox();
    if (sel) {
      const box = mv ? { ...sel, x: sel.x + mv.dx, y: sel.y + mv.dy } : sel;
      ctx.strokeStyle = t.sel;
      ctx.lineWidth = 1 / z;
      ctx.setLineDash([4 / z, 4 / z]);
      ctx.strokeRect(box.x, box.y, box.w, box.h);
      ctx.setLineDash([]);
      // the handles: four corners to resize, one above to turn (1.5.0)
      if (!mv) {
        const r = 5 / z, lift = ROTATE_LIFT / z;
        ctx.beginPath();
        ctx.moveTo(box.x + box.w / 2, box.y);
        ctx.lineTo(box.x + box.w / 2, box.y - lift);
        ctx.stroke();
        for (const [hx, hy] of [[box.x, box.y], [box.x + box.w, box.y], [box.x + box.w, box.y + box.h], [box.x, box.y + box.h], [box.x + box.w / 2, box.y - lift]]) {
          ctx.beginPath();
          ctx.arc(hx ?? 0, hy ?? 0, r, 0, Math.PI * 2);
          ctx.fillStyle = t.page;
          ctx.fill();
          ctx.stroke();
        }
      }
    }
    this.placeSelBar(sel);
  }

  private paintLive() {
    const ctx = this.prepare(this.live);
    if (!ctx) return;
    const t = this.colours();
    if (this.drawing && this.drawing.trace && tracesNib(this.drawing.stroke)) {
      this.paintWet(ctx, this.drawing.stroke, this.drawing.trace);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    } else if (this.drawing) {
      const st = this.drawing.stroke;
      this.inkStyle(ctx, st);
      const path = this.livePath(st);
      // where the pen is about to be: a short stretch from the last real samples, drawn with the rest in one fill and
      // gone next frame, so a guess never enters the cache
      if (this.predicted.length && !st.shape && !drawnAsLine(st)) {
        const tail = st.pts.slice(-9);
        const tilt = st.tilt ? [...st.tilt.slice(-3), ...Array<number>(this.predicted.length / 3).fill(st.tilt[st.tilt.length - 1] ?? 0)] : undefined;
        path.addPath(inkPath({ ...st, pts: tail.concat(this.predicted), ...(tilt ? { tilt } : {}) }, false));
      }
      this.inkDraw(ctx, st, path);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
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
    if (this.hover && this.hover.pen && (this.tool === 'pen' || this.tool === 'highlighter') && !this.drawing) {
      // the Pencil above the glass: a dot of the ink it will write, so the tip is seen before it lands
      const hl = this.tool === 'highlighter';
      ctx.globalAlpha = hl ? HIGHLIGHT_ALPHA : 0.5;
      ctx.fillStyle = hl ? this.plugin.settings.highlightColour : this.inkColour(this.colour);
      ctx.beginPath();
      ctx.arc(this.hover.x, this.hover.y, Math.max((hl ? this.plugin.settings.highlightWidth : this.width) / 2, 1.5 / this.cam.z), 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    if (this.mag) {
      // the magnifier's box on the page
      const m = this.mag;
      ctx.strokeStyle = t.link;
      ctx.lineWidth = 1.5 / this.cam.z;
      ctx.strokeRect(m.x, m.y, m.w, m.h);
      this.paintMag();
    }
    if (this.hover && this.tool === 'eraser') {
      ctx.beginPath();
      ctx.arc(this.hover.x, this.hover.y, this.eraserR(), 0, Math.PI * 2);
      ctx.strokeStyle = t.sel;
      ctx.lineWidth = 1 / this.cam.z;
      ctx.stroke();
    }
    this.cursor();
  }
}

