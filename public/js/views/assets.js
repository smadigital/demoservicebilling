/**
 * Client Assets & Digital Portfolio view
 */
import { api } from "../api.js?v=5";
import { state } from "../state.js?v=5";
import {
  escapeHtml,
  money,
  rupees,
  dateFormat,
  statusPill,
  heading,
  emptyState,
  setPageTitle,
  notify,
  field,
  today,
} from "../utils.js?v=5";
import { openModal, closeModal } from "../components/modal.js?v=5";

const ASSET_SEGMENTS = [
  "Web Application",
  "Cloud Infrastructure",
  "Mobile Application",
  "Security & API",
  "Design & Brand",
  "Managed Retainer",
];

let assetCache = [];

export function assetTable(rows, isClient = false) {
  if (!rows || !rows.length) {
    return emptyState(
      "No assets found",
      isClient
        ? "Your active digital assets and valuations will appear here."
        : "Add a client asset to track portfolio value and renewals."
    );
  }

  return `
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Asset Name</th>
            ${!isClient ? "<th>Client</th>" : ""}
            <th>Segment</th>
            <th>Asset Value</th>
            <th>Annual Maint.</th>
            <th>Status</th>
            <th>Renewal</th>
            ${state.access.assets_manage ? "<th></th>" : ""}
          </tr>
        </thead>
        <tbody>
          ${rows
            .map(
              (asset) => `
            <tr>
              <td>
                <strong>${escapeHtml(asset.name)}</strong>
                ${asset.notes ? `<div class="muted-note">${escapeHtml(asset.notes)}</div>` : ""}
              </td>
              ${!isClient ? `<td>${escapeHtml(asset.customer_name || "—")}</td>` : ""}
              <td><span class="status sent">${escapeHtml(asset.segment)}</span></td>
              <td><strong>${money(asset.asset_value_paise)}</strong></td>
              <td>${money(asset.annual_maintenance_paise)}</td>
              <td>${statusPill(asset.status)}</td>
              <td>${dateFormat(asset.renewal_date)}</td>
              ${
                state.access.assets_manage
                  ? `<td>
                      <button class="table-action" data-edit-asset="${asset.id}"><span>✎</span> Edit</button>
                      ${
                        state.authenticatedUser?.role === "admin"
                          ? ` <button class="table-action danger" data-delete-asset="${asset.id}" data-asset-name="${escapeHtml(asset.name)}"><span>✕</span></button>`
                          : ""
                      }
                    </td>`
                  : ""
              }
            </tr>`
            )
            .join("")}
        </tbody>
      </table>
    </div>
  `;
}

export async function renderAssets() {
  const isClient = state.authenticatedUser?.role === "client";
  setPageTitle(isClient ? "My Assets" : "Client Assets");
  const content = document.querySelector("#page-content");
  if (!content) return;

  assetCache = await api("/api/assets");

  const totalValue = assetCache.reduce((s, a) => s + (a.asset_value_paise || 0), 0);
  const totalMaint = assetCache.reduce((s, a) => s + (a.annual_maintenance_paise || 0), 0);
  const activeCount = assetCache.filter((a) => a.status === "active").length;
  const segments = [...new Set(assetCache.map((a) => a.segment).filter(Boolean))];

  const actionBtn = state.access.assets_manage
    ? `<button class="button primary" data-action="new-asset">＋ Add asset</button>`
    : "";

  content.innerHTML = `
    ${heading(
      isClient ? "ASSET PORTFOLIO" : "CLIENT ASSET LEDGER",
      isClient ? "My Assets & Valuations" : "Client Assets",
      isClient
        ? "Track your total digital & infrastructure asset values, maintenance schedules, and renewals."
        : "Manage deployed client assets, valuations, and annual maintenance across segments.",
      actionBtn
    )}

    <div class="stats-grid">
      <article class="stat-card">
        <div class="stat-top">
          <span>Total Assets Value</span>
          <span class="stat-icon">◈</span>
        </div>
        <p class="stat-value">${money(totalValue)}</p>
        <p class="stat-caption">Combined portfolio valuation</p>
      </article>
      <article class="stat-card">
        <div class="stat-top">
          <span>Annual Maintenance</span>
          <span class="stat-icon">₹</span>
        </div>
        <p class="stat-value">${money(totalMaint)}</p>
        <p class="stat-caption">Yearly support & SLA value</p>
      </article>
      <article class="stat-card">
        <div class="stat-top">
          <span>Active Assets</span>
          <span class="stat-icon">✓</span>
        </div>
        <p class="stat-value">${activeCount} / ${assetCache.length}</p>
        <p class="stat-caption">Operational systems & retainers</p>
      </article>
      <article class="stat-card">
        <div class="stat-top">
          <span>Asset Segments</span>
          <span class="stat-icon">◫</span>
        </div>
        <p class="stat-value">${segments.length}</p>
        <p class="stat-caption">Active technology categories</p>
      </article>
    </div>

    <section class="content-card">
      <div class="toolbar">
        <input class="search" id="asset-search" type="search" placeholder="Search assets by name or notes…" />
        <select id="asset-segment-filter" style="max-width:220px;">
          <option value="">All segments</option>
          ${segments.map((seg) => `<option value="${escapeHtml(seg)}">${escapeHtml(seg)}</option>`).join("")}
        </select>
        ${
          !isClient && state.customers.length
            ? `<select id="asset-customer-filter" style="max-width:240px;">
                <option value="">All clients</option>
                ${state.customers.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join("")}
              </select>`
            : ""
        }
        <span class="stat-caption" id="asset-count-label">${assetCache.length} total</span>
      </div>
      <div id="asset-table">${assetTable(assetCache, isClient)}</div>
    </section>
  `;

  const applyFilters = () => {
    const q = (document.querySelector("#asset-search")?.value || "").toLowerCase();
    const seg = document.querySelector("#asset-segment-filter")?.value || "";
    const custId = document.querySelector("#asset-customer-filter")?.value || "";
    const filtered = assetCache.filter((a) => {
      const matchesQ = `${a.name} ${a.segment} ${a.customer_name || ""} ${a.notes || ""}`
        .toLowerCase()
        .includes(q);
      const matchesSeg = !seg || a.segment === seg;
      const matchesCust = !custId || String(a.customer_id) === custId;
      return matchesQ && matchesSeg && matchesCust;
    });
    const tableEl = document.querySelector("#asset-table");
    const countEl = document.querySelector("#asset-count-label");
    if (tableEl) tableEl.innerHTML = assetTable(filtered, isClient);
    if (countEl) countEl.textContent = `${filtered.length} shown`;
  };

  document.querySelector("#asset-search")?.addEventListener("input", applyFilters);
  document.querySelector("#asset-segment-filter")?.addEventListener("change", applyFilters);
  document.querySelector("#asset-customer-filter")?.addEventListener("change", applyFilters);
}

