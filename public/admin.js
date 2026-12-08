// public/admin.js — TableTap admin (v3)
// Adds Payment Methods CRUD + full Transaction review flow.

const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);

let currentTab = "overview";
const cache = { cats: [], items: [], tables: [], orders: [], txs: [], methods: [] };

const money = (n) => `${Number(n || 0).toFixed(2)} BDT`;
function esc(s = "") { return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function toast(message, kind = "info") {
  const el = $("#adminToast");
  if (!el) return;
  el.textContent = message;
  el.dataset.kind = kind;
  el.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove("show"), 2600);
}
function fmtDate(d) {
  try { return new Date(d).toLocaleString(undefined, { month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" }); } catch { return ""; }
}

async function api(url, options = {}) {
  const r = await fetch(url, { headers: { "Content-Type": "application/json" }, ...options });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401) { location.href = "/login.html?role=admin"; throw new Error("Please sign in again."); }
  if (!r.ok) throw new Error(d.error || "Request failed");
  return d;
}

async function init() {
  const me = await api("/api/me");
  if (me.user?.role !== "admin") return location.href = "/login.html?role=admin";
  $("#staffName").textContent = me.user.name;

  $$("[data-tab]").forEach((b) => b.onclick = () => showTab(b.dataset.tab));
  $("#logout").onclick = async () => { await fetch("/api/logout", { method: "POST" }); location.href = "/"; };

  if (typeof io === "function") {
    const socket = io();
    socket.on("new-transaction", () => { if (currentTab === "transactions" || currentTab === "overview") showTab(currentTab); });
    socket.on("order-status", () => { if (currentTab === "orders" || currentTab === "overview") showTab(currentTab); });
    socket.on("new-order", () => { if (currentTab === "orders" || currentTab === "overview") showTab(currentTab); });
  }

  showTab("overview");
}

async function showTab(tab) {
  currentTab = tab;
  $$(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  if (tab === "overview") return overview();
  if (tab === "menu") return menuPage();
  if (tab === "tables") return tablesPage();
  if (tab === "orders") return ordersPage();
  if (tab === "transactions") return transactionsPage();
  if (tab === "payment-methods") return paymentMethodsPage();
}

/* ---------- Overview ---------- */
async function overview() {
  const d = await api("/api/admin/summary");
  const maxRev = Math.max(1, ...d.daily.map((x) => Number(x.revenue)));
  $("#dashPanel").innerHTML = `
    <span class="eyebrow">RESTAURANT OVERVIEW</span>
    <h1>Good day, admin.</h1>
    <div class="stats-grid">
      <div class="stat-card"><small>Today's orders</small><strong>${d.today.orders}</strong></div>
      <div class="stat-card"><small>Today's revenue (Paid)</small><strong>${money(d.today.revenue)}</strong></div>
      <div class="stat-card"><small>Pending orders</small><strong>${d.today.pending}</strong></div>
    </div>
    <div class="panel-card">
      <h3>Revenue · Last 7 days</h3>
      <div class="chart">
        ${d.daily.map((x) => `
          <div class="bar-col" title="${money(x.revenue)}">
            <strong>${money(x.revenue)}</strong>
            <div class="bar" style="height:${Math.max(6, (Number(x.revenue) / maxRev) * 170)}px"></div>
            <small>${x.day}</small>
          </div>`).join("")}
      </div>
    </div>
    <div class="panel-card">
      <h3>Download sales report</h3>
      <a class="button" href="/api/admin/report.pdf">Download PDF report <span>↗</span></a>
    </div>`;
}

/* ---------- Menu & Categories ---------- */
async function menuPage() {
  const [cats, items] = await Promise.all([api("/api/admin/categories"), api("/api/admin/items")]);
  cache.cats = cats.categories || [];
  cache.items = items.items || [];
  const topLevel = cache.cats.filter((c) => !c.parent_id);
  const parentOptions = topLevel.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("");

  $("#dashPanel").innerHTML = `
    <span class="eyebrow">CATALOG MANAGEMENT</span>
    <h1>Menu & categories</h1>
    <div class="panel-card">
      <h3>Add category / subcategory</h3>
      <form id="catForm" class="form-grid">
        <label>Name<input name="name" required></label>
        <label>Parent category<select name="parent_id"><option value="">Top-level category</option>${parentOptions}</select></label>
        <button class="button" type="submit">Create category</button>
      </form>
    </div>
    <div class="panel-card">
      <h3>Add menu item</h3>
      <form id="itemForm" class="form-grid">
        <label>Item name<input name="name" required></label>
        <label>Price (BDT)<input name="price" type="number" min="0" step=".01" required></label>
        <label>Category<select name="category_id"><option value="">No category</option>${cache.cats.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("")}</select></label>
        <label>Image URL<input name="image_url" placeholder="https://..."></label>
        <label class="span-two">Description<input name="description"></label>
        <button class="button" type="submit">Add item</button>
      </form>
    </div>
    <div class="panel-card">
      <h3>Current menu items (${cache.items.length})</h3>
      <table class="table-list">
        <thead><tr><th>Item</th><th>Category</th><th>Price</th><th>Availability</th><th>Actions</th></tr></thead>
        <tbody>${cache.items.map((i) => `
          <tr>
            <td data-label="Item"><div class="inline-actions" style="gap:0.6rem;">${i.image_url ? `<img src="${esc(i.image_url)}" width="36" height="36" style="object-fit:cover;border-radius:8px;">` : `<span>✦</span>`}<span>${esc(i.name)}</span></div></td>
            <td data-label="Category">${esc(i.category_name || "—")}</td>
            <td data-label="Price">${money(i.price)}</td>
            <td data-label="Availability"><span class="status ${i.available ? "ok" : "off"}">${i.available ? "Available" : "Hidden"}</span></td>
            <td data-label="Actions"><div class="inline-actions">
              <button class="button small ghost" data-edit="${i.id}">Edit</button>
              <button class="button small ghost" data-toggle="${i.id}">${i.available ? "Hide" : "Show"}</button>
              <button class="button small ghost" data-delete="${i.id}">Delete</button>
            </div></td>
          </tr>`).join("") || `<tr><td colspan="5" class="muted">No items yet.</td></tr>`}</tbody>
      </table>
    </div>
    <div class="panel-card">
      <h3>Categories</h3>
      ${cache.cats.map((c) => `
        <div class="order-row" style="display:flex;justify-content:space-between;padding:0.6rem 0;border-bottom:1px dashed var(--line);">
          <div><b>${esc(c.name)}</b> ${c.parent_id ? `<small class="muted">· sub of #${c.parent_id}</small>` : ""} ${!c.active ? `<span class="status off">inactive</span>` : ""}</div>
          <button class="button small ghost" data-catdel="${c.id}">Delete</button>
        </div>`).join("") || `<p class="muted">No categories yet.</p>`}
    </div>`;

  $("#catForm").onsubmit = async (e) => {
    e.preventDefault();
    try { await api("/api/admin/categories", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(e.target))) }); toast("Category created", "ok"); menuPage(); } catch (err) { toast(err.message, "err"); }
  };
  $("#itemForm").onsubmit = async (e) => {
    e.preventDefault();
    try { await api("/api/admin/items", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(e.target))) }); toast("Item added", "ok"); menuPage(); } catch (err) { toast(err.message, "err"); }
  };
  $$("[data-edit]").forEach((b) => b.onclick = () => { const item = cache.items.find((x) => String(x.id) === b.dataset.edit); if (item) openItemModal(item); });
  $$("[data-toggle]").forEach((b) => b.onclick = async () => { const item = cache.items.find((x) => String(x.id) === b.dataset.toggle); if (!item) return; try { await api(`/api/admin/items/${item.id}`, { method: "PUT", body: JSON.stringify({ available: !item.available }) }); menuPage(); } catch (err) { toast(err.message, "err"); } });
  $$("[data-delete]").forEach((b) => b.onclick = async () => { if (!confirm("Delete this item?")) return; try { await api(`/api/admin/items/${b.dataset.delete}`, { method: "DELETE" }); toast("Item deleted", "ok"); menuPage(); } catch (err) { toast(err.message, "err"); } });
  $$("[data-catdel]").forEach((b) => b.onclick = async () => { if (!confirm("Delete this category? Items will become uncategorised.")) return; try { await api(`/api/admin/categories/${b.dataset.catdel}`, { method: "DELETE" }); toast("Category deleted", "ok"); menuPage(); } catch (err) { toast(err.message, "err"); } });
}

