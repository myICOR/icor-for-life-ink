/* A note picker for processing: the notes to open beside the ink, or to link it into. With `workbenchFirst`, the
 * briefs of the Workbench folders in progress come first (the running work the ink most often feeds), then every
 * other note, newest first. `null` is the "new note" row, when there is one. */
import { App, FuzzySuggestModal, TFile } from 'obsidian';
import type { InkFolders } from './folders';

export interface PickerOptions {
  placeholder: string;
  exclude: TFile;
  newLabel?: string;
  workbenchFirst?: boolean;
  onPick: (file: TFile | null) => Promise<void>;
}

/** A running Workbench piece's brief (its folder from the vault's schema since 1.16.0). */
export function isRunningBrief(path: string, workbench = '08 Workbench'): boolean {
  const w = `${workbench}/`;
  return path.startsWith(w) && !path.startsWith(`${w}Done/`) && /\/brief\.md$/.test(path);
}

export class NotePicker extends FuzzySuggestModal<TFile | null> {
  constructor(app: App, private where: Pick<InkFolders, 'daily' | 'planner' | 'workbench'>, private opts: PickerOptions) {
    super(app);
    this.setPlaceholder(opts.placeholder);
  }

  getItems(): (TFile | null)[] {
    const { daily, planner, workbench } = this.where;
    const files = this.app.vault.getMarkdownFiles().filter((f) => f !== this.opts.exclude && !f.path.startsWith(`${daily}/`) && !f.path.startsWith(`${planner}/`));
    files.sort((a, b) => b.stat.mtime - a.stat.mtime);
    const brief = (f: TFile) => isRunningBrief(f.path, workbench);
    const ordered = this.opts.workbenchFirst ? [...files.filter(brief), ...files.filter((f) => !brief(f))] : files;
    return this.opts.newLabel ? [null, ...ordered] : ordered;
  }

  getItemText(item: TFile | null): string {
    if (!item) return this.opts.newLabel ?? '';
    // a brief is known by its Workbench folder's name
    return isRunningBrief(item.path, this.where.workbench) ? `${item.parent?.name ?? item.basename} (Workbench)` : item.path.replace(/\.md$/, '');
  }

  onChooseItem(item: TFile | null): void {
    void this.opts.onPick(item);
  }
}

/** A PDF in the vault, to write on (1.13.0). */
export class PdfPicker extends FuzzySuggestModal<TFile> {
  constructor(app: App, private onPick: (file: TFile) => void) {
    super(app);
    this.setPlaceholder('Pick the file to write on');
  }

  getItems(): TFile[] {
    return this.app.vault.getFiles().filter((f) => f.extension.toLowerCase() === 'pdf').sort((a, b) => b.stat.mtime - a.stat.mtime);
  }

  getItemText(item: TFile): string {
    return item.path;
  }

  onChooseItem(item: TFile): void {
    this.onPick(item);
  }
}

/** Naming a handwritten note (1.15.5): one field with the title (without its date), saved with Enter or the button. */
