require("dotenv").config();

const fs = require("fs");
const path = require("path");
const http = require("http");
const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const session = require("express-session");
const connectPgSimple = require("connect-pg-simple");
const bcrypt = require("bcryptjs");
const { Pool } = require("pg");
const { Server } = require("socket.io");
const QRCode = require("qrcode");
const PDFDocument = require("pdfkit");

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const PgSession = connectPgSimple(session);

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(session({
  store: new PgSession({ pool, createTableIfMissing: true }),
  secret: process.env.SESSION_SECRET || "development-only-change-me",
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 8 * 60 * 60 * 1000 }
}));
app.use(express.static(path.join(__dirname, "public")));
app.use("/api/login", rateLimit({ windowMs: 15 * 60 * 1000, limit: 20 }));
app.set("io", io);

const q = (text, params) => pool.query(text, params);
const asyncRoute = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const requireRole = role => (req, res, next) => {
  if (!req.session.user || req.session.user.role !== role) return res.status(401).json({ error: "Authentication required." });
  next();
};
const requireStaff = (req, res, next) => {
  if (!req.session.user || !["admin", "kitchen"].includes(req.session.user.role)) return res.status(401).json({ error: "Staff login required." });
  next();
};
const money = n => Number(n || 0).toFixed(2);

async function initialize() {
  const schema = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");
  await pool.query(schema);
  const count = await pool.query("SELECT COUNT(*)::int AS n FROM users");
  if (!count.rows[0].n) {
    console.log("⚠ No staff accounts yet. Run:");
    console.log("  npm run create-admin");
    console.log("  npm run create-kitchen");
  }
}

app.get("/api/me", (req, res) => res.json({ user: req.session.user || null }));

app.post("/api/login", asyncRoute(async (req, res) => {
  const { username, password, role } = req.body;
  if (!username || !password || !["admin", "kitchen"].includes(role))
    return res.status(400).json({ error: "Enter username, password and portal." });
  const result = await q("SELECT id,name,username,password_hash,role FROM users WHERE username=$1 AND role=$2", [username.trim(), role]);
  if (!result.rowCount || !(await bcrypt.compare(password, result.rows[0].password_hash)))
    return res.status(401).json({ error: "Invalid login details." });
  const user = result.rows[0];
  req.session.user = { id: user.id, name: user.name, username: user.username, role: user.role };
  res.json({ user: req.session.user });
}));

app.post("/api/logout", (req, res) => req.session.destroy(() => res.json({ ok: true })));

app.get("/api/menu", asyncRoute(async (req, res) => {
  const cats = await q("SELECT id,name,parent_id FROM categories WHERE active=true ORDER BY sort_order,id");
  const items = await q("SELECT id,category_id,name,description,price,image_url FROM menu_items WHERE available=true ORDER BY id");
  res.json({ categories: cats.rows, items: items.rows });
}));

app.get("/api/table/:code", asyncRoute(async (req, res) => {
  const result = await q("SELECT id,label,table_code FROM restaurant_tables WHERE table_code=$1 AND active=true", [req.params.code]);
  if (!result.rowCount) return res.status(404).json({ error: "This table QR code is invalid or inactive." });
  res.json({ table: result.rows[0] });
}));

/* ---------- PUBLIC: Payment Methods ---------- */
app.get("/api/payment-methods", asyncRoute(async (req, res) => {
  const result = await q("SELECT id, name, account_number FROM payment_methods WHERE active=true ORDER BY id");
  res.json({ methods: result.rows });
}));

