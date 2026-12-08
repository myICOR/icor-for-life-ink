/* The plugin's settings: where new notes and their ink go, and how a new note's paper looks. A note keeps its own
 * paper in its properties; these are only the defaults for the next one. */
import { App, FuzzySuggestModal, Menu, Platform, PluginSettingTab, SecretComponent, Setting, setIcon, setTooltip, Modal } from 'obsidian';
import type InkPlugin from './main';
import { DEFAULT_PEN_STYLE, HIGHLIGHT_COLOURS, inMm, HIGHLIGHT_WIDTHS, MODES, PAPERS, PAPER_SIZE, isMode, isPaper, paperSize, picked } from './model';
import type { PenKind, PenStyle } from './model';
import type { Mode, Paper, Picked } from './model';
import { PROVIDER, PROVIDERS, isProvider } from './reader';
import type { Provider } from './reader';
import { monthLine, spendFrom, spendLine } from './usage';
import type { SpendLimits } from './usage';
import { CHAT_ID, chatApi, relayPlan } from './chat';
import { advanced, connectBlock, folderPicker, group, header, numberField, openSettings, searchableSettings, secretField, segmented, select, setRow, settingsPage, toggleRow, useObsidian, link } from './icor-kit';
import type { ConnectState, KitObsidian, RowOptions, SearchRow } from './icor-kit';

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
  inboxFolder: '',
  archiveFolder: '',
  inkFolder: '',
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

/* ------------------------------------------------------------------------------------------------ the settings page
 * The settings tab (1.18.0): the ICOR kit's settings page, the INKLINER way. The header; "Start here" with Reading
 * handwriting (through ICOR Agents when it is there: one AI setup for the suite) and the two choices a new note
 * starts with; Writing; Paper; and the folded Advanced last, where the key for phones and tablets without ICOR Agents,
 * its spending limits, the keychain name and the folders live. Every word a member reads is in INK_COPY, so the tests
 * hold it to the rules: a subline of one line (at most 70 characters), an "i" of at most 240, no jargon outside
 * Advanced. Drawn through the element (el.doc, el.win), never document or window. */

type Copy = RowOptions & { adv?: boolean };
export const INK_COPY = {
  head: { title: 'Handwriting', lede: 'Write by hand, and turn it into text.' },
  links: [
    { label: 'How it works', href: 'https://myicor.com/obsidian' },
    { label: 'What\'s new', href: 'https://github.com/myICOR/icor-for-life-ink/releases' },
  ],
  start: { name: 'Start here' },
  reading: { name: 'Reading handwriting' },
  mode: { name: 'Mode', sub: 'A notebook grows downward as you write; a canvas has no edges.' },
  paper: { name: 'Paper', sub: 'The paper a new note starts on. Each note can change its own.' },
  writing: { name: 'Writing' },
  fingerDraws: { name: 'Draw with a finger', sub: 'Until a pen like the Apple Pencil is used here.', info: 'Once a pen has written on this device, a finger or a palm only scrolls, so your hand can rest on the page.' },
  scribbleErase: { name: 'Scribble to erase', sub: 'Scribble over your writing with the pen to erase it.', info: 'Back and forth over the ink, no eraser needed. Never with the pencil, so shading stays.' },
  circleSelect: { name: 'Circle to select', sub: 'Draw a loop around writing to select what it holds.', info: 'A loop drawn with the pen around your writing shows a button that selects it.' },
  fillShapes: { name: 'Fill shapes', sub: 'A circle, triangle or rectangle you hold gets a light tint.' },
  snapShapes: { name: 'Snap shapes', sub: 'Corners snap to other shapes, and to grid or dot paper.' },
  openInInk: { name: 'Open notes for writing', sub: 'Off, it opens as a note; the pen icon opens it for writing.' },
  paperGroup: { name: 'Paper' },
  size: { name: 'Line spacing', sub: '' },
  advanced: { name: 'Advanced', sub: 'A key for phones and tablets, spending limits and folders' },
  ownKey: { name: 'For phones and tablets', lede: 'Your own AI key, where ICOR Agents is not there.', adv: true },
  provider: {
    name: 'AI', sub: 'A fraction of a cent per page, on your own account.', adv: true,
    info: 'Gemini\'s free tier costs nothing, but on it your pages may be used to improve its products. A picture of the page goes to the AI only when you ask.',
  },
  key: { name: 'Key', sub: 'Kept in this device\'s keychain. Add it on each device.', adv: true },
  model: { name: 'Model', sub: 'The cheapest that reads handwriting is enough for most.', adv: true },
  modelName: { name: 'Model name', sub: 'A stronger model, by its name at the provider.', adv: true },
  spent: { name: 'Spent with your key', sub: 'What reading with your key has cost on this device.', adv: true },
  daily: { name: 'Daily limit', sub: 'Reading stops for today once your key has cost this. 0: no limit.', adv: true },
  monthly: { name: 'Monthly limit', sub: 'The same for the calendar month, on this device.', adv: true },
  keychain: { name: 'Keychain', adv: true },
  keyName: { name: 'Key name', sub: 'The name the key is kept under in this device\'s keychain.', adv: true },
  folders: { name: 'Folders', adv: true },
  inbox: { name: 'New notes', sub: 'Your inbox: a handwritten note waits there to be processed.', adv: true },
  archive: { name: 'Processed notes', sub: 'Where a processed note is filed, out of the inbox.', adv: true },
  ink: { name: 'Handwriting drawings', sub: 'The SVG with your strokes, one per note.', adv: true },
} satisfies Record<string, Copy | { title: string; lede: string } | { name: string; lede?: string; adv?: boolean } | Array<{ label: string; href: string }>>;

