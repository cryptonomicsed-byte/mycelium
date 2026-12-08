// Cmd/Ctrl+K command palette (work package Phase 2 Part 0 #7). One input,
// fuzzy-filtered over every route plus the agents that have written
// traces (deep-linking into a pre-filtered Trace Explorer). Keyboard-only
// operation: arrows move, Enter navigates, Escape closes; clicking works
// too. The palette mounts once in main.ts and owns its global shortcut.
import { MyceliumElement, esc } from "./base.js";
import { ROUTES } from "../router.js";
import { store } from "../store.js";
import { api } from "../api.js";
import type { AgentStat } from "../types.js";

interface PaletteItem {
  label: string;
  hint: string;
  navigate: () => void;
}

/** Simple subsequence match with a contiguity bonus — good enough to find
 * "findings" by typing "find" or "fbd", without pulling in a fuzzy lib. */
function score(query: string, text: string): number {
  if (!query) return 1;
  const t = text.toLowerCase();
  let ti = 0;
  let run = 0;
  let best = 0;
  for (const ch of query) {
    const idx = t.indexOf(ch, ti);
    if (idx < 0) return 0;
    run = idx === ti ? run + 1 : 1;
    best = Math.max(best, run);
    ti = idx + 1;
  }
  return best; // longest contiguous run; >0 means it matched
}

export class CommandPalette extends MyceliumElement {
  private items: PaletteItem[] = [];
  private filtered: PaletteItem[] = [];
  private selected = 0;
  private open = false;
  private agentsLoaded = false;

  private onKeydown = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      this.toggle();
      return;
    }
    if (!this.open) return;
    if (e.key === "Escape") {
      this.close();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      this.selected = Math.min(this.filtered.length - 1, this.selected + 1);
      this.renderList();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      this.selected = Math.max(0, this.selected - 1);
      this.renderList();
    } else if (e.key === "Enter") {
      e.preventDefault();
      const item = this.filtered[this.selected];
      if (item) {
        this.close();
        item.navigate();
      }
    }
  };

  connectedCallback() {
    window.addEventListener("keydown", this.onKeydown);
    this.onDisconnect(() => window.removeEventListener("keydown", this.onKeydown));
    this.render();
    this.mount();
  }

  protected render() {
    this.innerHTML = `
      <div class="cmdk-overlay" data-el="overlay" hidden>
        <div class="cmdk" role="dialog" aria-label="Command palette">
          <input type="text" class="cmdk-input" data-el="input"
                 placeholder="Go to… (view or agent)" autocomplete="off" />
          <div class="cmdk-list" data-el="list"></div>
        </div>
      </div>
    `;
    const overlay = this.querySelector<HTMLElement>('[data-el="overlay"]')!;
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) this.close();
    });
    this.querySelector<HTMLInputElement>('[data-el="input"]')!.addEventListener("input", (e) => {
      this.query = (e.target as HTMLInputElement).value;
      this.selected = 0;
      this.renderList();
    });
  }

  private query = "";

  protected mount() {
    // Agents load lazily on first open — the palette must not add startup
    // requests, and the agent list is only useful once the gateway is up.
    this.onDisconnect(
      store.subscribe(() => {
        if (this.open && !this.agentsLoaded) this.loadAgents();
      }),
    );
  }

  private async loadAgents() {
    this.agentsLoaded = true;
    try {
      const res = await store.resource<{ agents: AgentStat[] }>("agents", () => api.agents());
      this.buildItems(res.agents);
      if (this.open) this.renderList();
    } catch {
      // Palette still works route-only without the agent list.
      this.buildItems([]);
    }
  }

  private buildItems(agents: AgentStat[]) {
    this.items = [
      ...ROUTES.map((r) => ({
        label: r.label,
        hint: "view",
        navigate: () => {
          location.hash = r.path;
        },
      })),
      ...agents.map((a) => ({
        label: a.name,
        hint: `${a.trace_count} traces — open in Trace Explorer`,
        navigate: () => {
          location.hash = `#/traces?agent=${encodeURIComponent(a.name)}`;
        },
      })),
    ];
  }

  private toggle() {
    this.open ? this.close() : this.show();
  }

  private show() {
    this.open = true;
    this.querySelector<HTMLElement>('[data-el="overlay"]')!.hidden = false;
    if (!this.agentsLoaded) this.loadAgents();
    else this.buildItems(store.select<{ agents: AgentStat[] }>("agents")?.agents ?? []);
    this.query = "";
    const input = this.querySelector<HTMLInputElement>('[data-el="input"]')!;
    input.value = "";
    this.selected = 0;
    this.renderList();
    input.focus();
  }

  private close() {
    this.open = false;
    this.querySelector<HTMLElement>('[data-el="overlay"]')!.hidden = true;
  }

  private renderList() {
    const list = this.querySelector<HTMLElement>('[data-el="list"]');
    if (!list) return;
    this.filtered = this.items
      .map((item) => ({ item, s: Math.max(score(this.query, item.label), score(this.query, item.hint) / 2) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 12)
      .map((x) => x.item);
    if (this.query && !this.filtered.length) {
      list.innerHTML = `<div class="cmdk-empty">No match for “${esc(this.query)}”</div>`;
      return;
    }
    list.innerHTML = this.filtered
      .map(
        (item, i) => `
        <div class="cmdk-item ${i === this.selected ? "selected" : ""}" data-i="${i}">
          <b>${esc(item.label)}</b>
          <span class="muted">${esc(item.hint)}</span>
        </div>`,
      )
      .join("");
    list.querySelectorAll<HTMLElement>(".cmdk-item").forEach((el) => {
      el.addEventListener("click", () => {
        const item = this.filtered[Number(el.dataset.i)];
        if (item) {
          this.close();
          item.navigate();
        }
      });
    });
    list.querySelector(".cmdk-item.selected")?.scrollIntoView({ block: "nearest" });
  }
}