/* ---------- PUBLIC: Create order ---------- */
app.post("/api/orders", asyncRoute(async (req, res) => {
  const { tableCode, items, notes = "" } = req.body;
  if (!tableCode || !Array.isArray(items) || !items.length) return res.status(400).json({ error: "Your cart is empty or table code missing." });
  const table = await q("SELECT id,label FROM restaurant_tables WHERE table_code=$1 AND active=true", [tableCode]);
  if (!table.rowCount) return res.status(400).json({ error: "Invalid table QR code." });

  const ids = items.map(x => Number(x.id)).filter(Number.isInteger);
  if (!ids.length) return res.status(400).json({ error: "Invalid items." });
  const menu = await q("SELECT id,name,price FROM menu_items WHERE available=true AND id=ANY($1::bigint[])", [ids]);
  const menuMap = new Map(menu.rows.map(x => [Number(x.id), x]));
  const normalized = [];
  for (const item of items) {
    const product = menuMap.get(Number(item.id));
    const quantity = Math.max(1, Math.min(30, Number(item.quantity) || 1));
    if (!product) return res.status(400).json({ error: "One or more items are unavailable." });
    normalized.push({ ...product, quantity });
  }
  const subtotal = normalized.reduce((sum, x) => sum + Number(x.price) * x.quantity, 0);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const code = "RS" + Date.now().toString().slice(-8) + Math.floor(Math.random() * 90 + 10);
    const order = await client.query(
      "INSERT INTO orders(order_code,table_id,subtotal,notes) VALUES($1,$2,$3,$4) RETURNING *",
      [code, table.rows[0].id, money(subtotal), String(notes).slice(0, 500)]
    );
    for (const item of normalized) {
      await client.query(
        "INSERT INTO order_items(order_id,menu_item_id,item_name,unit_price,quantity) VALUES($1,$2,$3,$4,$5)",
        [order.rows[0].id, item.id, item.name, item.price, item.quantity]
      );
    }
    await client.query("COMMIT");
    const payload = { ...order.rows[0], table_label: table.rows[0].label, items: normalized };
    io.emit("new-order", payload);
    res.status(201).json({ order: payload });
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally { client.release(); }
}));

/* ---------- PUBLIC: Submit Payment Proof ---------- */
app.post("/api/transactions", asyncRoute(async (req, res) => {
  const { order_id, payment_method_id, amount, sent_amount, sender_number, transaction_id } = req.body;
  
  if (!order_id || !payment_method_id || !amount || !sent_amount || !sender_number || !transaction_id) {
    return res.status(400).json({ error: "All payment fields are required." });
  }

  const order = await q("SELECT id FROM orders WHERE id=$1", [order_id]);
  if (!order.rowCount) return res.status(404).json({ error: "Order not found." });
  
  const method = await q("SELECT name FROM payment_methods WHERE id=$1 AND active=true", [payment_method_id]);
  if (!method.rowCount) return res.status(400).json({ error: "Invalid or inactive payment method." });

  const result = await q(
    `INSERT INTO transactions(order_id, payment_method_id, method_name, amount, sent_amount, sender_number, transaction_id, status)
     VALUES($1,$2,$3,$4,$5,$6,$7,'pending') RETURNING *`,
    [order_id, payment_method_id, method.rows[0].name, amount, sent_amount, sender_number, transaction_id]
  );
  
  io.emit("new-transaction", result.rows[0]);
  res.status(201).json({ transaction: result.rows[0] });
}));

/* ---------- PUBLIC: Track Order & Transaction Status ---------- */
app.get("/api/orders/status", asyncRoute(async (req, res) => {
  const { tableCode, id } = req.query;
  if (!tableCode) return res.status(400).json({ error: "tableCode required." });
  const table = await q("SELECT id FROM restaurant_tables WHERE table_code=$1 AND active=true", [tableCode]);
  if (!table.rowCount) return res.status(404).json({ error: "Invalid table." });

  let result;
  if (id) {
    result = await q(
      `SELECT o.id,o.order_code,o.status,o.subtotal,o.created_at,o.updated_at
       FROM orders o WHERE o.id=$1 AND o.table_id=$2`, [id, table.rows[0].id]
    );
  } else {
    result = await q(
      `SELECT o.id,o.order_code,o.status,o.subtotal,o.created_at,o.updated_at
       FROM orders o WHERE o.table_id=$1 AND o.status <> 'cancelled' AND o.created_at > NOW() - INTERVAL '24 hours'
       ORDER BY o.created_at DESC LIMIT 1`, [table.rows[0].id]
    );
  }
  if (!result.rowCount) return res.json({ order: null });
  
  // Also fetch any pending transaction for this order
  const tx = await q("SELECT status, admin_feedback FROM transactions WHERE order_id=$1 ORDER BY id DESC LIMIT 1", [result.rows[0].id]);
  
  res.json({ order: result.rows[0], transaction: tx.rows[0] || null });
}));