/** Who makes the provider's keys, for "Get a key from …". */
const MAKER: Record<Provider, string> = { claude: 'Anthropic', gemini: 'Google', openai: 'OpenAI' };

/** Where ICOR Agents stands on this device, as far as Ink may know it: not there, there but off, or on with what
 *  its api says it can do. */
export type HolistaHere = 'none' | 'off' | 'on';
export interface ReadingInput { holista: HolistaHere; canRelay: boolean; ownKey: boolean; provider: string }
export interface ReadingView { state: ConnectState; status: string; action: 'turn-on' | 'holista' | 'key'; label: string }

/** The Reading handwriting block: through ICOR Agents when it can read a picture ("Reads through ICOR Agents · Ready"),
 *  "ICOR Agents is off" with Turn it on, else the key for phones and tablets. Says what To text does now. Pure. */
export function readingView(i: ReadingInput): ReadingView {
  const meanwhile = i.ownKey ? ' · your own key reads meanwhile' : '';
  if (i.holista === 'on' && i.canRelay) return { state: 'on', status: 'Reads through ICOR Agents · Ready', action: 'holista', label: 'ICOR Agents settings' };
  if (i.holista === 'on') return { state: 'partial', status: `ICOR Agents isn't ready to read yet${meanwhile}`, action: 'holista', label: 'Set up ICOR Agents' };
  if (i.holista === 'off') return { state: 'partial', status: `ICOR Agents is off${meanwhile}`, action: 'turn-on', label: 'Turn it on' };
  if (i.ownKey) return { state: 'on', status: `Reads with your own key · ${i.provider}`, action: 'key', label: 'Key settings' };
  return { state: 'off', status: 'Not set up on this device', action: 'key', label: 'Add a key' };
}

/** "Lines, grid squares and dots: 8 mm apart", the slider's value in millimetres. Pure. */
export const spacingText = (units: number): string => `${inMm(paperSize(units))} mm`;

/** Line spacing's subline: the range in millimetres. */
export const SIZE_SUB = `Lines, grid squares and dots, ${inMm(PAPER_SIZE.min)} to ${inMm(PAPER_SIZE.max)} mm apart.`;
/** The Key row's subline where Obsidian has no keychain. */
const KEY_NEEDS_KEYCHAIN = 'Needs Obsidian\'s keychain, in Obsidian 1.11.4 or newer.';

/** The Writing toggles, by the setting they keep. */
export const INK_TOGGLES = ['fingerDraws', 'scribbleErase', 'circleSelect', 'fillShapes', 'snapShapes', 'openInInk'] as const;
export type InkToggle = (typeof INK_TOGGLES)[number];
type FolderKey = 'inboxFolder' | 'archiveFolder' | 'inkFolder';
const FOLDER_KEYS: Record<FolderKey, Copy> = { inboxFolder: INK_COPY.inbox, archiveFolder: INK_COPY.archive, inkFolder: INK_COPY.ink };
const MODEL_CHOICES: Array<[string, string]> = [['cheapest', 'Cheapest that reads'], ['named', 'Another model']];
/** A spending limit as the page's field takes it: 0 to 10000 dollars. */
const limitError = (v: number): string | undefined => (Number.isFinite(v) && v >= 0 && v <= 10000 ? undefined : 'Between 0 and 10000 $');

