// public/app.js — TableTap customer client (v3)
// Handles: scan QR -> menu -> cart -> place order -> pay via dynamic methods -> track.

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
const tableCode = params.get("table");
const socket = typeof io === "function" ? io() : null;

/* ------------------------------------------------------------
   State
   ------------------------------------------------------------ */
let menu = { categories: [], items: [] };
let cart = {};
let activeCategory = "all";
let table = null;
let lastOrder = null;
let addToExisting = false;
let paymentMethods = [];
let statusPollTimer = null;

/* ------------------------------------------------------------
   Persistence
   ------------------------------------------------------------ */
function storageKey() {
  return tableCode ? `tabletap_last_order_${tableCode}` : "tabletap_last_order";
}
function loadStoredOrder() {
  try { return JSON.parse(localStorage.getItem(storageKey()) || "null"); }
  catch { return null; }
}
function saveStoredOrder(o) {
  try {
    if (o) localStorage.setItem(storageKey(), JSON.stringify(o));
    else localStorage.removeItem(storageKey());
  } catch {}
}

/* ------------------------------------------------------------
   Utils
   ------------------------------------------------------------ */
function toast(message, kind = "info") {
  const el = $("#toast");
  if (!el) return;
  el.textContent = message;
  el.dataset.kind = kind;
  el.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove("show"), 2600);
}
function money(n) { return `${Number(n || 0).toFixed(2)} BDT`; }
function escapeHtml(s = "") {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/* ------------------------------------------------------------
   Landing / Browse guard (fix ii)
   ------------------------------------------------------------ */
function enterDirectMenuMode() {
  const hero = $("#hero");
  const portals = $("#portals");
  if (hero) hero.classList.add("hidden");
  if (portals) portals.classList.add("hidden");
  const customer = $("#customer");
  if (customer) customer.classList.remove("hidden");
  window.scrollTo({ top: 0, behavior: "auto" });
}

function setupLandingGuard() {
  const browseBtn = $("#browseMenuBtn");
  if (browseBtn) {
    browseBtn.addEventListener("click", (e) => {
      if (!tableCode) {
        e.preventDefault();
        toast("Please scan a valid Table QR code.", "err");
      } else {
        enterDirectMenuMode();
      }
    });
  }
}

/* ------------------------------------------------------------
   Bootstrap
   ------------------------------------------------------------ */
async function loadCustomer() {
  setupLandingGuard();

  if (!tableCode) return; // Stay on landing page

  // QR flow — go straight into the menu.
  enterDirectMenuMode();

  try {
    const [t, m, p] = await Promise.all([
      fetch(`/api/table/${tableCode}`),
      fetch("/api/menu"),
      fetch("/api/payment-methods")
    ]);
    const td = await t.json().catch(() => ({}));
    const md = await m.json().catch(() => ({}));
    const pd = await p.json().catch(() => ({}));

    if (!t.ok) {
      $("#tableTitle").textContent = td.error || "This table QR code is invalid or inactive.";
      $("#menuGrid").innerHTML = "";
      return;
    }

    table = td.table;
    menu = { categories: md.categories || [], items: md.items || [] };
    paymentMethods = pd.methods || [];
    
    $("#tableTitle").textContent = `Menu · ${table.label}`;

    renderFilters();
    renderMenu();
    renderCart();

    lastOrder = loadStoredOrder();
    if (lastOrder) refreshStatus(true);
    startStatusPolling();
  } catch (e) {
    toast(e.message || "Could not load the menu.", "err");
  }
}

/* ------------------------------------------------------------
   Menu Rendering
   ------------------------------------------------------------ */
function renderFilters() {
  const el = $("#categoryFilters");
  if (!el) return;

  const topLevel = menu.categories.filter((c) => !c.parent_id);
  el.innerHTML =
    `<button class="filter ${activeCategory === "all" ? "active" : ""}" data-cat="all">All items</button>` +
    topLevel.map((c) =>
      `<button class="filter ${String(activeCategory) === String(c.id) ? "active" : ""}" data-cat="${c.id}">${escapeHtml(c.name)}</button>`
    ).join("");

  el.querySelectorAll("button").forEach((b) => {
    b.onclick = () => {
      activeCategory = b.dataset.cat;
      renderFilters();
      renderMenu();
    };
  });
}

function itemsForActiveCategory() {
  if (activeCategory === "all") return menu.items;
  const catId = String(activeCategory);
  const childIds = new Set(menu.categories.filter((c) => String(c.parent_id) === catId).map((c) => String(c.id)));
  return menu.items.filter((i) => String(i.category_id) === catId || childIds.has(String(i.category_id)));
}

function renderMenu() {
  const grid = $("#menuGrid");
  if (!grid) return;

  const items = itemsForActiveCategory();
  grid.innerHTML = items.map((i) => {
    const cat = menu.categories.find((c) => String(c.id) === String(i.category_id));
    const img = i.image_url
      ? `<div class="menu-card__media"><img src="${escapeHtml(i.image_url)}" alt="${escapeHtml(i.name)}" loading="lazy" onerror="this.parentNode.classList.add('menu-card__media--fallback');this.parentNode.innerHTML='✦';"></div>`
      : `<div class="menu-card__media menu-card__media--fallback">✦</div>`;

    return `
      <article class="menu-card">
        ${img}
        <div class="menu-card__body">
          <span class="eyebrow">${escapeHtml((cat && cat.name) || "FROM OUR MENU")}</span>
          <h3>${escapeHtml(i.name)}</h3>
          <p>${escapeHtml(i.description || "Prepared fresh for you.")}</p>
          <div class="price">${money(i.price)}</div>
          <button class="button small" data-add="${i.id}">Add to order +</button>
        </div>
      </article>`;
  }).join("") || `<div class="empty-state"><div class="icon">✦</div><p>No items in this category yet.</p></div>`;

  grid.querySelectorAll("[data-add]").forEach((b) => {
    b.onclick = () => {
      cart[b.dataset.add] = (cart[b.dataset.add] || 0) + 1;
      renderCart();
      toast("Added to your order", "ok");
    };
  });
}

/* ------------------------------------------------------------
   Cart
   ------------------------------------------------------------ */
function cartCount() { return Object.values(cart).reduce((a, b) => a + b, 0); }
function cartTotal() {
  return Object.entries(cart).reduce((sum, [id, qty]) => {
    const item = menu.items.find((x) => String(x.id) === String(id));
    return sum + Number(item?.price || 0) * qty;
  }, 0);
}

function renderCart() {
  const count = cartCount();
  const cartBtn = $("#cartButton");
  const cartCountEl = $("#cartCount");
  if (cartCountEl) cartCountEl.textContent = count;
  if (cartBtn) cartBtn.classList.toggle("hidden", !count);

  const panel = $("#orderPanel");
  if (!panel) return;

  if (!count) {
    panel.classList.add("hidden");
    panel.innerHTML = "";
    return;
  }

  const rows = Object.entries(cart).map(([id, qty]) => {
    const item = menu.items.find((x) => String(x.id) === String(id));
    if (!item) return "";
    return `
      <div class="order-row">
        <div><b>${escapeHtml(item.name)}</b><br><small class="muted">${money(item.price)} each</small></div>
        <div class="inline-actions">
          <button class="qty-btn" data-minus="${id}">−</button>
          <span>${qty}</span>
          <button class="qty-btn" data-plus="${id}">+</button>
        </div>
      </div>`;
  }).join("");

  panel.innerHTML = `
    <button class="order-panel__close" id="orderPanelClose">×</button>
    <h2>Your order</h2>
    ${rows}
    <label>Special instructions <input id="orderNotes" placeholder="Any preferences?"></label>
    <div class="order-row"><b>Estimated total</b><strong class="price">${money(cartTotal())}</strong></div>
    <button id="placeOrder" class="button full">${addToExisting && lastOrder ? "Add to existing order" : "Place order"} <span>↗</span></button>
  `;
  panel.classList.remove("hidden");

  $("#orderPanelClose").onclick = hideOrderPanel;
  panel.querySelectorAll("[data-minus]").forEach((b) => {
    b.onclick = () => { cart[b.dataset.minus]--; if (cart[b.dataset.minus] <= 0) delete cart[b.dataset.minus]; renderCart(); };
  });
  panel.querySelectorAll("[data-plus]").forEach((b) => {
    b.onclick = () => { cart[b.dataset.plus]++; renderCart(); };
  });
  $("#placeOrder").onclick = placeOrder;
}

function hideOrderPanel() {
  const panel = $("#orderPanel");
  if (!panel) return;
  panel.classList.add("hidden");
  panel.innerHTML = "";
}

/* ------------------------------------------------------------
   Order & Payment Flow
   ------------------------------------------------------------ */
async function placeOrder() {
  if (!tableCode) return toast("Please scan a table QR code first.", "err");
  const items = Object.entries(cart).map(([id, quantity]) => ({ id: Number(id), quantity }));
  if (!items.length) return toast("Your cart is empty.", "err");

  const adding = addToExisting && lastOrder;
  const endpoint = adding ? `/api/orders/${lastOrder.id}/add-items` : "/api/orders";
  const btn = $("#placeOrder");
  if (btn) { btn.disabled = true; btn.textContent = "Processing…"; }

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tableCode, items, notes: $("#orderNotes")?.value || "" })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      toast(data.error || "Could not place order.", "err");
      if (btn) { btn.disabled = false; btn.innerHTML = `Place order <span>↗</span>`; }
      return;
    }

    addToExisting = false;
    if (data.order) {
      lastOrder = { ...(lastOrder || {}), ...data.order };
      if (!lastOrder.id) lastOrder.id = data.order.id;
      saveStoredOrder(lastOrder);
    }

    cart = {};
    hideOrderPanel();
    renderCart();
    updateStatusBar();
    startStatusPolling();
    refreshStatus();
    
    // Show payment instructions
    showPaymentPanel(adding);
    
  } catch (e) {
    toast(e.message || "Network error.", "err");
    if (btn) { btn.disabled = false; btn.innerHTML = `Place order <span>↗</span>`; }
  }
}

