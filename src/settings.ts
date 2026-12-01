/* The plugin's settings: where new notes and their ink go, and how a new note's paper looks. A note keeps its own
 * paper in its properties; these are only the defaults for the next one. */
import { App, Platform, PluginSettingTab, SecretComponent, Setting, normalizePath } from 'obsidian';
import type InkPlugin from './main';
import { DEFAULT_PEN_STYLE, HIGHLIGHT_COLOURS, inMm, HIGHLIGHT_WIDTHS, MODES, PAPERS, PAPER_SIZE, isMode, isPaper, paperSize, picked } from './model';
import type { PenKind, PenStyle } from './model';
import type { Mode, Paper, Picked } from './model';
import { PROVIDER, PROVIDERS, isProvider } from './reader';
import type { Provider } from './reader';
import { monthLine, spendFrom, spendLine } from './usage';
import type { SpendLimits } from './usage';

export interface InkSettings {
  inboxFolder: string;
  archiveFolder: string;
  inkFolder: string;
  mode: Mode;
  paper: Paper;
  size: number;
  /** a finger draws until a pen is seen; off, a finger only ever scrolls */
  fingerDraws: boolean;
  /** open a handwritten note in Ink when it is opened from anywhere */
  openInInk: boolean;
  /** the colour last picked with the colour picker, kept on its swatch */
  picked: Picked | null;
  /** the eraser (1.4.0): cut away only what it touches, or take whole strokes */
  eraserMode: 'cut' | 'stroke';
  /** its size: 0 small, 1 medium, 2 large */
  eraserSize: number;
  /** what it erases: the pens' ink, the highlighter, or both */
  eraseInk: boolean;
  eraseHighlight: boolean;
  /** scribble over ink with the pen to erase it */
  scribbleErase: boolean;
  /** a loop drawn around ink with the pen offers to select it (1.5.0) */
  circleSelect: boolean;
  /** each pen's style from the pen card: pressure, smoothing and, for ink, the nib angle (1.7.0) */
  penStyles: Record<PenKind, PenStyle>;
  /** the colours picked last, newest first, as quick swatches beside the theme's four (1.7.0) */
  recentColours: Picked[];
  /** a closed shape is filled with a light tint of its colour (1.6.0) */
  fillShapes: boolean;
  /** shapes snap to other shapes' corners and, on grid or dot paper, to the paper (1.6.0) */
  snapShapes: boolean;
  /** the highlighter's colour and width, kept for next time */
  highlightColour: Picked;
  highlightWidth: number;
  /** To text: which AI reads the handwriting (1.3.0) */
  readWith: Provider;
  /** per provider, the name of its key in Obsidian's keychain (the key itself never leaves the keychain) */
  readKeys: Record<Provider, string>;
  /** per provider, the model to use; empty is the provider's cheapest that reads pictures */
  readModels: Record<Provider, string>;
}

export const DEFAULT_SETTINGS: InkSettings = {
  inboxFolder: '01 Inbox',
  archiveFolder: '04 Notes/Handwriting',
  inkFolder: '10 Files/Images/Handwriting',
  mode: 'notebook',
  paper: 'lines',
  size: PAPER_SIZE.default,
  fingerDraws: true,
  openInInk: true,
  picked: null,
  eraserMode: 'cut',
  eraserSize: 1,
  eraseInk: true,
  eraseHighlight: true,
  scribbleErase: true,
  circleSelect: true,
  fillShapes: true,
  penStyles: { pen: { ...DEFAULT_PEN_STYLE }, pencil: { ...DEFAULT_PEN_STYLE }, ink: { ...DEFAULT_PEN_STYLE } },
  recentColours: [],
  snapShapes: true,
  highlightColour: HIGHLIGHT_COLOURS[0],
  highlightWidth: HIGHLIGHT_WIDTHS[1],
  readWith: 'claude',
  readKeys: { claude: '', gemini: '', openai: '' },
  readModels: { claude: '', gemini: '', openai: '' },
};