export interface SearchInput {
  /** the Reading handwriting block's status line, as the page shows it now */
  reading: string;
  /** Obsidian's keychain is there (1.11.4 or newer) */
  keychain: boolean;
  /** the free model name shows: a model is named, or Another model was just picked */
  named: boolean | (() => boolean);
}

/** Every setting the page shows, as Obsidian 1.13+'s settings search lists it (ICOR kit 1.1.4, searchableSettings): the
 *  same names and sublines as the page, in its order, with the control Obsidian draws in a search result. Spent with
 *  your key is counted on the page; the search says what it is. Pure. */
export function searchRows(i: SearchInput): SearchRow[] {
  const C = INK_COPY;
  const choices = (pairs: Array<[string, string]>) => Object.fromEntries(pairs);
  return [
    { name: C.reading.name, sub: i.reading, aliases: ['To text', 'ICOR Agents'] },
    { ...C.mode, control: { type: 'dropdown', key: 'mode', options: choices(MODES.map((m) => [m, MODE_WORDS[m]])) } },
    { ...C.paper, control: { type: 'dropdown', key: 'paper', options: choices(PAPERS.map((p) => [p, PAPER_WORDS[p]])) } },
    ...INK_TOGGLES.map((k): SearchRow => ({ ...C[k], control: { type: 'toggle', key: k } })),
    { name: C.size.name, sub: SIZE_SUB, control: { type: 'slider', key: 'size', min: PAPER_SIZE.min, max: PAPER_SIZE.max, step: 1, displayFormat: spacingText } },
    { ...C.provider, aliases: PROVIDERS.map((p) => PROVIDER[p].name), control: { type: 'dropdown', key: 'readWith', options: choices(PROVIDERS.map((p) => [p, PROVIDER[p].name])) } },
    { name: C.key.name, sub: i.keychain ? C.key.sub : KEY_NEEDS_KEYCHAIN, aliases: ['AI key'] },
    { ...C.model, control: { type: 'dropdown', key: 'model', options: choices(MODEL_CHOICES) } },
    { ...C.modelName, visible: i.named, control: { type: 'text', key: 'modelName' } },
    C.spent,
    { ...C.daily, control: { type: 'number', key: 'dailyUsd', min: 0, max: 10000, step: 0.5, validate: limitError } },
    { ...C.monthly, control: { type: 'number', key: 'monthlyUsd', min: 0, max: 10000, step: 0.5, validate: limitError } },
    { ...C.keyName, control: { type: 'secret', key: 'keyName' } },
    ...(Object.keys(FOLDER_KEYS) as FolderKey[]).map((k): SearchRow => ({ ...FOLDER_KEYS[k], control: { type: 'folder', key: k } })),
  ];
}

/** The kit draws the settings page with Obsidian's own classes (it imports nothing itself). */
useObsidian({ Setting, Modal, setIcon, setTooltip, Menu, Platform, FuzzySuggestModal: FuzzySuggestModal as unknown as KitObsidian['FuzzySuggestModal'] });

interface PluginsHost { plugins?: { manifests?: Record<string, unknown>; enabledPlugins?: Set<string>; enablePluginAndSave?(id: string): Promise<unknown> } }
interface Keychain { getSecret?(id: string): string | null; setSecret?(id: string, v: string): void }

