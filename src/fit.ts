/* The toolbar on any page width (1.15.6, release qualification R2-08: in a 1024-pixel window with both sidebars open,
 * colour, undo, paper and Process sat under the right sidebar, out of reach for a mouse). The bar stays one row (two
 * rows were not wanted); what does not fit moves, from the end, into a More button, and Process always stays at the end.
 * Pure: the view measures, this decides. */

/** How many of the bar's groups go into More: the fewest from the end so the rest fits in `room`. `groups` are the
 *  groups' sizes along the bar in their order (the first, the tools, always stays); `fixed` is what always shows (the
 *  grip and Process); `more` is the More button; `gap` the space between items. */
export function overflowCount(groups: number[], fixed: number, more: number, gap: number, room: number): number {
  const n = groups.length;
  for (let k = 0; k < n; k++) {
    const shown = groups.slice(0, n - k);
    const items = shown.length + (k > 0 ? 1 : 0);
    const total = fixed + shown.reduce((a, b) => a + b, 0) + (k > 0 ? more : 0) + gap * items;
    if (total <= room) return k;
  }
  return n - 1;
}

/** The whole bar's plan for a page width (1.17.1, run-3 design review: at about 370 pixels Process's key cap was cut
 *  off at the edge). First groups go into More from the end; if the bar still does not fit, Process drops its key cap
 *  (the key still works and is in its tooltip); if it still does not fit, Process goes into More too. Never clipped. */
export function barPlan(o: { groups: number[]; grip: number; process: number; keyCap: number; more: number; gap: number; room: number }): { overflow: number; keyCap: boolean; processInMore: boolean } {
  const n = o.groups.length;
  const width = (k: number, process: number) => {
    const shown = o.groups.slice(0, n - k);
    const items = shown.length + (k > 0 ? 1 : 0) + (process > 0 ? 1 : 0) + 1;
    return o.grip + shown.reduce((a, b) => a + b, 0) + (k > 0 ? o.more : 0) + process + o.gap * items;
  };
  const fit = (process: number) => {
    for (let k = 0; k < n; k++) if (width(k, process) <= o.room) return k;
    return -1;
  };
  let k = fit(o.process);
  if (k >= 0) return { overflow: k, keyCap: true, processInMore: false };
  k = fit(o.process - o.keyCap);
  if (k >= 0) return { overflow: k, keyCap: false, processInMore: false };
  return { overflow: n - 1, keyCap: false, processInMore: true };
}

/** How far the page moves down while the More card is open, so nothing written lies under it: from the top of the
 *  page area to the card's foot, and a little air. */
export function pageShift(cardBottom: number, stageTop: number, air = 8): number {
  return Math.max(0, Math.round(cardBottom - stageTop + air));
}