function showPaymentPanel(isAdd) {
  const panel = $("#orderPanel");
  if (!panel) return;

  const code = lastOrder?.order_code || "your order";
  const total = lastOrder?.subtotal || 0;

  const methodOptions = paymentMethods.map(m => 
    `<option value="${m.id}">${escapeHtml(m.name)} - ${escapeHtml(m.account_number)}</option>`
  ).join("");

  panel.innerHTML = `
    <button class="order-panel__close" id="orderPanelClose">×</button>
    <h2>${isAdd ? "Order updated" : "Order placed"} ✓</h2>
    <p>Your order <b>${escapeHtml(code)}</b> is sent to the kitchen.</p>
    
    <div style="background:var(--surface-2);padding:1rem;border-radius:var(--r-md);margin:1rem 0;">
      <h3 style="margin-bottom:0.5rem;color:var(--orange);">Pay via Mobile Banking</h3>
      <p class="muted" style="font-size:0.85rem;margin-bottom:1rem;">
        Send <b>${money(total)}</b> to one of the numbers below, then submit the details here.
      </p>
      <form id="paymentForm" class="stack">
        <label>Select Method & Number
          <select id="payMethodId" required>
            <option value="">-- Choose --</option>
            ${methodOptions}
          </select>
        </label>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.75rem;">
          <label>Amount Sent (BDT)<input id="paySent" type="number" step="0.01" required placeholder="${total}"></label>
          <label>Your Mobile No.<input id="paySender" type="text" required placeholder="017XXXXXXXX"></label>
        </div>
        <label>Transaction ID<input id="payTxnId" type="text" required placeholder="e.g. 9F3A2B1C"></label>
        <button type="submit" class="button full">Submit Payment Proof</button>
      </form>
    </div>
    
    <div class="inline-actions" style="margin-top:1rem;">
      <button id="addMore" class="button small ghost">Add more items</button>
    </div>
  `;
  panel.classList.remove("hidden");

  $("#orderPanelClose").onclick = hideOrderPanel;
  $("#addMore").onclick = () => {
    addToExisting = true;
    hideOrderPanel();
    $("#menuGrid")?.scrollIntoView({ behavior: "smooth" });
    toast("Choose more items, then place your order.");
  };

  $("#paymentForm").onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector("button[type='submit']");
    btn.disabled = true;
    btn.textContent = "Submitting…";
    
    try {
      const res = await fetch("/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          order_id: lastOrder.id,
          payment_method_id: $("#payMethodId").value,
          amount: total,
          sent_amount: $("#paySent").value,
          sender_number: $("#paySender").value,
          transaction_id: $("#payTxnId").value
        })
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Failed to submit.");
      
      toast("Payment proof submitted! Waiting for admin approval.", "ok");
      hideOrderPanel();
      refreshStatus(); // Trigger a status refresh to show pending payment
    } catch (err) {
      toast(err.message, "err");
      btn.disabled = false;
      btn.textContent = "Submit Payment Proof";
    }
  };
}

