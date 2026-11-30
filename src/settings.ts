/* The plugin's settings: where new notes and their ink go, and how a new note's paper looks. A note keeps its own
 * paper in its properties; these are only the defaults for the next one. */
import { App, PluginSettingTab, Setting, normalizePath } from 'obsidian';
import type InkPlugin from './main';
import { MODES, PAPERS, PAPER_SIZE, isMode, isPaper, paperSize, picked } from './model';
import type { Mode, Paper, Picked } from './model';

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
  };
}

const MODE_WORDS: Record<Mode, string> = { notebook: 'Notebook', canvas: 'Canvas' };
const PAPER_WORDS: Record<Paper, string> = { blank: 'Blank', lines: 'Lines', grid: 'Grid', dots: 'Dots' };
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
      .setDesc(`In points, ${PAPER_SIZE.min} to ${PAPER_SIZE.max}. Each note can set its own.`)
      .addSlider((sl) => sl.setLimits(PAPER_SIZE.min, PAPER_SIZE.max, 2).setValue(s.size)
        .onChange(async (v) => { s.size = paperSize(v); await save(); }));

    new Setting(containerEl).setName('Writing').setHeading();
    new Setting(containerEl)
      .setName('Draw with a finger')
      .setDesc('Until a pen like the Apple Pencil is used. Once it is, a finger or a palm only scrolls.')
      .addToggle((t) => t.setValue(s.fingerDraws).onChange(async (v) => { s.fingerDraws = v; await save(); }));
    new Setting(containerEl)
      .setName('Open handwritten notes in Ink')
      .setDesc('Off, a handwritten note opens as a note, and the pen icon opens it in Ink.')
      .addToggle((t) => t.setValue(s.openInInk).onChange(async (v) => { s.openInInk = v; await save(); }));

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
}