export function getAssetById(id) {
  return assetCache.find((a) => a.id === Number(id));
}

export function openAssetForm(asset = null, onSaved = null) {
  const isEdit = !!asset;
  const body = `
    <form id="asset-form" class="form-grid">
      <div class="field">
        <label for="asset-customer">Client</label>
        <select id="asset-customer" name="customer_id" required>
          <option value="">Select client</option>
          ${state.customers
            .map(
              (c) =>
                `<option value="${c.id}" ${asset?.customer_id === c.id ? "selected" : ""}>${escapeHtml(c.name)}</option>`
            )
            .join("")}
        </select>
      </div>
      <div class="field">
        <label for="asset-segment">Segment</label>
        <select id="asset-segment" name="segment" required>
          ${ASSET_SEGMENTS.map(
            (seg) => `<option value="${escapeHtml(seg)}" ${asset?.segment === seg ? "selected" : ""}>${escapeHtml(seg)}</option>`
          ).join("")}
        </select>
      </div>
      ${field("Asset name", "name", asset?.name || "", "text", true, true)}
      <div class="field">
        <label for="asset_value">Asset value (INR)</label>
        <input id="asset_value" name="asset_value" type="number" min="0" step="0.01" value="${
          asset ? rupees(asset.asset_value_paise) : ""
        }" required />
      </div>
      <div class="field">
        <label for="annual_maintenance">Annual maintenance (INR)</label>
        <input id="annual_maintenance" name="annual_maintenance" type="number" min="0" step="0.01" value="${
          asset ? rupees(asset.annual_maintenance_paise) : "0"
        }" />
      </div>
      <div class="field">
        <label for="asset-status">Status</label>
        <select id="asset-status" name="status">
          <option value="active" ${asset?.status === "active" ? "selected" : ""}>Active</option>
          <option value="maintenance" ${asset?.status === "maintenance" ? "selected" : ""}>Maintenance</option>
          <option value="archived" ${asset?.status === "archived" ? "selected" : ""}>Archived</option>
        </select>
      </div>
      ${field("Acquired date", "acquired_date", asset?.acquired_date || today(), "date")}
      ${field("Renewal date", "renewal_date", asset?.renewal_date || "", "date")}
      ${field("Notes", "notes", asset?.notes || "", "textarea", false, true)}
    </form>
  `;

  openModal(
    isEdit ? "Edit client asset" : "Add client asset",
    "Track deployed systems, valuations, and renewal dates.",
    body,
    `<button class="button" type="button" data-close>Cancel</button>
     <button class="button primary" type="submit" form="asset-form">${isEdit ? "Save changes" : "Add asset"}</button>`,
    { backLabel: "Back to Assets", onBack: () => renderAssets() }
  );

  document.querySelector("#asset-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    try {
      await api(isEdit ? `/api/assets/${asset.id}` : "/api/assets", {
        method: isEdit ? "PUT" : "POST",
        body: JSON.stringify(values),
      });
      closeModal();
      notify(isEdit ? "Asset updated." : "Asset added.");
      if (typeof onSaved === "function") await onSaved();
    } catch (error) {
      notify(error.message, true);
    }
  });
}