const penStylesFrom = (v: unknown): Record<PenKind, PenStyle> => {
  const r = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  const one = (x: unknown): PenStyle => {
    const o = x && typeof x === 'object' ? (x as Record<string, unknown>) : {};
    const unit = (n: unknown, d: number) => (typeof n === 'number' && n >= 0 && n <= 1 ? n : d);
    return { ps: unit(o.ps, DEFAULT_PEN_STYLE.ps), sm: unit(o.sm, DEFAULT_PEN_STYLE.sm), nib: typeof o.nib === 'number' && o.nib >= -90 && o.nib <= 90 ? Math.round(o.nib) : DEFAULT_PEN_STYLE.nib };
  };
  return { pen: one(r.pen), pencil: one(r.pencil), ink: one(r.ink) };
};

const perProvider = (v: unknown): Record<Provider, string> => {
  const r = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  const out = { claude: '', gemini: '', openai: '' };
  for (const p of PROVIDERS) { const v = r[p]; out[p] = typeof v === 'string' ? v.trim() : ''; }
  return out;
};

const folder = (v: unknown, fallback: string) => {
  const s = typeof v === 'string' ? v.trim().replace(/^\/+|\/+$/g, '') : '';
  return s ? s : fallback;
};

export function normaliseSettings(raw: unknown): InkSettings {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    inboxFolder: folder(r.inboxFolder, DEFAULT_SETTINGS.inboxFolder),
    archiveFolder: folder(r.archiveFolder, DEFAULT_SETTINGS.archiveFolder),
    inkFolder: folder(r.inkFolder, DEFAULT_SETTINGS.inkFolder),
    mode: isMode(r.mode) ? r.mode : DEFAULT_SETTINGS.mode,
    paper: isPaper(r.paper) ? r.paper : DEFAULT_SETTINGS.paper,
    size: r.size === undefined ? DEFAULT_SETTINGS.size : paperSize(r.size),
    fingerDraws: typeof r.fingerDraws === 'boolean' ? r.fingerDraws : DEFAULT_SETTINGS.fingerDraws,
    openInInk: typeof r.openInInk === 'boolean' ? r.openInInk : DEFAULT_SETTINGS.openInInk,
    picked: picked(r.picked),
    eraserMode: r.eraserMode === 'stroke' ? 'stroke' : 'cut',
    eraserSize: r.eraserSize === 0 || r.eraserSize === 2 ? r.eraserSize : 1,
    eraseInk: r.eraseInk !== false,
    eraseHighlight: r.eraseHighlight !== false,
    scribbleErase: r.scribbleErase !== false,
    circleSelect: r.circleSelect !== false,
    fillShapes: r.fillShapes !== false,
    penStyles: penStylesFrom(r.penStyles),
    recentColours: Array.isArray(r.recentColours) ? r.recentColours.map(picked).filter((c): c is Picked => c !== null).slice(0, 4) : [],
    snapShapes: r.snapShapes !== false,
    highlightColour: picked(r.highlightColour) ?? DEFAULT_SETTINGS.highlightColour,
    highlightWidth: typeof r.highlightWidth === 'number' && (HIGHLIGHT_WIDTHS as readonly number[]).includes(r.highlightWidth) ? r.highlightWidth : DEFAULT_SETTINGS.highlightWidth,
    readWith: isProvider(r.readWith) ? r.readWith : DEFAULT_SETTINGS.readWith,
    readKeys: perProvider(r.readKeys),
    readModels: perProvider(r.readModels),
  };
}

const MODE_WORDS: Record<Mode, string> = { notebook: 'Notebook', canvas: 'Canvas' };
const PAPER_WORDS: Record<Paper, string> = { blank: 'Blank', lines: 'Lines', grid: 'Grid', dots: 'Dots', margin: 'Lines with a margin', cornell: 'Cornell notes', isometric: 'Isometric', music: 'Music staves' };
export { MODE_WORDS, PAPER_WORDS };

