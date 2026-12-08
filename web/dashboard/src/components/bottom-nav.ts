// Mobile bottom navigation (work package Phase 2 Part 0 #8). On phones
// the 15-route nav surface is unreachable without horizontal scrolling;
// the five highest-traffic views get a fixed bottom bar (hidden on
// >=769px viewports, where the full header nav is visible). Listens to
// hashchange itself so the active pill stays honest without any wiring
// in main.ts beyond appending the element.
import { MyceliumElement, esc } from "./base.js";

const NAV_ROUTES = [
  { path: "/live", label: "Live" },
  { path: "/traces", label: "Traces" },
  { path: "/findings", label: "Findings" },
  { path: "/alerts", label: "Alerts" },
  { path: "/agents", label: "Agents" },
];

export class BottomNav extends MyceliumElement {
  private onHash = () => this.render();

  connectedCallback() {
    window.addEventListener("hashchange", this.onHash);
    this.render();
  }

  disconnectedCallback() {
    window.removeEventListener("hashchange", this.onHash);
  }

  protected render() {
    const current = (location.hash.replace(/^#/, "").split("?")[0]) || "/live";
    this.innerHTML = `
      <nav class="bottom-nav" aria-label="Primary">
        ${NAV_ROUTES.map(
          (r) => `
          <a class="bottom-nav-item ${current === r.path ? "active" : ""}"
             href="#${esc(r.path)}" data-path="${esc(r.path)}">${esc(r.label)}</a>
        `,
        ).join("")}
      </nav>
    `;
  }
}