/* ------------------------------------------------------------
   Live status bar & tracking
   ------------------------------------------------------------ */
const STATUS_STEPS = ["pending", "preparing", "ready", "served"];
const STATUS_COPY = {
  pending:   { icon: "⏳", title: "Order received",      sub: "We're sending it to the kitchen." },
  preparing: { icon: "🔥", title: "Being prepared",      sub: "The kitchen is cooking your food." },
  ready:     { icon: "🛎", title: "Ready to serve",      sub: "Almost at your table!" },
  served:    { icon: "✓", title: "Served — enjoy!",      sub: "Your order has been served." },
  cancelled: { icon: "✕", title: "Order cancelled",      sub: "This order was cancelled." }
};

function updateStatusBar() {
  const bar = $("#statusBar");
  if (!bar) return;

  if (!lastOrder || !lastOrder.status) {
    bar.classList.add("hidden");
    bar.innerHTML = "";
    return;
  }

  const st = lastOrder.status;
  const copy = STATUS_COPY[st] || STATUS_COPY.pending;
  const dotIndex = STATUS_STEPS.indexOf(st);
  
  // Payment status indicator
  let payBadge = "";
  if (lastOrder.transaction) {
    const ts = lastOrder.transaction.status;
    if (ts === 'pending') payBadge = `<span class="status pending" style="margin-left:0.5rem;">Payment Review</span>`;
    else if (ts === 'paid') payBadge = `<span class="status paid" style="margin-left:0.5rem;">Paid</span>`;
    else if (ts === 'rejected') payBadge = `<span class="status cancelled" style="margin-left:0.5rem;" title="${escapeHtml(lastOrder.transaction.admin_feedback || '')}">Payment Rejected</span>`;
  }

  bar.innerHTML = `
    <span class="status-bar__icon">${copy.icon}</span>
    <span class="status-bar__text">
      <strong>${escapeHtml(copy.title)} · ${escapeHtml(lastOrder.order_code || "")} ${payBadge}</strong>
      <small>${escapeHtml(copy.sub)}</small>
    </span>
    <span class="status-bar__track" aria-hidden="true">
      ${STATUS_STEPS.map((s, i) => {
        const cls = st === "cancelled" ? "status-bar__dot" : i < dotIndex ? "status-bar__dot done" : i === dotIndex ? "status-bar__dot current" : "status-bar__dot";
        return `<span class="${cls}"></span>`;
      }).join("")}
    </span>
  `;
  bar.classList.remove("hidden");
}