app.post("/api/orders/:id/add-items", asyncRoute(async (req, res) => {
  const { tableCode, items } = req.body;
  const orderResult = await q(
    `SELECT o.*, t.table_code, t.label FROM orders o JOIN restaurant_tables t ON t.id=o.table_id
     WHERE o.id=$1 AND t.table_code=$2 AND o.created_at > NOW() - INTERVAL '12 hours'`,
    [req.params.id, tableCode]
  );
  if (!orderResult.rowCount) return res.status(404).json({ error: "Order not found." });
  if (["cancelled", "served"].includes(orderResult.rows[0].status)) return res.status(400).json({ error: "This order can no longer be modified." });
  if (!Array.isArray(items) || !items.length) return res.status(400).json({ error: "Choose at least one item." });
  const ids = items.map(x => Number(x.id));
  const menu = await q("SELECT id,name,price FROM menu_items WHERE available=true AND id=ANY($1::bigint[])", [ids]);
  const map = new Map(menu.rows.map(x => [Number(x.id), x]));
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    let added = 0;
    for (const x of items) {
      const p = map.get(Number(x.id));
      if (!p) continue;
      const qty = Math.max(1, Math.min(30, Number(x.quantity) || 1));
      added += Number(p.price) * qty;
      await client.query("INSERT INTO order_items(order_id,menu_item_id,item_name,unit_price,quantity) VALUES($1,$2,$3,$4,$5)", [req.params.id, p.id, p.name, p.price, qty]);
    }
    await client.query("UPDATE orders SET subtotal=subtotal+$1, updated_at=NOW() WHERE id=$2", [money(added), req.params.id]);
    await client.query("COMMIT");
    const updated = await q("SELECT * FROM orders WHERE id=$1", [req.params.id]);
    io.emit("order-updated", { orderId: Number(req.params.id) });
    res.json({ order: updated.rows[0] });
  } catch (e) { await client.query("ROLLBACK"); throw e; }
  finally { client.release(); }
}));

app.post("/api/orders/:id/cancel", asyncRoute(async (req, res) => {
  const { tableCode } = req.body;
  const minutes = Math.max(0, Number(process.env.CANCELLATION_WINDOW_MINUTES || 5));
  const result = await q(
    `UPDATE orders o SET status='cancelled',updated_at=NOW()
     FROM restaurant_tables t
     WHERE o.table_id=t.id AND o.id=$1 AND t.table_code=$2
       AND o.status='pending' AND o.created_at >= NOW() - ($3 || ' minutes')::interval
     RETURNING o.*`,
    [req.params.id, tableCode, minutes]
  );
  if (!result.rowCount) return res.status(400).json({ error: `Cancellation is only available while the order is pending and within ${minutes} minutes.` });
  io.emit("order-status", result.rows[0]);
  res.json({ order: result.rows[0] });
}));

/* ---------- STAFF ROUTES ---------- */
app.get("/api/staff/orders", requireStaff, asyncRoute(async (req, res) => {
  const result = await q(
    `SELECT o.*,t.label AS table_label,
      COALESCE(json_agg(json_build_object('name',oi.item_name,'price',oi.unit_price,'quantity',oi.quantity)) FILTER (WHERE oi.id IS NOT NULL),'[]') AS items
     FROM orders o JOIN restaurant_tables t ON t.id=o.table_id
     LEFT JOIN order_items oi ON oi.order_id=o.id
     WHERE o.created_at > NOW() - INTERVAL '2 days'
     GROUP BY o.id,t.label ORDER BY o.created_at DESC LIMIT 150`
  );
  res.json({ orders: result.rows });
}));

app.patch("/api/staff/orders/:id/status", requireStaff, asyncRoute(async (req, res) => {
  const allowed = ["pending", "preparing", "ready", "served", "cancelled"];
  if (!allowed.includes(req.body.status)) return res.status(400).json({ error: "Invalid status." });
  const result = await q("UPDATE orders SET status=$1,updated_at=NOW() WHERE id=$2 RETURNING *", [req.body.status, req.params.id]);
  if (!result.rowCount) return res.status(404).json({ error: "Order not found." });
  io.emit("order-status", result.rows[0]);
  res.json({ order: result.rows[0] });
}));

