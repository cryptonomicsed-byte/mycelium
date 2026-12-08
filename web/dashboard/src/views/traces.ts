// Trace Explorer (#/traces) -- the full substrate trace table, server-side
// filtered (agent/kind/outcome via /api/traces' existing filters), client-
// side searched, cursor-paginated on ts. Distinct from #/live: Live is the
// streaming pheromone-trail feed; this is the queryable archive.
//
// Deep links (work package Part 0 #4): filters round-trip through the hash
// query -- #/traces?agent=council&kind=error&outcome=failure -- so a
// filtered view is a shareable URL. The router only matches on the path
// segment, so the query part is ours to manage here.
import { MyceliumElement, esc, relTime } from "../components/base.js";
import { VirtualTable } from "../components/virtual-table.js";
import { stateHtml } from "../components/ui.js";
import { api } from "../api.js";
import { traceChangedFilter } from "../trace.js";
import { downloadCSV, downloadJSON, copyAsCurl } from "../export.js";
import { loadPref, savePref } from "../prefs.js";
import type { Trace, Kind, Outcome } from "../types.js";

const ROW_HEIGHT = 33; // must match .virtual-table td line-height + padding in app.css

const KINDS: Kind[] = [
  "tool_call", "decision", "memory_write", "error",
  "workflow_start", "workflow_end", "observation",
];
const OUTCOMES: Outcome[] = ["success", "failure", "partial", "info"];
const PAGE_SIZE = 100;

function hashQuery(): URLSearchParams {
  const i = location.hash.indexOf("?");
  return new URLSearchParams(i >= 0 ? location.hash.slice(i + 1) : "");
}

export class TracesView extends MyceliumElement {
  private agent = "";
  private kind = "";
  private outcome = "";
  private search = "";
  private rows: Trace[] = [];
  private openId: string | null = null;
  private loading = true;
  private error = "";
  private exhausted = false;
  private vtable: VirtualTable<Trace> | null = null;

  protected render() {
    // Seed filters from the deep link first, then from stored prefs
    // (Part 0 #5) -- a shared URL always wins over stale local state.
    const q = hashQuery();
    this.agent = q.get("agent") ?? loadPref("traces.agent", "");
    this.kind = q.get("kind") ?? loadPref("traces.kind", "");
    this.outcome = q.get("outcome") ?? loadPref("traces.outcome", "");
    this.search = loadPref("traces.search", "");

    this.innerHTML = `
      <div class="view-header">
        <h2>Trace Explorer</h2>
        <div class="view-filters">
          <input type="text" data-f="agent" placeholder="agent" value="${esc(this.agent)}" size="12" />
          <select data-f="kind">
            <option value="">All kinds</option>
            ${KINDS.map((k) => `<option value="${k}" ${k === this.kind ? "selected" : ""}>${k}</option>`).join("")}
          </select>
          <select data-f="outcome">
            <option value="">All outcomes</option>
            ${OUTCOMES.map((o) => `<option value="${o}" ${o === this.outcome ? "selected" : ""}>${o}</option>`).join("")}
          </select>
          <input type="text" data-f="search" placeholder="search action/target…" size="18" value="${esc(this.search)}" />
          <button class="secondary" data-act="export-csv">⤓ CSV</button>
          <button class="secondary" data-act="export-json">⤓ JSON</button>
          <button class="secondary" data-act="curl" title="Copy this query as a curl command">curl</button>
        </div>
      </div>
      <div data-el="body"></div>
      <div style="margin-top:0.8em">
        <button data-act="more" class="secondary">Load older</button>
      </div>
    `;

    const refetch = () => {
      this.syncHash();
      savePref("traces.agent", this.agent);
      savePref("traces.kind", this.kind);
      savePref("traces.outcome", this.outcome);
      traceChangedFilter("traces", `agent=${this.agent};kind=${this.kind};outcome=${this.outcome}`);
      this.rows = [];
      this.exhausted = false;
      this.openId = null;
      this.fetchPage();
    };
    this.querySelector<HTMLInputElement>('[data-f="agent"]')!.addEventListener("change", (e) => {
      this.agent = (e.target as HTMLInputElement).value.trim();
      refetch();
    });
    this.querySelector<HTMLSelectElement>('[data-f="kind"]')!.addEventListener("change", (e) => {
      this.kind = (e.target as HTMLSelectElement).value;
      refetch();
    });
    this.querySelector<HTMLSelectElement>('[data-f="outcome"]')!.addEventListener("change", (e) => {
      this.outcome = (e.target as HTMLSelectElement).value;
      refetch();
    });
    this.querySelector<HTMLInputElement>('[data-f="search"]')!.addEventListener("input", (e) => {
      this.search = (e.target as HTMLInputElement).value.toLowerCase();
      savePref("traces.search", this.search);
      this.renderBody();
    });
    this.querySelector('[data-act="more"]')!.addEventListener("click", () => this.fetchPage());
    this.querySelector('[data-act="export-csv"]')!.addEventListener("click", () =>
      downloadCSV(this.visibleRows() as unknown as Record<string, unknown>[], "traces"),
    );
    this.querySelector('[data-act="export-json"]')!.addEventListener("click", () =>
      downloadJSON(this.visibleRows(), "traces"),
    );
    this.querySelector('[data-act="curl"]')!.addEventListener("click", async (e) => {
      const btn = e.target as HTMLButtonElement;
      const ok = await copyAsCurl(this.apiPath());
      btn.textContent = ok ? "copied" : "clipboard unavailable";
      setTimeout(() => (btn.textContent = "curl"), 1500);
    });
  }

  protected mount() {
    this.fetchPage();
  }