async function refreshStatus(silent = false) {
  if (!tableCode) return;
  try {
    const query = lastOrder?.id ? `?tableCode=${encodeURIComponent(tableCode)}&id=${lastOrder.id}` : `?tableCode=${encodeURIComponent(tableCode)}`;
    const r = await fetch(`/api/orders/status${query}`);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return;

    if (d.order) {
      lastOrder = { ...(lastOrder || {}), ...d.order };
      lastOrder.transaction = d.transaction;
      saveStoredOrder(lastOrder);
      updateStatusBar();

      if (["served", "cancelled"].includes(d.order.status)) {
        stopStatusPolling();
        if (d.order.status === "cancelled") { lastOrder = null; saveStoredOrder(null); }
      }
    } else {
      lastOrder = null;
      saveStoredOrder(null);
      updateStatusBar();
    }
  } catch (e) {
    if (!silent) console.warn("[status]", e.message);
  }
}

function startStatusPolling() {
  if (statusPollTimer || !tableCode) return;
  statusPollTimer = setInterval(() => refreshStatus(true), 4000);
}
function stopStatusPolling() {
  if (statusPollTimer) { clearInterval(statusPollTimer); statusPollTimer = null; }
}

/* ------------------------------------------------------------
   Socket & Init
   ------------------------------------------------------------ */
if (socket) {
  socket.on("order-status", (payload) => {
    if (!payload) return;
    if (lastOrder && Number(payload.id) === Number(lastOrder.id)) {
      lastOrder.status = payload.status;
      saveStoredOrder(lastOrder);
      updateStatusBar();
      if (["served", "cancelled"].includes(payload.status)) stopStatusPolling();
    } else if (!lastOrder) {
      refreshStatus(true);
    }
  });
  socket.on("new-order", () => { if (!lastOrder) refreshStatus(true); });
  socket.on("transaction-updated", () => { refreshStatus(true); });
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) stopStatusPolling();
  else if (tableCode) { startStatusPolling(); refreshStatus(true); }
});

loadCustomer().catch((e) => toast(e.message || "Something went wrong.", "err"));