export class InkSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: InkPlugin) { super(app, plugin); }

  override display(): void {
    const { containerEl } = this;
    containerEl.empty();
    const s = this.plugin.settings;
    const save = async () => { await this.plugin.saveSettings(); };

    new Setting(containerEl).setName('New notes').setHeading();
    new Setting(containerEl)
      .setName('Mode')
      .setDesc('A notebook is a page that grows downward as you write; a canvas has no edges.')
      .addDropdown((d) => {
        for (const m of MODES) d.addOption(m, MODE_WORDS[m]);
        d.setValue(s.mode).onChange(async (v) => { if (isMode(v)) s.mode = v; await save(); });
      });
    new Setting(containerEl)
      .setName('Paper')
      .addDropdown((d) => {
        for (const p of PAPERS) d.addOption(p, PAPER_WORDS[p]);
        d.setValue(s.paper).onChange(async (v) => { if (isPaper(v)) s.paper = v; await save(); });
      });
    new Setting(containerEl)
      .setName('Line height, grid size and dot spacing')
      .setDesc(`In millimetres, ${inMm(PAPER_SIZE.min)} to ${inMm(PAPER_SIZE.max)}. Each note can set its own.`)
      .addSlider((sl) => sl.setLimits(PAPER_SIZE.min, PAPER_SIZE.max, 1).setValue(s.size)
        .onChange(async (v) => { s.size = paperSize(v); await save(); }));

    new Setting(containerEl).setName('Writing').setHeading();
    new Setting(containerEl)
      .setName('Draw with a finger')
      .setDesc('Until a pen like the Apple Pencil is used. Once it is, a finger or a palm only scrolls.')
      .addToggle((t) => t.setValue(s.fingerDraws).onChange(async (v) => { s.fingerDraws = v; await save(); }));
    new Setting(containerEl)
      .setName('Scribble to erase')
      .setDesc('Scribble back and forth over your writing with the pen and it is erased, no eraser needed. Never with the pencil, so shading stays.')
      .addToggle((t) => t.setValue(s.scribbleErase).onChange(async (v) => { s.scribbleErase = v; await save(); }));
    new Setting(containerEl)
      .setName('Circle to select')
      .setDesc('Draw a loop around your writing with the pen, and a button appears that selects what it holds.')
      .addToggle((tg) => tg.setValue(s.circleSelect).onChange(async (v) => { s.circleSelect = v; await save(); }));
    new Setting(containerEl)
      .setName('Fill shapes')
      .setDesc('A circle, triangle or rectangle you draw and hold gets a light tint of its colour inside.')
      .addToggle((tg) => tg.setValue(s.fillShapes).onChange(async (v) => { s.fillShapes = v; await save(); }));
    new Setting(containerEl)
      .setName('Snap shapes')
      .setDesc('Corners and ends snap to other shapes, and on grid or dot paper to the paper, when they come close.')
      .addToggle((tg) => tg.setValue(s.snapShapes).onChange(async (v) => { s.snapShapes = v; await save(); }));
    new Setting(containerEl)
      .setName('Open handwritten notes in Ink')
      .setDesc('Off, a handwritten note opens as a note, and the pen icon opens it in Ink.')
      .addToggle((t) => t.setValue(s.openInInk).onChange(async (v) => { s.openInInk = v; await save(); }));

    new Setting(containerEl).setName('Reading handwriting').setHeading();
    containerEl.createEl('p', { cls: 'setting-item-description', text: 'Sends a picture of the page to the AI you choose, with your own key, and shows the typed text. Only when you ask; nothing else leaves this device. The key stays in this device\'s keychain, so add it on each device you write on.' });
    // the subscription first (1.3.1): where ICOR AI Chat found Claude Code or Codex, To text reads through it
    if (this.plugin.subscriptionHere()) {
      containerEl.createEl('p', { cls: 'setting-item-description', text: 'ICOR AI Chat found your subscription (Claude Code or Codex) on this computer, so To text here reads through it and costs nothing extra. The key below is for your phone and tablet, and for a computer without one.' });
    } else if (Platform.isDesktopApp) {
      containerEl.createEl('p', { cls: 'setting-item-description', text: 'On a computer where ICOR AI Chat finds Claude Code or Codex signed in, To text uses that subscription first and nothing from your key.' });
    }
    new Setting(containerEl)
      .setName('AI')
      .setDesc('Each costs a fraction of a cent per page on your own account. Gemini\'s free tier costs nothing, but on it your pages may be used to improve its products.')
      .addDropdown((d) => {
        for (const p of PROVIDERS) d.addOption(p, PROVIDER[p].name);
        d.setValue(s.readWith).onChange(async (v) => { if (isProvider(v)) s.readWith = v; await save(); drawProvider(); });
      });
    const providerEl = containerEl.createDiv();
    const drawProvider = () => {
      providerEl.empty();
      const info = PROVIDER[s.readWith];
      new Setting(providerEl)
        .setName('Key')
        .setDesc(`Pick or add the key in the keychain, for example as "${info.secret}". Make one at ${info.keyPage}`)
        .addComponent((el) => new SecretComponent(this.app, el)
          .setValue(s.readKeys[s.readWith])
          .onChange(async (id) => { s.readKeys[s.readWith] = (id ?? '').trim(); await save(); }));
      new Setting(providerEl)
        .setName('Model')
        .setDesc(`Empty uses ${info.model}, the cheapest that reads pictures. Name a stronger one if your handwriting is hard to read.`)
        .addText((t) => t.setPlaceholder(info.model).setValue(s.readModels[s.readWith])
          .onChange(async (v) => { s.readModels[s.readWith] = v.trim(); await save(); }));
    };
    drawProvider();
    this.drawSpending(containerEl);

    new Setting(containerEl).setName('Folders').setHeading();
    const folderSetting = (name: string, desc: string, key: 'inboxFolder' | 'archiveFolder' | 'inkFolder') =>
      new Setting(containerEl).setName(name).setDesc(desc).addText((t) => t
        .setPlaceholder(DEFAULT_SETTINGS[key])
        .setValue(s[key])
        .onChange(async (v) => { s[key] = folder(normalizePath(v || DEFAULT_SETTINGS[key]), DEFAULT_SETTINGS[key]); await save(); }));
    folderSetting('New notes go to', 'Your inbox: a handwritten note waits there until it is processed.', 'inboxFolder');
    folderSetting('Archived notes go to', 'Where Archive files a processed note.', 'archiveFolder');
    folderSetting('Ink goes to', 'The SVG with your strokes, one per note.', 'inkFolder');
  }

  /** What reading with a key has cost on this device, and its limits (1.3.1): Ink's own, apart from the provider's. */
  private drawSpending(containerEl: HTMLElement): void {
    const limits = this.plugin.limits();
    const spent = new Setting(containerEl).setName('Spent with your key').setDesc('Counting…');
    const count = () => {
      void this.plugin.usageRows().then((rows) => {
        const spend = spendFrom(rows);
        const desc = spent.descEl;
        desc.empty();
        desc.createDiv({ text: spendLine(spend, this.plugin.limits()) });
        desc.createDiv({ text: `${monthLine(spend)} Counted at the provider's paid prices, on this device.` });
      });
    };
    count();
    const limitRow = (name: string, desc: string, key: keyof SpendLimits) =>
      new Setting(containerEl).setName(name).setDesc(desc).addText((t) => {
        t.inputEl.type = 'number';
        t.inputEl.min = '0';
        t.inputEl.step = '0.5';
        t.inputEl.setAttr('aria-label', `${name} in US dollars`);
        t.setValue(String(limits[key]));
        t.inputEl.addEventListener('change', () => {
          const v = Number.parseFloat(t.getValue());
          if (!Number.isFinite(v) || v < 0) { t.setValue(String(this.plugin.limits()[key])); return; }
          this.plugin.setLimits({ ...this.plugin.limits(), [key]: Math.round(v * 100) / 100 });
          count();
        });
      });
    limitRow('Daily spending limit (USD)', 'To text reads nothing more with your key once today has cost this much. 0 turns the daily limit off.', 'dailyUsd');
    limitRow('Monthly spending limit (USD)', 'The same for the calendar month. These are Ink\'s own limits for this device, apart from any your provider has.', 'monthlyUsd');
  }
}
