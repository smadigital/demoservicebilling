/**
 * Services catalogue view
 */
import { api } from "../api.js?v=7";
import { state } from "../state.js?v=7";
import {
  escapeHtml,
  money,
  rupees,
  heading,
  emptyState,
  setPageTitle,
  notify,
  field,
} from "../utils.js?v=7";
import { openModal, closeModal } from "../components/modal.js?v=7";

export function serviceTable(rows) {
  if (!rows || !rows.length) {
    return emptyState(
      "Your product catalogue is ready",
      "Add your billable products and set default prices and tax rates."
    );
  }

  return `
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Product</th>
            <th>Segment</th>
            <th>Description</th>
            <th>Price</th>
            <th>Tax</th>
            ${state.access.services_manage ? "<th></th>" : ""}
          </tr>
        </thead>
        <tbody>
          ${rows
            .map(
              (service) => `
            <tr>
              <td><strong>${escapeHtml(service.name)}</strong></td>
              <td><span class="status sent">${escapeHtml(service.segment || "Web & App Development")}</span></td>
              <td>${escapeHtml(service.description || "—")}</td>
              <td><strong>${money(service.price_paise)}</strong></td>
              <td>${Number(service.tax_rate)}%</td>
              ${
                state.access.services_manage
                  ? `<td><button class="table-action" data-edit-service="${service.id}"><span>✎</span> Edit</button></td>`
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

export function renderServices() {
  setPageTitle("Products");
  const content = document.querySelector("#page-content");
  if (!content) return;

  const actionBtn = state.access.services_manage
    ? `<button class="button primary" data-action="new-service">＋ Add product</button>`
    : "";

  content.innerHTML = `
    ${heading(
      "YOUR WORK, YOUR WAY",
      "Products",
      "Configure your product catalogue with default pricing and tax percentages.",
      actionBtn
    )}
    <section class="content-card">
      <div class="toolbar">
        <input class="search" id="service-search" type="search" placeholder="Search products…" />
        <span class="stat-caption">${state.services.length} total</span>
      </div>
      <div id="service-table">${serviceTable(state.services)}</div>
    </section>
  `;

  document.querySelector("#service-search")?.addEventListener("input", () => {
    const query = (document.querySelector("#service-search")?.value || "").toLowerCase();
    const filtered = state.services.filter((s) =>
      `${s.name} ${s.segment || ""} ${s.description}`.toLowerCase().includes(query)
    );
    const tableEl = document.querySelector("#service-table");
    if (tableEl) tableEl.innerHTML = serviceTable(filtered);
  });
}

export function openServiceForm(service = null, onSaved = null) {
  const isEdit = !!service;
  const body = `
    <form id="service-form" class="form-grid">
      ${field("Product name", "name", service?.name || "", "text", true)}
      ${field("Segment", "segment", service?.segment || "Web & App Development", "text", true)}
      ${field("Price (AED)", "price", service ? rupees(service.price_paise) : "", "number", true)}
      <div class="field">
        <label for="tax_rate">Default VAT (%)</label>
        <input id="tax_rate" name="tax_rate" type="number" min="0" max="100" step="0.01" value="${
          service?.tax_rate ?? 5
        }" />
      </div>
      <div class="field full">
        <label for="description">Description</label>
        <textarea id="description" name="description">${escapeHtml(service?.description || "")}</textarea>
      </div>
    </form>
  `;

  openModal(
    isEdit ? "Edit product" : "Add a product",
    "Set the product name, base pricing, and default tax rate.",
    body,
    `<button class="button" type="button" data-close>Cancel</button>
     <button class="button primary" type="submit" form="service-form">${isEdit ? "Save changes" : "Add product"}</button>`,
    { backLabel: "Back to Products", onBack: () => renderServices() }
  );

  document.querySelector("#service-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    try {
      await api(isEdit ? `/api/services/${service.id}` : "/api/services", {
        method: isEdit ? "PUT" : "POST",
        body: JSON.stringify(values),
      });
      closeModal();
      notify(isEdit ? "Product updated." : "Product added.");
      if (typeof onSaved === "function") {
        onSaved();
      }
    } catch (error) {
      notify(error.message, true);
    }
  });
}