function openItemModal(item) {
  const mount = $("#modalMount");
  const catOptions = cache.cats.map((c) => `<option value="${c.id}" ${String(item.category_id) === String(c.id) ? "selected" : ""}>${esc(c.name)}</option>`).join("");
  mount.innerHTML = `
    <div class="modal-backdrop" id="modalBackdrop">
      <div class="modal">
        <div class="modal-head"><h2>Edit item</h2><button class="modal-close" id="modalClose">×</button></div>
        <form id="editItemForm" class="form-grid">
          <label class="span-two">Name <input name="name" required value="${esc(item.name)}"></label>
          <label>Price <input name="price" type="number" min="0" step=".01" required value="${Number(item.price)}"></label>
          <label>Category <select name="category_id"><option value="">No category</option>${catOptions}</select></label>
          <label class="span-two">Image URL <input name="image_url" value="${esc(item.image_url || "")}"></label>
          <label class="span-two">Description <input name="description" value="${esc(item.description || "")}"></label>
          <label class="checkbox-row span-two" style="display:flex;align-items:center;gap:0.5rem;"><input type="checkbox" name="available" ${item.available ? "checked" : ""} style="width:auto;"> <span>Available</span></label>
          <div class="modal-actions span-two"><button type="button" class="button ghost" id="modalCancel">Cancel</button><button class="button" type="submit">Save</button></div>
        </form>
      </div>
    </div>`;
  const close = () => mount.innerHTML = "";
  $("#modalClose").onclick = close; $("#modalCancel").onclick = close;
  $("#modalBackdrop").onclick = (e) => { if (e.target.id === "modalBackdrop") close(); };
  $("#editItemForm").onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await api(`/api/admin/items/${item.id}`, { method: "PUT", body: JSON.stringify({ name: fd.get("name"), price: fd.get("price"), category_id: fd.get("category_id") || null, image_url: fd.get("image_url"), description: fd.get("description"), available: fd.get("available") === "on" }) });
      close(); toast("Item updated", "ok"); menuPage();
    } catch (err) { toast(err.message, "err"); }
  };
}