app.get("/api/receipt/:id", requireStaff, asyncRoute(async (req, res) => {
  const result = await q(`SELECT o.*,t.label FROM orders o JOIN restaurant_tables t ON t.id=o.table_id WHERE o.id=$1`, [req.params.id]);
  if (!result.rowCount) return res.status(404).json({ error: "Order not found." });
  const items = await q("SELECT item_name,unit_price,quantity FROM order_items WHERE order_id=$1", [req.params.id]);
  res.json({ order: result.rows[0], items: items.rows, currency: process.env.CURRENCY || "BDT" });
}));

/* ---------- ADMIN: Categories ---------- */
app.get("/api/admin/categories", requireRole("admin"), asyncRoute(async (req, res) => {
  const result = await q("SELECT * FROM categories ORDER BY sort_order,id");
  res.json({ categories: result.rows });
}));
app.post("/api/admin/categories", requireRole("admin"), asyncRoute(async (req, res) => {
  const { name, parent_id = null } = req.body;
  if (!name?.trim()) return res.status(400).json({ error: "Category name is required." });
  const result = await q("INSERT INTO categories(name,parent_id) VALUES($1,$2) RETURNING *", [name.trim(), parent_id || null]);
  res.status(201).json({ category: result.rows[0] });
}));
app.put("/api/admin/categories/:id", requireRole("admin"), asyncRoute(async (req, res) => {
  const { name, parent_id, active } = req.body;
  const result = await q("UPDATE categories SET name=COALESCE($1,name),parent_id=$2,active=COALESCE($3,active) WHERE id=$4 RETURNING *",
    [name?.trim() || null, parent_id || null, active, req.params.id]);
  if (!result.rowCount) return res.status(404).json({ error: "Category not found." });
  res.json({ category: result.rows[0] });
}));
app.delete("/api/admin/categories/:id", requireRole("admin"), asyncRoute(async (req, res) => {
  await q("DELETE FROM categories WHERE id=$1", [req.params.id]);
  res.json({ ok: true });
}));

/* ---------- ADMIN: Items ---------- */
app.get("/api/admin/items", requireRole("admin"), asyncRoute(async (req, res) => {
  const result = await q("SELECT m.*,c.name AS category_name FROM menu_items m LEFT JOIN categories c ON c.id=m.category_id ORDER BY m.id DESC");
  res.json({ items: result.rows });
}));
app.post("/api/admin/items", requireRole("admin"), asyncRoute(async (req, res) => {
  const { category_id, name, description, price, image_url = "" } = req.body;
  if (!name?.trim() || !Number.isFinite(Number(price)) || Number(price) < 0)
    return res.status(400).json({ error: "Valid item name and price are required." });
  const result = await q("INSERT INTO menu_items(category_id,name,description,price,image_url) VALUES($1,$2,$3,$4,$5) RETURNING *",
    [category_id || null, name.trim(), description || "", price, image_url]);
  res.status(201).json({ item: result.rows[0] });
}));
app.put("/api/admin/items/:id", requireRole("admin"), asyncRoute(async (req, res) => {
  const { category_id, name, description, price, image_url, available } = req.body;
  if (name !== undefined && !String(name).trim()) return res.status(400).json({ error: "Item name cannot be empty." });
  if (price !== undefined && price !== "" && (!Number.isFinite(Number(price)) || Number(price) < 0))
    return res.status(400).json({ error: "Price must be a non-negative number." });
  const result = await q(
    `UPDATE menu_items SET
       category_id = $1, name = COALESCE($2,name), description = COALESCE($3,description),
       price = COALESCE($4,price), image_url = COALESCE($5,image_url), available = COALESCE($6,available), updated_at = NOW()
     WHERE id = $7 RETURNING *`,
    [category_id === undefined ? null : (category_id || null), name?.trim() || null, description === undefined ? null : description,
     price === "" || price === undefined ? null : price, image_url === undefined ? null : image_url, available === undefined ? null : available, req.params.id]
  );
  if (!result.rowCount) return res.status(404).json({ error: "Item not found." });
  io.emit("menu-updated", { itemId: Number(req.params.id) });
  res.json({ item: result.rows[0] });
}));
app.delete("/api/admin/items/:id", requireRole("admin"), asyncRoute(async (req, res) => {
  await q("DELETE FROM menu_items WHERE id=$1", [req.params.id]);
  res.json({ ok: true });
}));