  private apiPath(): string {
    const params = new URLSearchParams();
    if (this.agent) params.set("agent", this.agent);
    if (this.kind) params.set("kind", this.kind);
    if (this.outcome) params.set("outcome", this.outcome);
    params.set("limit", String(PAGE_SIZE));
    return `/api/traces?${params.toString()}`;
  }

  private syncHash() {
    const params = new URLSearchParams();
    if (this.agent) params.set("agent", this.agent);
    if (this.kind) params.set("kind", this.kind);
    if (this.outcome) params.set("outcome", this.outcome);
    const qs = params.toString();
    // Replace, don't push -- filter changes shouldn't pollute back-button
    // history one keystroke at a time.
    history.replaceState(null, "", `#/traces${qs ? "?" + qs : ""}`);
  }

  private async fetchPage() {
    this.loading = true;
    this.renderBody();
    try {
      const filters: Parameters<typeof api.traces>[0] = { limit: PAGE_SIZE };
      if (this.agent) filters.agent = this.agent;
      if (this.kind) filters.kind = this.kind as Kind;
      if (this.outcome) filters.outcome = this.outcome as Outcome;
      // Cursor pagination: /api/traces returns newest-first; "Load older"
      // re-queries with `before` = the oldest ts already held (ts < before,
      // the backward cursor added to handleTraces for exactly this view).
      const oldest = this.rows[this.rows.length - 1]?.ts;
      if (oldest) filters.before = oldest;
      const res = await api.traces(filters);
      const fresh = res.traces.filter((t) => !this.rows.some((r) => r.id === t.id));
      if (!fresh.length) this.exhausted = true;
      this.rows = [...this.rows, ...fresh];
      this.error = "";
    } catch (err) {
      this.error = err instanceof Error ? err.message : String(err);
    }
    this.loading = false;
    this.renderBody();
  }

  private visibleRows(): Trace[] {
    if (!this.search) return this.rows;
    return this.rows.filter(
      (t) =>
        t.action.toLowerCase().includes(this.search) ||
        t.target.toLowerCase().includes(this.search) ||
        t.agent.toLowerCase().includes(this.search),
    );
  }

  private renderBody() {
    const body = this.querySelector<HTMLElement>('[data-el="body"]');
    if (!body) return;
    const rows = this.visibleRows();
    const state = stateHtml(
      this.loading,
      this.error,
      rows.length,
      "No traces match — either the filters are too narrow or the agents haven't emitted anything matching yet.",
      "Failed to load traces",
    );
    if (state && !(this.loading && this.rows.length)) {
      body.innerHTML = state;
      this.vtable = null;
      return;
    }
    // An expanded JSON drawer has variable height, which breaks the fixed
    // row-height contract of the virtual table -- the plain full render
    // below only runs while a drawer is open (Part 0 #2).
    if (!this.openId) {
      this.vtable = new VirtualTable<Trace>({
        viewport: body,
        rowHeight: ROW_HEIGHT,
        columns: [
          { header: "Time", render: (t) => `<span class="muted" title="${esc(t.ts)}">${esc(relTime(t.ts))}</span>` },
          { header: "Agent", render: (t) => esc(t.agent) },
          { header: "Kind", render: (t) => esc(t.kind) },
          { header: "Action", render: (t) => `<code>${esc(t.action)}</code>` },
          { header: "Target", render: (t) => `<span class="muted">${esc(t.target.slice(0, 48))}</span>` },
          { header: "Outcome", render: (t) => `<span class="${t.outcome === "failure" ? "sell" : t.outcome === "success" ? "buy" : "muted"}">${esc(t.outcome)}</span>` },
        ],
        rowAttrs: (t) => `data-id="${esc(t.id)}" title="expand"`,
        onRowClick: (t) => {
          this.openId = this.openId === t.id ? null : t.id;
          this.renderBody();
        },
        footerNote: () => (this.exhausted ? `<p class="muted">— end of substrate —</p>` : ""),
      });
      this.vtable.setRows(rows);
      return;
    }
    body.innerHTML = `
      <table class="data-table">
        <thead><tr><th>Time</th><th>Agent</th><th>Kind</th><th>Action</th><th>Target</th><th>Outcome</th></tr></thead>
        <tbody>
          ${rows
            .map(
              (t) => `
            <tr class="row-clickable" data-id="${esc(t.id)}">
              <td class="muted" title="${esc(t.ts)}">${esc(relTime(t.ts))}</td>
              <td>${esc(t.agent)}</td>
              <td>${esc(t.kind)}</td>
              <td><code>${esc(t.action)}</code></td>
              <td class="muted">${esc(t.target.slice(0, 48))}</td>
              <td class="${t.outcome === "failure" ? "sell" : t.outcome === "success" ? "buy" : "muted"}">${esc(t.outcome)}</td>
            </tr>
            ${
              this.openId === t.id
                ? `<tr><td colspan="6"><div class="json-drawer">${esc(prettyTrace(t))}</div></td></tr>`
                : ""
            }
          `,
            )
            .join("")}
        </tbody>
      </table>
      ${this.exhausted ? `<p class="muted">— end of substrate —</p>` : ""}
    `;
    body.querySelectorAll<HTMLTableRowElement>("tr.row-clickable").forEach((tr) =>
      tr.addEventListener("click", () => {
        const id = tr.dataset.id!;
        this.openId = this.openId === id ? null : id;
        this.renderBody();
      }),
    );
    this.vtable = null;
  }
}

function prettyTrace(t: Trace): string {
  let payload: unknown = t.payload;
  try {
    payload = JSON.parse(t.payload);
  } catch {
    // leave as raw string
  }
  return JSON.stringify({ ...t, payload }, null, 2);
}