/* ---------- Tables (Added Delete) ---------- */
async function tablesPage() {
  const d = await api("/api/admin/tables");
  cache.tables = d.tables || [];
  $("#dashPanel").innerHTML = `
    <span class="eyebrow">FLOOR MANAGEMENT</span>
    <h1>Restaurant tables</h1>
    <div class="panel-card">
      <form id="tableForm" class="form-grid">
        <label>Table name / number <input name="label" placeholder="e.g. Table 01" required></label>
        <button class="button" type="submit">Create table + QR</button>
      </form>
    </div>
    <div class="panel-card">
      <table class="table-list">
        <thead><tr><th>Table</th><th>Code</th><th>QR</th><th>Actions</th></tr></thead>
        <tbody>${cache.tables.map((t) => `
          <tr>
            <td data-label="Table">${esc(t.label)}</td>
            <td data-label="Code"><small class="muted">${t.table_code}</small></td>
            <td data-label="QR"><img width="70" src="/api/admin/tables/${t.id}/qr" alt="QR" style="border-radius:6px;"></td>
            <td data-label="Actions"><div class="inline-actions">
              <a class="button small" href="/api/admin/tables/${t.id}/qr" download="table-${esc(t.label)}-qr.png">Download</a>
              <button class="button small ghost" data-active="${t.id}" data-value="${!t.active}">${t.active ? "Deactivate" : "Activate"}</button>
              <button class="button small ghost" style="color:var(--red);" data-tabledel="${t.id}">Delete</button>
            </div></td>
          </tr>`).join("") || `<tr><td colspan="4" class="muted">No tables yet.</td></tr>`}</tbody>
      </table>
    </div>`;

  $("#tableForm").onsubmit = async (e) => {
    e.preventDefault();
    try { await api("/api/admin/tables", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(e.target))) }); toast("Table created", "ok"); tablesPage(); } catch (err) { toast(err.message, "err"); }
  };
  $$("[data-active]").forEach((b) => b.onclick = async () => { try { await api(`/api/admin/tables/${b.dataset.active}`, { method: "PATCH", body: JSON.stringify({ active: b.dataset.value === "true" }) }); tablesPage(); } catch (err) { toast(err.message, "err"); } });
  
  /* Delete Table logic */
  $$("[data-tabledel]").forEach((b) => b.onclick = async () => {
    if (!confirm("Delete this table? You can only delete tables with no order history.")) return;
    try {
      await api(`/api/admin/tables/${b.dataset.tabledel}`, { method: "DELETE" });
      toast("Table deleted", "ok");
      tablesPage();
    } catch (err) {
      toast(err.message, "err"); // Will show "This table has order history..."
    }
  });
}