export class InkSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: InkPlugin) { super(app, plugin); }

  /** ICOR Agents here: its plugin installed (the kit's header and block may say so and offer Turn on), and its api. */
  private holista(): HolistaHere {
    const p = (this.app as unknown as PluginsHost).plugins;
    if (!p?.manifests?.[CHAT_ID]) return chatApi(this.app) ? 'on' : 'none';
    return p.enabledPlugins?.has(CHAT_ID) || chatApi(this.app) ? 'on' : 'off';
  }

  private keychain(): Keychain | null {
    const k = (this.app as unknown as { secretStorage?: Keychain }).secretStorage;
    return k && typeof k.getSecret === 'function' && typeof k.setSecret === 'function' ? k : null;
  }

  /** The key's name in the keychain for a provider: the one chosen, else the suggested one. */
  private keyName(p: Provider): string {
    return this.plugin.settings.readKeys[p] || PROVIDER[p].secret;
  }

  private hasKey(p: Provider): boolean {
    const id = this.plugin.settings.readKeys[p];
    return !!id && !!(this.keychain()?.getSecret?.(id) ?? '').trim();
  }

  /** Reading handwriting as the page shows it now. */
  private reading(): ReadingView {
    const s = this.plugin.settings;
    return readingView({ holista: this.holista(), canRelay: relayPlan(chatApi(this.app)).canRelay, ownKey: this.hasKey(s.readWith), provider: PROVIDER[s.readWith].name });
  }

  /** Obsidian 1.13 and newer: the page, and every setting beside it for the settings search (ICOR kit 1.1.4). */
  override getSettingDefinitions(): ReturnType<PluginSettingTab['getSettingDefinitions']> {
    const s = this.plugin.settings;
    const rows = searchRows({ reading: this.reading().status, keychain: !!this.keychain(), named: () => !!s.readModels[s.readWith] || this.pickNamed });
    return searchableSettings(this, { name: INK_COPY.head.title, draw: (el: HTMLElement) => this.drawPage(el), rows }) as ReturnType<PluginSettingTab['getSettingDefinitions']>;
  }

  override getControlValue(key: string): unknown {
    const s = this.plugin.settings;
    if (key === 'model') return s.readModels[s.readWith] || this.pickNamed ? 'named' : 'cheapest';
    if (key === 'modelName') return s.readModels[s.readWith];
    if (key === 'keyName') return s.readKeys[s.readWith];
    if (key === 'dailyUsd' || key === 'monthlyUsd') return this.plugin.limits()[key];
    return (s as unknown as Record<string, unknown>)[key];
  }

  /** A change from a search result, through the same setters the page's controls use. */
  override async setControlValue(key: string, value: unknown): Promise<void> {
    const str = (v: unknown): string => (typeof v === 'string' ? v : '');
    if (key === 'mode') return this.setMode(value);
    if (key === 'paper') return this.setPaper(value);
    if ((INK_TOGGLES as readonly string[]).includes(key)) return this.setToggle(key as InkToggle, value === true);
    if (key === 'size') return this.setSize(Number(value));
    if (key === 'readWith') return this.setProvider(value);
    if (key === 'model') return this.setModel(str(value));
    if (key === 'modelName') return this.setModelName(str(value));
    if (key === 'dailyUsd' || key === 'monthlyUsd') { if (!limitError(Number(value))) this.setLimit(key, Number(value)); return; }
    if (key === 'keyName') return this.setKeyName(str(value));
    if (key in FOLDER_KEYS) return this.setFolder(key as FolderKey, str(value));
  }

  private save = async (): Promise<void> => { await this.plugin.saveSettings(); };
  async setMode(v: unknown): Promise<void> { if (isMode(v)) this.plugin.settings.mode = v; await this.save(); }
  async setPaper(v: unknown): Promise<void> { if (isPaper(v)) this.plugin.settings.paper = v; await this.save(); }
  async setToggle(key: InkToggle, v: boolean): Promise<void> { this.plugin.settings[key] = v; await this.save(); }
  async setSize(v: number): Promise<void> { this.plugin.settings.size = paperSize(v); await this.save(); }
  async setProvider(v: unknown): Promise<void> { if (isProvider(v)) this.plugin.settings.readWith = v; await this.save(); }
  /** Cheapest forgets the named model; Another model only shows the field for its name. */
  async setModel(v: string): Promise<void> {
    const s = this.plugin.settings;
    this.pickNamed = v === 'named';
    if (v === 'cheapest') { s.readModels[s.readWith] = ''; await this.save(); }
  }
  async setModelName(v: string): Promise<void> { const s = this.plugin.settings; s.readModels[s.readWith] = v.trim(); await this.save(); }
  setLimit(key: keyof SpendLimits, v: number): void { this.plugin.setLimits({ ...this.plugin.limits(), [key]: Math.round(v * 100) / 100 }); }
  async setKeyName(id: string): Promise<void> { const s = this.plugin.settings; s.readKeys[s.readWith] = id.trim(); await this.save(); }
  async setFolder(key: FolderKey, v: string): Promise<void> { this.plugin.settings[key] = v ? folder(v, '') : ''; await this.save(); }

  /** Another model was picked (from the page or a search result) and no name is typed yet. */
  private pickNamed = false;

  /** Obsidian before 1.13: the page alone. */
  override display(): void {
    this.containerEl.empty();
    this.drawPage(this.containerEl);
  }

  /** The page again, in place: on Obsidian 1.13+ its rows for the search stay in the tab. */
  redraw(): void {
    const el = this.containerEl;
    Array.from(el.children).find((c) => c.classList.contains('ik-set'))?.remove();
    this.drawPage(el);
  }

  /** The page, into the tab (never emptying it: on Obsidian 1.13+ its own rows for the search are there too). */
  drawPage(containerEl: HTMLElement): void {
    const C = INK_COPY;
    const s = this.plugin.settings;
    const page = settingsPage(containerEl, this.plugin.manifest.id);
    const here = this.holista();
    const turnOn = async () => { await (this.app as unknown as PluginsHost).plugins?.enablePluginAndSave?.(CHAT_ID); this.redraw(); };
    header(page, {
      title: C.head.title, lede: C.head.lede, icon: 'pen-line', place: 'var(--ik-place-input, var(--color-blue))',
      version: this.plugin.manifest.version, links: C.links,
      deps: here === 'none' ? [] : [{ name: 'ICOR Agents', on: here === 'on', turnOn }],
    });

    /* Start here: how handwriting is read, then what a new note starts with. */
    const start = group(page, { name: C.start.name });
    start.el.classList.add('ink-set-start');
    const view = this.reading();
    const run = view.action === 'turn-on' ? turnOn
      : view.action === 'holista' ? () => openSettings(this.app, CHAT_ID, 'connect-engine')
        : () => openSettings(this.app, this.plugin.manifest.id, 'ink-own-key');
    connectBlock(start.el, { service: 'reading', name: C.reading.name, logo: 'scan-text', state: view.state, status: view.status, action: { label: view.label, run } });
    start.el.appendChild(start.body);
    segmented(setRow(start.body, C.mode), {
      options: MODES.map((m) => [m, MODE_WORDS[m]] as [string, string]), value: s.mode, label: C.mode.name,
      onChange: (v) => this.setMode(v),
    });
    select(setRow(start.body, C.paper), {
      options: PAPERS.map((p) => [p, PAPER_WORDS[p]] as [string, string]), value: s.paper, label: C.paper.name,
      onChange: (v) => this.setPaper(v),
    });

    /* Writing. */
    const writing = group(page, { name: C.writing.name });
    for (const key of INK_TOGGLES) toggleRow(writing.body, { ...C[key], value: s[key], onChange: (v: boolean) => this.setToggle(key, v) });

    /* Paper: the spacing, a neutral slider with its value in millimetres. */
    const paperGroup = group(page, { name: C.paperGroup.name });
    const size = setRow(paperGroup.body, {
      ...C.size, sub: SIZE_SUB,
      info: 'A new note starts with this spacing; each note can set its own.', cls: 'ink-set-size',
    }) as unknown as Setting;
    const value = size.controlEl.createSpan({ cls: 'ink-set-size__value', text: spacingText(s.size) });
    size.addSlider((sl) => sl.setLimits(PAPER_SIZE.min, PAPER_SIZE.max, 1).setValue(s.size)
      .onChange(async (v) => { value.textContent = spacingText(paperSize(v)); await this.setSize(v); }));
    size.controlEl.appendChild(value);

    /* Advanced, folded and last. */
    const adv = advanced(page, { pluginId: this.plugin.manifest.id, sub: C.advanced.sub });
    this.drawOwnKey(adv.body);
    const kc = group(adv.body, { name: C.keychain.name });
    (setRow(kc.body, C.keyName) as unknown as Setting).addComponent((el) => new SecretComponent(this.app, el)
      .setValue(s.readKeys[s.readWith])
      .onChange((id) => this.setKeyName(id ?? '')));
    const folders = group(adv.body, { name: C.folders.name });
    // empty follows the vault's schema (1.16.0): the picker says where that is now
    const auto = this.plugin.folders(true);
    const pick = (row: Copy, key: FolderKey, now: string) => folderPicker(setRow(folders.body, row), {
      app: this.app, value: s[key], defaultValue: '', emptyText: `Follows the vault: ${now.split('/').pop() ?? now}`,
      onChange: (v) => this.setFolder(key, v),
    });
    pick(C.inbox, 'inboxFolder', auto.inbox);
    pick(C.archive, 'archiveFolder', auto.archive);
    pick(C.ink, 'inkFolder', auto.ink);
  }

  /** The key for phones and tablets (and any device without ICOR Agents): the AI, its key (pasted once, never shown
   *  again), the model, and what reading with it has cost here, with Ink's own limits (1.3.1). */
  private drawOwnKey(host: HTMLElement): void {
    const C = INK_COPY;
    const s = this.plugin.settings;
    const save = this.save;
    const g = group(host, { name: C.ownKey.name, lede: C.ownKey.lede, id: 'ink-own-key' });
    select(setRow(g.body, C.provider), {
      options: PROVIDERS.map((p) => [p, PROVIDER[p].name] as [string, string]), value: s.readWith, label: C.provider.name,
      onChange: async (v) => { await this.setProvider(v); this.redraw(); },
    });
    const p = s.readWith;
    const info = PROVIDER[p];
    const keychain = this.keychain();
    const keyRow = setRow(g.body, { ...C.key, sub: keychain ? C.key.sub : KEY_NEEDS_KEYCHAIN, cls: 'ink-set-key' });
    if (keychain) {
      secretField(keyRow, {
        saved: this.hasKey(p), label: `${info.name} key`, placeholder: 'Paste your key', savedText: 'saved on this device ✓',
        onSave: async (v) => {
          const id = this.keyName(p);
          keychain.setSecret?.(id, v);
          s.readKeys[p] = id;
          await save();
          this.redraw();
        },
      });
    }
    link(keyRow.descEl, { text: ` Get a key from ${MAKER[p]}`, href: info.keyPage }).classList.add('ink-set-key__get');
    const named = !!s.readModels[p] || this.pickNamed;
    select(setRow(g.body, { ...C.model, info: `The cheapest is ${info.model}. Name a stronger one below if your handwriting is hard to read.` }), {
      options: [['cheapest', 'Cheapest that reads'], ['named', 'Another model']], value: named ? 'named' : 'cheapest', label: C.model.name,
      onChange: async (v) => { await this.setModel(v); if (v === 'named') this.focusModelName = true; this.redraw(); },
    });
    const nameRow = setRow(g.body, C.modelName) as unknown as Setting;
    nameRow.settingEl.hidden = !named;
    nameRow.addText((t) => {
      t.setPlaceholder(info.model).setValue(s.readModels[p]).onChange((v) => this.setModelName(v));
      t.inputEl.setAttribute('aria-label', C.modelName.name);
      if (this.focusModelName) { this.focusModelName = false; t.inputEl.focus(); }
    });
    this.drawSpending(g.body);
  }

  private focusModelName = false;

  /** What reading with a key has cost on this device, and its limits (1.3.1): Ink's own, apart from the provider's. */
  private drawSpending(body: HTMLElement): void {
    const C = INK_COPY;
    const limits = this.plugin.limits();
    const spent = setRow(body, { ...C.spent, sub: 'Counting…', info: 'Counted at the provider\'s paid prices, on this device. Reading through ICOR Agents spends nothing from this key.' });
    const count = () => {
      void this.plugin.usageRows().then((rows) => {
        const spend = spendFrom(rows);
        spent.descEl.textContent = spendLine(spend, this.plugin.limits());
        spent.settingEl.setAttribute('aria-description', monthLine(spend));
      });
    };
    count();
    const limitRow = (row: Copy, key: keyof SpendLimits) => numberField(setRow(body, row), {
      value: limits[key], unit: '$', min: 0, max: 10000, step: 0.5, label: `${row.name} in US dollars`,
      onChange: (v) => { this.setLimit(key, v); count(); },
    });
    limitRow(C.daily, 'dailyUsd');
    limitRow(C.monthly, 'monthlyUsd');
  }
}