/* ---------- ADMIN: Tables ---------- */
app.get("/api/admin/tables", requireRole("admin"), asyncRoute(async (req, res) => {
  const result = await q("SELECT * FROM restaurant_tables ORDER BY id");
  res.json({ tables: result.rows });
}));
app.post("/api/admin/tables", requireRole("admin"), asyncRoute(async (req, res) => {
  if (!req.body.label?.trim()) return res.status(400).json({ error: "Table label is required." });
  const result = await q("INSERT INTO restaurant_tables(label) VALUES($1) RETURNING *", [req.body.label.trim()]);
  res.status(201).json({ table: result.rows[0] });
}));
app.patch("/api/admin/tables/:id", requireRole("admin"), asyncRoute(async (req, res) => {
  const result = await q("UPDATE restaurant_tables SET active=$1 WHERE id=$2 RETURNING *", [!!req.body.active, req.params.id]);
  if (!result.rowCount) return res.status(404).json({ error: "Table not found." });
  res.json({ table: result.rows[0] });
}));
app.delete("/api/admin/tables/:id", requireRole("admin"), asyncRoute(async (req, res) => {
  const used = await q("SELECT 1 FROM orders WHERE table_id=$1 LIMIT 1", [req.params.id]);
  if (used.rowCount) return res.status(400).json({ error: "This table has order history. Deactivate it instead." });
  await q("DELETE FROM restaurant_tables WHERE id=$1", [req.params.id]);
  res.json({ ok: true });
}));
app.get("/api/admin/tables/:id/qr", requireRole("admin"), asyncRoute(async (req, res) => {
  const result = await q("SELECT * FROM restaurant_tables WHERE id=$1", [req.params.id]);
  if (!result.rowCount) return res.status(404).end();
  const url = `${req.protocol}://${req.get("host")}/?table=${result.rows[0].table_code}`;
  const png = await QRCode.toBuffer(url, { width: 600, margin: 2 });
  res.type("png").send(png);
}));

/* ---------- ADMIN: Payment Methods ---------- */
app.get("/api/admin/payment-methods", requireRole("admin"), asyncRoute(async (req, res) => {
  const result = await q("SELECT * FROM payment_methods ORDER BY id");
  res.json({ methods: result.rows });
}));
app.post("/api/admin/payment-methods", requireRole("admin"), asyncRoute(async (req, res) => {
  const { name, account_number } = req.body;
  if (!name?.trim() || !account_number?.trim()) return res.status(400).json({ error: "Name and number are required." });
  const result = await q("INSERT INTO payment_methods(name,account_number) VALUES($1,$2) RETURNING *", [name.trim(), account_number.trim()]);
  res.status(201).json({ method: result.rows[0] });
}));
app.patch("/api/admin/payment-methods/:id", requireRole("admin"), asyncRoute(async (req, res) => {
  const result = await q("UPDATE payment_methods SET active=$1 WHERE id=$2 RETURNING *", [!!req.body.active, req.params.id]);
  if (!result.rowCount) return res.status(404).json({ error: "Method not found." });
  res.json({ method: result.rows[0] });
}));
app.delete("/api/admin/payment-methods/:id", requireRole("admin"), asyncRoute(async (req, res) => {
  await q("DELETE FROM payment_methods WHERE id=$1", [req.params.id]);
  res.json({ ok: true });
}));