/* ---------- Orders ---------- */
async function ordersPage() {
  const d = await api("/api/staff/orders");
  $("#dashPanel").innerHTML = `
    <span class="eyebrow">ORDER MONITORING</span>
    <h1>Recent orders</h1>
    <div class="panel-card">
      <table class="table-list">
        <thead><tr><th>Order</th><th>Table</th><th>Items</th><th>Total</th><th>Status</th><th>Receipt</th></tr></thead>
        <tbody>${d.orders.map((o) => `
          <tr>
            <td data-label="Order"><b>${esc(o.order_code)}</b><br><small class="muted">${fmtDate(o.created_at)}</small></td>
            <td data-label="Table">${esc(o.table_label)}</td>
            <td data-label="Items">${o.items.map((i) => `${esc(i.name)} × ${i.quantity}`).join("<br>") || "—"}</td>
            <td data-label="Total">${money(o.subtotal)}</td>
            <td data-label="Status"><span class="status ${esc(o.status)}">${esc(o.status)}</span></td>
            <td data-label="Receipt"><button class="button small ghost" data-receipt="${o.id}">Print</button></td>
          </tr>`).join("") || `<tr><td colspan="6" class="muted">No orders yet.</td></tr>`}</tbody>
      </table>
    </div>`;
  $$("[data-receipt]").forEach((b) => b.onclick = () => printReceipt(b.dataset.receipt));
}

async function printReceipt(id) {
  try {
    const d = await api(`/api/receipt/${id}`);
    const w = window.open("", "_blank", "width=400,height=650");
    w.document.write(`<html><head><title>Receipt</title><style>body{font:14px monospace;padding:20px}h2{text-align:center}hr{border:0;border-top:1px dashed #999;margin:10px 0}.row{display:flex;justify-content:space-between;margin:4px 0}</style></head><body>
      <h2>RESTAURANT RECEIPT</h2>
      <p>Order: ${esc(d.order.order_code)}<br>Table: ${esc(d.order.label)}<br>${new Date(d.order.created_at).toLocaleString()}</p><hr>
      ${d.items.map((i) => `<div class="row"><span>${esc(i.item_name)} × ${i.quantity}</span><span>${money(i.unit_price * i.quantity)}</span></div>`).join("")}
      <hr><h3>Total: ${money(d.order.subtotal)}</h3><script>window.print()</script></body></html>`);
    w.document.close();
  } catch (err) { toast(err.message, "err"); }
}

/* ---------- Payment Methods Setup (NEW) ---------- */
async function paymentMethodsPage() {
  const d = await api("/api/admin/payment-methods");
  cache.methods = d.methods || [];

  $("#dashPanel").innerHTML = `
    <span class="eyebrow">PAYMENT SETUP</span>
    <h1>Payment Methods</h1>
    <p class="muted" style="margin-bottom:1.5rem;">Add mobile banking options (like bKash or Nagad) for customers to send money to.</p>
    
    <div class="panel-card">
      <form id="methodForm" class="form-grid">
        <label>Method Name (e.g. bKash)<input name="name" required placeholder="bKash"></label>
        <label>Account Number<input name="account_number" required placeholder="01712345678"></label>
        <button class="button" type="submit">Add Method</button>
      </form>
    </div>
    <div class="panel-card">
      <table class="table-list">
        <thead><tr><th>Method</th><th>Number</th><th>Status</th><th>Actions</th></tr></thead>
        <tbody>${cache.methods.map((m) => `
          <tr>
            <td data-label="Method"><b>${esc(m.name)}</b></td>
            <td data-label="Number">${esc(m.account_number)}</td>
            <td data-label="Status"><span class="status ${m.active ? 'ok' : 'off'}">${m.active ? "Active" : "Disabled"}</span></td>
            <td data-label="Actions"><div class="inline-actions">
              <button class="button small ghost" data-method-toggle="${m.id}" data-value="${!m.active}">${m.active ? "Disable" : "Enable"}</button>
              <button class="button small ghost" style="color:var(--red);" data-method-del="${m.id}">Delete</button>
            </div></td>
          </tr>`).join("") || `<tr><td colspan="4" class="muted">No methods configured yet.</td></tr>`}</tbody>
      </table>
    </div>`;

  $("#methodForm").onsubmit = async (e) => {
    e.preventDefault();
    try { await api("/api/admin/payment-methods", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(e.target))) }); toast("Method added", "ok"); paymentMethodsPage(); } catch (err) { toast(err.message, "err"); }
  };
  
  $$("[data-method-toggle]").forEach((b) => b.onclick = async () => {
    try { await api(`/api/admin/payment-methods/${b.dataset.methodToggle}`, { method: "PATCH", body: JSON.stringify({ active: b.dataset.value === "true" }) }); paymentMethodsPage(); } catch (err) { toast(err.message, "err"); }
  });
  
  $$("[data-method-del]").forEach((b) => b.onclick = async () => {
    if (!confirm("Delete this payment method? Past transactions will keep their history.")) return;
    try { await api(`/api/admin/payment-methods/${b.dataset.methodDel}`, { method: "DELETE" }); toast("Method deleted", "ok"); paymentMethodsPage(); } catch (err) { toast(err.message, "err"); }
  });
}

