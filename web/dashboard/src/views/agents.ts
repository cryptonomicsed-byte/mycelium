// Agents (#/agents) -- who actually writes to the substrate: GROUP BY
// agent over the trace table (GET /api/agents), with health badges. An
// agent is "active" if its last trace is <10min old, "stale" under an
// hour, "dead" past that -- heuristic thresholds, but they make the
// multi-agent reality (Hermes, council, wallet_intel, cron, this very
// dashboard) legible at a glance. Click-through jumps to the Trace
// Explorer pre-filtered to that agent via its deep-link support.
//
// Phase 2 Part 0 migration: data flows through the store's shared
// resource cache ("agents" key) instead of a private fetch timer, so the
// command palette and this view share one request/TTL, and the three
// UI states come from the shared stateHtml helper.
import { MyceliumElement, esc, relTime } from "../components/base.js";
import { stateHtml } from "../components/ui.js";
import { store } from "../store.js";
import { api } from "../api.js";
import { downloadCSV, downloadJSON } from "../export.js";
import type { AgentStat } from "../types.js";

const STALE_MS = 10 * 60 * 1000;
const DEAD_MS = 60 * 60 * 1000;
const AGENTS_KEY = "agents";

export class AgentsView extends MyceliumElement {
  protected render() {
    this.innerHTML = `
      <div class="view-header">
        <h2>Agents</h2>
        <span class="sub">who writes to the substrate</span>
        <div class="view-filters">
          <button class="secondary" data-act="refresh">↻</button>
          <button class="secondary" data-act="export-csv">⤓ CSV</button>
          <button class="secondary" data-act="export-json">⤓ JSON</button>
        </div>
      </div>
      <div data-el="body"></div>
    `;
    this.querySelector('[data-act="refresh"]')!.addEventListener("click", () => {
      store.invalidateResource(AGENTS_KEY);
      this.load();
    });
    this.querySelector('[data-act="export-csv"]')!.addEventListener("click", () =>
      downloadCSV((store.select<{ agents: AgentStat[] }>(AGENTS_KEY)?.agents ?? []) as unknown as Record<string, unknown>[], "agents"),
    );
    this.querySelector('[data-act="export-json"]')!.addEventListener("click", () =>
      downloadJSON(store.select<{ agents: AgentStat[] }>(AGENTS_KEY)?.agents ?? [], "agents"),
    );
  }

  protected mount() {
    // Re-render on every store notification (resource fetches notify);
    // the 30s poll only keeps the health badges' relative ages honest
    // between fetches, so it re-renders without refetching.
    this.load();
    const unsub = store.subscribe(() => this.renderBody());
    this.onDisconnect(unsub);
    const t = setInterval(() => this.renderBody(), 30_000);
    this.onDisconnect(() => clearInterval(t));
  }

  private load() {
    // TTL 20s: matches the old 30s poll cadence but dedupes concurrent
    // opens (palette + view) into one request.
    store.resource(AGENTS_KEY, () => api.agents(), { ttlMs: 20_000 }).catch(() => {
      // Error state lands in the cache entry; renderBody reads it.
    });
  }

  private renderBody() {
    const body = this.querySelector<HTMLElement>('[data-el="body"]');
    if (!body) return;
    const entry = store.resourceState<{ agents: AgentStat[] }>(AGENTS_KEY);
    const agents = entry?.data?.agents ?? [];
    const state = stateHtml(
      entry?.loading ?? true,
      entry?.error ?? "",
      agents.length,
      "Nothing has written to the substrate yet.",
      "Failed to load agents",
    );
    if (state) {
      body.innerHTML = state;
      return;
    }
    const now = Date.now();
    body.innerHTML = `
      <table class="data-table">
        <thead><tr><th>Agent</th><th>Health</th><th>Traces</th><th>Last active</th><th>Error rate</th><th>Kinds</th></tr></thead>
        <tbody>
          ${agents
            .map((a) => {
              const age = now - Date.parse(a.last_seen);
              const health =
                age < STALE_MS
                  ? `<span class="badge badge--skill">active</span>`
                  : age < DEAD_MS
                    ? `<span class="badge badge--alert">stale</span>`
                    : `<span class="badge badge--config_fix">dead</span>`;
              const kinds = Object.entries(a.kinds)
                .sort((x, y) => y[1] - x[1])
                .map(([k, n]) => `<span class="vote">${esc(k)}:${n}</span>`)
                .join(" ");
              return `<tr class="row-clickable" data-agent="${esc(a.name)}" title="open in Trace Explorer">
                <td><b>${esc(a.name)}</b></td>
                <td>${health}</td>
                <td>${a.trace_count}</td>
                <td class="muted" title="${esc(a.last_seen)}">${esc(relTime(a.last_seen))}</td>
                <td class="${a.error_rate > 0.3 ? "sell" : "muted"}">${(a.error_rate * 100).toFixed(0)}%</td>
                <td>${kinds}</td>
              </tr>`;
            })
            .join("")}
        </tbody>
      </table>`;
    body.querySelectorAll<HTMLTableRowElement>("tr.row-clickable").forEach((tr) =>
      tr.addEventListener("click", () => {
        location.hash = `#/traces?agent=${encodeURIComponent(tr.dataset.agent!)}`;
      }),
    );
  }
}
