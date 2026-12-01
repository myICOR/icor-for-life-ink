/* A note picker for processing: the notes to open beside the ink, or to link it into. With `workbenchFirst`, the
 * briefs of the Workbench folders in progress come first (the running work the ink most often feeds), then every
 * other note, newest first. `null` is the "new note" row, when there is one. */
import { App, FuzzySuggestModal, TFile } from 'obsidian';

export interface PickerOptions {
  placeholder: string;
  exclude: TFile;
  newLabel?: string;
  workbenchFirst?: boolean;
  onPick: (file: TFile | null) => Promise<void>;
}

const WORKBENCH = '08 Workbench/';

export function isRunningBrief(path: string): boolean {
  return path.startsWith(WORKBENCH) && !path.startsWith(`${WORKBENCH}Done/`) && /\/brief\.md$/.test(path);
}

export class NotePicker extends FuzzySuggestModal<TFile | null> {
  constructor(app: App, private opts: PickerOptions) {
    super(app);
    this.setPlaceholder(opts.placeholder);
  }

  getItems(): (TFile | null)[] {
    const files = this.app.vault.getMarkdownFiles().filter((f) => f !== this.opts.exclude && !f.path.startsWith('00 Daily Notes/') && !f.path.startsWith('07 Planner/'));
    files.sort((a, b) => b.stat.mtime - a.stat.mtime);
    const ordered = this.opts.workbenchFirst ? [...files.filter((f) => isRunningBrief(f.path)), ...files.filter((f) => !isRunningBrief(f.path))] : files;
    return this.opts.newLabel ? [null, ...ordered] : ordered;
  }

  getItemText(item: TFile | null): string {
    if (!item) return this.opts.newLabel ?? '';
    // a brief is known by its Workbench folder's name
    return isRunningBrief(item.path) ? `${item.parent?.name ?? item.basename} (Workbench)` : item.path.replace(/\.md$/, '');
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