/* ---------- Transactions Review (NEW) ---------- */
async function transactionsPage() {
  const d = await api("/api/admin/transactions");
  cache.txs = d.transactions || [];

  $("#dashPanel").innerHTML = `
    <span class="eyebrow">PAYMENT APPROVALS</span>
    <h1>Transaction Requests</h1>
    <div class="panel-card">
      <table class="table-list">
        <thead><tr><th>Order</th><th>Method</th><th>Amount Sent</th><th>Txn Info</th><th>Status</th><th>Action</th></tr></thead>
        <tbody>${cache.txs.map((t) => `
          <tr style="${t.status === 'pending' ? 'background:var(--amber-soft);' : ''}">
            <td data-label="Order">
              <b>${esc(t.order_code)}</b> (${esc(t.label)})<br>
              <small class="muted">Bill: ${money(t.amount)}</small>
            </td>
            <td data-label="Method">
              ${esc(t.method_name)}<br><small class="muted">${esc(t.sender_number)}</small>
            </td>
            <td data-label="Amount Sent">
              <b style="color:var(--teal-700);font-size:1.1rem;">${money(t.sent_amount)}</b>
            </td>
            <td data-label="Txn Info">
              ID: <code>${esc(t.transaction_id)}</code><br>
              <small class="muted">${fmtDate(t.created_at)}</small>
            </td>
            <td data-label="Status">
              <span class="status ${esc(t.status)}">${esc(t.status)}</span>
              ${t.admin_feedback ? `<br><small class="error" title="${esc(t.admin_feedback)}">Note: ${esc(t.admin_feedback)}</small>` : ""}
            </td>
            <td data-label="Action">
              ${t.status === 'pending' ? `
                <button class="button small" style="background:var(--green);" data-approve="${t.id}">Accept</button>
                <button class="button small" style="background:var(--red);" data-reject="${t.id}">Decline</button>
              ` : `<span class="muted">Processed</span>`}
            </td>
          </tr>`).join("") || `<tr><td colspan="6" class="muted">No transactions yet.</td></tr>`}</tbody>
      </table>
    </div>`;

  // Approve
  $$("[data-approve]").forEach((b) => b.onclick = async () => {
    if (!confirm("Accept this payment? It will be added to total sales.")) return;
    try {
      await api(`/api/admin/transactions/${b.dataset.approve}`, { method: "PATCH", body: JSON.stringify({ status: "paid" }) });
      toast("Transaction accepted", "ok");
      transactionsPage();
    } catch (err) { toast(err.message, "err"); }
  });

  // Reject (with feedback prompt)
  $$("[data-reject]").forEach((b) => b.onclick = async () => {
    const feedback = prompt("Reason for declining (visible to customer):", "Transaction ID not found.");
    if (feedback === null) return; // User cancelled prompt
    try {
      await api(`/api/admin/transactions/${b.dataset.reject}`, { method: "PATCH", body: JSON.stringify({ status: "rejected", feedback }) });
      toast("Transaction rejected", "ok");
      transactionsPage();
    } catch (err) { toast(err.message, "err"); }
  });
}

init().catch((e) => toast(e.message || "Something went wrong.", "err"));