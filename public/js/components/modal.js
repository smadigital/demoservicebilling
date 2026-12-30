/**
 * Inline Subpage View Controller (replaces modal popups with full-page views + top Back button)
 */

let currentBackHandler = null;

export function openModal(title, subtitle, body, footer = "", options = {}) {
  const content = document.querySelector("#page-content");
  if (!content) return;

  const backLabel = options.backLabel || "Back";
  currentBackHandler = typeof options.onBack === "function" ? options.onBack : null;

  content.innerHTML = `
    <div class="subpage-shell">
      <div class="subpage-topbar">
        <button class="button subpage-back-btn" type="button" data-close>
          <span>←</span> ${backLabel}
        </button>
        <div class="subpage-actions">${footer}</div>
      </div>
      <div class="page-heading subpage-heading">
        <div>
          <h1>${title}</h1>
          ${subtitle ? `<p class="subtitle">${subtitle}</p>` : ""}
        </div>
      </div>
      <section class="content-card subpage-card">
        ${body}
      </section>
    </div>
  `;

  window.scrollTo({ top: 0, behavior: "instant" });
}

export function setBackHandler(handler) {
  currentBackHandler = typeof handler === "function" ? handler : null;
}

export function closeModal() {
  if (typeof currentBackHandler === "function") {
    const fn = currentBackHandler;
    currentBackHandler = null;
    fn();
  }
}

export function getDialog() {
  return document.querySelector("#page-content");
}
