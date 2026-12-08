// public/kitchen.js — TableTap kitchen display client (v2)
// Live order queue with status transitions that feed the customer status bar.

const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);

/* ------------------------------------------------------------
   State
   ------------------------------------------------------------ */
let orders = [];
let filter = "active"; // "active" | "all"
let lastSeenIds = new Set();   // ids we've already chimed for
let audioUnlocked = false;
let refreshTimer = null;       // debounce handle
let socket = null;

/* ------------------------------------------------------------
   Helpers
   ------------------------------------------------------------ */
function esc(s = "") {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}
function money(n) {
  return `${Number(n || 0).toFixed(2)} BDT`;
}
function timeAgo(dateStr) {
  const diff = Math.max(0, (Date.now() - new Date(dateStr).getTime()) / 1000);
  if (diff < 60) return `${Math.floor(diff)}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  return `${Math.floor(diff / 3600)}h ago`;
}

/* ------------------------------------------------------------
   API wrapper with 401 redirect
   ------------------------------------------------------------ */
async function api(url, options = {}) {
  const r = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options
  });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401) {
    location.href = "/login.html?role=kitchen";
    throw new Error("Sign in required");
  }
  if (!r.ok) throw new Error(d.error || "Request failed");
  return d;
}

/* ------------------------------------------------------------
   Chime — two-note bell, no asset needed.
   Requires a user gesture first (browsers block audio otherwise).
   ------------------------------------------------------------ */
function playChime() {
  if (!audioUnlocked) return;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const now = ctx.currentTime;
    [880, 1320].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      osc.connect(gain);
      gain.connect(ctx.destination);
      const t = now + i * 0.14;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.2, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
      osc.start(t);
      osc.stop(t + 0.4);
    });
    setTimeout(() => ctx.close(), 900);
  } catch {
    /* ignore audio failures */
  }
}
function unlockAudio() {
  audioUnlocked = true;
  document.removeEventListener("click", unlockAudio);
  document.removeEventListener("keydown", unlockAudio);
  document.removeEventListener("touchstart", unlockAudio);
}
document.addEventListener("click", unlockAudio, { once: true });
document.addEventListener("keydown", unlockAudio, { once: true });
document.addEventListener("touchstart", unlockAudio, { once: true });

/* ------------------------------------------------------------
   Boot
   ------------------------------------------------------------ */
async function init() {
  const me = await api("/api/me");
  if (me.user?.role !== "kitchen") {
    location.href = "/login.html?role=kitchen";
    return;
  }
  const nameEl = $("#staffName");
  if (nameEl) nameEl.textContent = me.user.name;

  const logout = $("#logout");
  if (logout)
    logout.onclick = async () => {
      await fetch("/api/logout", { method: "POST" });
      location.href = "/";
    };

  /* Filter chips */
  $$("[data-status]").forEach((b) => {
    b.onclick = () => {
      filter = b.dataset.status;
      $$("[data-status]").forEach((x) =>
        x.classList.toggle("active", x === b)
      );
      render();
    };
  });

  await load();

  /* Live socket */
  if (typeof io === "function") {
    socket = io();
    socket.on("new-order", (payload) => {
      if (payload && payload.id && !lastSeenIds.has(Number(payload.id))) {
        lastSeenIds.add(Number(payload.id));
        playChime();
      }
      scheduleRefresh();
    });
    socket.on("order-updated", scheduleRefresh);
    socket.on("order-status", scheduleRefresh);
  }

  /* Fallback poll — every 20s, in case the socket drops */
  setInterval(load, 20000);

  /* Refresh when tab becomes visible again */
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) load();
  });
}

/* ------------------------------------------------------------
   Debounced refresh so bursts of socket events don't thrash
   ------------------------------------------------------------ */
function scheduleRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(load, 250);
}

/* ------------------------------------------------------------
   Load
   ------------------------------------------------------------ */
async function load() {
  try {
    const d = await api("/api/staff/orders");
    orders = d.orders || [];
    render();
  } catch (e) {
    console.error("[kitchen]", e.message);
  }
}

/* ------------------------------------------------------------
   Render
   ------------------------------------------------------------ */
function render() {
  const wrap = $("#kitchenOrders");
  if (!wrap) return;

  const visible = orders.filter(
    (o) => filter === "all" || !["served", "cancelled"].includes(o.status)
  );

  if (!visible.length) {
    wrap.innerHTML = `
      <div class="empty-state">
        <div class="icon">♨</div>
        <p>No orders in this queue right now.</p>
      </div>`;
    return;
  }

  /* Sort: pending → preparing → ready → served → cancelled, then oldest-first */
  const rank = { pending: 0, preparing: 1, ready: 2, served: 3, cancelled: 4 };
  visible.sort((a, b) => {
    const r = (rank[a.status] ?? 9) - (rank[b.status] ?? 9);
    if (r !== 0) return r;
    return new Date(a.created_at) - new Date(b.created_at);
  });

  wrap.innerHTML = visible.map(card).join("");

  /* Wire actions */
  wrap.querySelectorAll("[data-next]").forEach((b) => {
    b.onclick = async () => {
      const id = b.dataset.id;
      const next = b.dataset.next;
      b.disabled = true;
      const original = b.textContent;
      b.textContent = "…";
      try {
        await api(`/api/staff/orders/${id}/status`, {
          method: "PATCH",
          body: JSON.stringify({ status: next })
        });
        await load();
      } catch (e) {
        b.disabled = false;
        b.textContent = original;
        toastInline(e.message);
      }
    };
  });
  wrap.querySelectorAll("[data-print]").forEach((b) => {
    b.onclick = () => printTicket(b.dataset.print);
  });
}

/* Very small inline toast for kitchen (no #toast exists in kitchen.html) */
function toastInline(message) {
  let el = $("#kitchenToast");
  if (!el) {
    el = document.createElement("div");
    el.id = "kitchenToast";
    el.className = "toast";
    el.setAttribute("role", "status");
    document.body.appendChild(el);
  }
  el.textContent = message;
  el.classList.add("show", "err");
  clearTimeout(toastInline._t);
  toastInline._t = setTimeout(() => el.classList.remove("show"), 2600);
}

/* ------------------------------------------------------------
   Order card
   ------------------------------------------------------------ */
function card(o) {
  /* The next-state button map matches the customer #statusBar steps:
     pending → preparing → ready → served */
  const nextStates =
    o.status === "pending"
      ? [
          { s: "preparing", label: "Start preparing" },
          { s: "cancelled", label: "Cancel", ghost: true }
        ]
      : o.status === "preparing"
      ? [{ s: "ready", label: "Mark ready" }]
      : o.status === "ready"
      ? [{ s: "served", label: "Served" }]
      : [];

  const items = (o.items || [])
    .map((i) => `<li><span><b>${i.quantity} ×</b> ${esc(i.name)}</span></li>`)
    .join("");

  const ageMin = Math.floor(
    (Date.now() - new Date(o.created_at).getTime()) / 60000
  );
  const aged =
    ageMin >= 10 && !["served", "cancelled"].includes(o.status);

  const cls = [
    "order-card",
    "status-" + o.status,
    o.status === "pending" ? "new" : "",
    aged ? "aged" : ""
  ]
    .filter(Boolean)
    .join(" ");

  return `
    <article class="${cls}">
      <div class="order-meta">
        <span><b>${esc(o.order_code)}</b></span>
        <span class="status ${esc(o.status)}">${esc(o.status)}</span>
      </div>
      <h3>${esc(o.table_label)}</h3>
      <div class="order-meta">
        <span>${timeAgo(o.created_at)}${aged ? " · ⚠ waiting" : ""}</span>
        <strong>${money(o.subtotal)}</strong>
      </div>
      <ul>${items || "<li class='muted'>No items</li>"}</ul>
      <div class="inline-actions">
        ${nextStates
          .map(
            (n) => `
          <button class="button small ${n.ghost ? "ghost" : ""}"
                  data-id="${o.id}" data-next="${n.s}">
            ${n.label}
          </button>`
          )
          .join("")}
        <button class="button small ghost" data-print="${o.id}">Print ticket</button>
      </div>
    </article>`;
}

/* ------------------------------------------------------------
   Print kitchen ticket
   ------------------------------------------------------------ */
async function printTicket(id) {
  try {
    const d = await api(`/api/receipt/${id}`);
    const w = window.open("", "_blank", "width=380,height=600");
    if (!w) return toastInline("Enable pop-ups to print tickets.");

    w.document.write(`<html><head><title>Kitchen ticket</title>
      <style>
        body{font:15px monospace;padding:18px;color:#111}
        h2{text-align:center;margin:0 0 8px;font-size:18px}
        hr{border:0;border-top:1px dashed #000;margin:10px 0}
        ul{list-style:none;padding:0;margin:0}
        li{margin:8px 0;display:flex;justify-content:space-between}
        .muted{color:#555}
      </style></head><body>
      <h2>KITCHEN TICKET</h2>
      <b>${esc(d.order.order_code)} · ${esc(d.order.label)}</b>
      <p class="muted">${new Date(d.order.created_at).toLocaleString()}</p>
      <hr>
      <ul>${d.items
        .map(
          (i) =>
            `<li><span>${esc(i.item_name)}</span><span>× ${i.quantity}</span></li>`
        )
        .join("")}</ul>
      <hr>
      <script>window.print()</script>
      </body></html>`);
    w.document.close();
  } catch (err) {
    toastInline(err.message);
  }
}

/* ------------------------------------------------------------
   Go
   ------------------------------------------------------------ */
init().catch((e) => toastInline(e.message || "Something went wrong."));