/* ---------- ADMIN: Transactions Review ---------- */
app.get("/api/admin/transactions", requireRole("admin"), asyncRoute(async (req, res) => {
  const result = await q(`
    SELECT tr.*, o.order_code, t.label 
    FROM transactions tr 
    JOIN orders o ON o.id=tr.order_id
    JOIN restaurant_tables t ON t.id=o.table_id 
    ORDER BY 
      CASE tr.status WHEN 'pending' THEN 0 ELSE 1 END,
      tr.created_at DESC LIMIT 200
  `);
  res.json({ transactions: result.rows });
}));
app.patch("/api/admin/transactions/:id", requireRole("admin"), asyncRoute(async (req, res) => {
  const { status, feedback } = req.body;
  if (!["paid", "rejected"].includes(status)) return res.status(400).json({ error: "Invalid status." });
  const result = await q(
    "UPDATE transactions SET status=$1, admin_feedback=$2, updated_at=NOW() WHERE id=$3 RETURNING *",
    [status, feedback || '', req.params.id]
  );
  if (!result.rowCount) return res.status(404).json({ error: "Transaction not found." });
  io.emit("transaction-updated", result.rows[0]);
  res.json({ transaction: result.rows[0] });
}));

/* ---------- ADMIN: Summary & Graph ---------- */
app.get("/api/admin/summary", requireRole("admin"), asyncRoute(async (req, res) => {
  // Count only PAID transactions toward revenue
  const totals = await q(`
    SELECT 
      (SELECT COUNT(*)::int FROM orders WHERE created_at::date=CURRENT_DATE) AS orders,
      (SELECT COALESCE(SUM(amount),0) FROM transactions WHERE status='paid' AND updated_at::date=CURRENT_DATE) AS revenue,
      (SELECT COUNT(*)::int FROM orders WHERE status='pending' AND created_at::date=CURRENT_DATE) AS pending
  `);
  
  const daily = await q(`
    SELECT TO_CHAR(d.day,'Mon DD') AS day,
      COALESCE((
        SELECT SUM(tr.amount) FROM transactions tr 
        WHERE tr.status='paid' AND tr.updated_at::date=d.day
      ), 0)::numeric AS revenue
    FROM generate_series(CURRENT_DATE-6,CURRENT_DATE,INTERVAL '1 day') d(day)
    ORDER BY d.day
  `);
  
  res.json({ today: totals.rows[0], daily: daily.rows });
}));

app.get("/api/admin/report.pdf", requireRole("admin"), asyncRoute(async (req, res) => {
  const from = req.query.from || new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10);
  const to = req.query.to || new Date().toISOString().slice(0, 10);
  
  const result = await q(`
    SELECT o.order_code, t.label, o.status, o.subtotal, o.created_at, tr.status AS pay_status, tr.amount AS paid_amount
    FROM orders o 
    JOIN restaurant_tables t ON t.id=o.table_id
    LEFT JOIN transactions tr ON tr.order_id=o.id AND tr.status='paid'
    WHERE o.created_at::date BETWEEN $1 AND $2 
    ORDER BY o.created_at DESC
  `, [from, to]);
  
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="sales-report-${from}-to-${to}.pdf"`);
  const doc = new PDFDocument({ margin: 45 }); doc.pipe(res);
  doc.fontSize(20).text("Restaurant Sales Report", { align: "center" });
  doc.moveDown().fontSize(10).text(`Period: ${from} to ${to}`);
  doc.moveDown().text("Order       Table       Status       Amount       Paid       Date");
  doc.moveTo(45, doc.y + 4).lineTo(550, doc.y + 4).stroke(); doc.moveDown();
  let total = 0;
  for (const row of result.rows) {
    if (row.pay_status === 'paid') total += Number(row.paid_amount);
    doc.fontSize(9).text(`${row.order_code}   ${row.label}   ${row.status}   ${money(row.subtotal)}   ${row.pay_status === 'paid' ? 'YES' : 'NO'}   ${new Date(row.created_at).toLocaleString()}`);
  }
  doc.moveDown().fontSize(12).text(`Total Collected (Paid): ${money(total)} ${process.env.CURRENCY || "BDT"}`);
  doc.end();
}));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: process.env.NODE_ENV === "production" ? "Server error." : "Server error: " + err.message });
});

const port = Number(process.env.PORT || 3000);
initialize()
  .then(() => server.listen(port, () => console.log(`Restaurant system running at http://localhost:${port}`)))
  .catch(err => { console.error("Startup failed:", err); process.exit(1); });