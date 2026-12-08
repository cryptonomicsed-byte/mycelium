// Windowed table renderer (work package Phase 2 Part 0 #2). Large tables
// (the trace archive pages in 100 rows at a time and grows with "Load
// older") render every row into the DOM today, which drags on phones.
// VirtualTable keeps only the visible window (~2x viewport) in the DOM,
// sized by a fixed row height, inside a scrollable viewport with a sticky
// header.
//
// Fixed row height is the contract: rows must render to exactly
// `rowHeight` px (the CSS keeps cells single-line with ellipsis). Any
// variable-height content (an expanded JSON drawer) breaks the math, so
// the caller falls back to a plain full render while an expansion is open
// -- see TracesView, which only virtualizes while no drawer is open.
import { esc } from "./base.js";

export interface VirtualTableColumn<T> {
  header: string;
  render(row: T): string;
}

export interface VirtualTableOptions<T> {
  viewport: HTMLElement;
  rowHeight: number;
  columns: VirtualTableColumn<T>[];
  /** Attributes for the clickable row (e.g. data-id); must be esc()d by the caller. */
  rowAttrs?: (row: T) => string;
  onRowClick?: (row: T) => void;
  footerNote?: () => string;
}

export class VirtualTable<T> {
  private rows: T[] = [];
  private readonly opts: VirtualTableOptions<T>;
  private readonly onScroll = () => this.renderWindow();

  constructor(opts: VirtualTableOptions<T>) {
    this.opts = opts;
    opts.viewport.classList.add("virtual-scroll");
    opts.viewport.addEventListener("scroll", this.onScroll, { passive: true });
  }

  setRows(rows: T[]) {
    this.rows = rows;
    this.renderStructure();
  }

  /** Viewport is going away (view unmounted / full re-render) — drop the listener. */
  destroy() {
    this.opts.viewport.removeEventListener("scroll", this.onScroll);
  }

  private renderStructure() {
    const cols = this.opts.columns.map((c) => `<th>${esc(c.header)}</th>`).join("");
    const total = this.rows.length * this.opts.rowHeight;
    this.opts.viewport.innerHTML = `
      <table class="data-table virtual-table">
        <thead><tr>${cols}</tr></thead>
        <tbody>
          <tr class="virtual-spacer" data-el="top"><td colspan="${this.opts.columns.length}" style="height:0"></td></tr>
          <tr class="virtual-spacer" data-el="bottom"><td colspan="${this.opts.columns.length}" style="height:${total}px"></td></tr>
        </tbody>
      </table>
      ${this.opts.footerNote ? this.opts.footerNote() : ""}
    `;
    this.opts.viewport.scrollTop = 0;
    this.renderWindow();
  }

  private renderWindow() {
    const vp = this.opts.viewport;
    const top = vp.querySelector<HTMLElement>('[data-el="top"]');
    const bottom = vp.querySelector<HTMLElement>('[data-el="bottom"]');
    if (!top || !bottom) return;

    const { rowHeight } = this.opts;
    const first = Math.max(0, Math.floor(vp.scrollTop / rowHeight) - 5);
    const visible = Math.ceil(vp.clientHeight / rowHeight) + 10;
    const last = Math.min(this.rows.length, first + visible);

    // Drop the previous window's rows (they live between the two spacers).
    vp.querySelectorAll('[data-el="window"]').forEach((el) => el.remove());

    const slice = this.rows.slice(first, last);
    for (const row of slice) {
      const tr = document.createElement("tr");
      tr.setAttribute("data-el", "window");
      tr.style.height = `${rowHeight}px`;
      if (this.opts.rowAttrs) {
        for (const [k, v] of Object.entries(this.opts.rowAttrs(row))) {
          tr.setAttribute(k, v);
        }
        tr.classList.add("row-clickable");
      }
      tr.innerHTML = this.opts.columns.map((c) => `<td>${c.render(row)}</td>`).join("");
      if (this.opts.onRowClick) {
        tr.addEventListener("click", () => this.opts.onRowClick!(row));
      }
      top.after(tr);
    }

    (top.querySelector("td") as HTMLElement).style.height = `${first * rowHeight}px`;
    (bottom.querySelector("td") as HTMLElement).style.height = `${(this.rows.length - last) * rowHeight}px`;
  }
}
