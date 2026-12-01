require("dotenv").config();
const express = require("express");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const Razorpay = require("razorpay");

const app = express();
const PORT = 3000;

// Webhook needs the raw body, so this must come BEFORE express.json()
app.use("/api/webhook", express.raw({ type: "application/json" }));
// Allow Live Server (e.g. localhost:5500) to call this API during development
app.use((req, res, next) => {
  const o = req.headers.origin;
  if (o && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o)) {
    res.setHeader("Access-Control-Allow-Origin", o);
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});
app.use(express.json());

// ---- Never serve server code, secrets or data files ----
const BLOCKED = /^\/(server\.js|razorpay\.js|products\.json|orders\.json|reviews-pending\.json|package(-lock)?\.json|node_modules|\.)/i;
app.use((req, res, next) => (BLOCKED.test(req.path) ? res.sendStatus(404) : next()));
app.use(express.static(__dirname)); // index.html, style.css, script.js, images...

const rzp = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET,
});

// ---------- tiny JSON helpers ----------
const readJSON = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, file), "utf8")); }
  catch { return fallback; }
};
const writeJSON = (file, data) =>
  fs.writeFileSync(path.join(__dirname, file), JSON.stringify(data, null, 2));

// products.json can be [ ... ] or { "products": [ ... ] }
const loadProducts = () => {
  const d = readJSON("products.json", []);
  return Array.isArray(d) ? d : d.products || [];
};
const saveProducts = (list) => {
  const d = readJSON("products.json", []);
  writeJSON("products.json", Array.isArray(d) ? list : { ...d, products: list });
};
const getProduct = (id) => loadProducts().find((p) => Number(p.id) === Number(id));

const loadOrders = () => readJSON("orders.json", []);
const saveOrders = (o) => writeJSON("orders.json", o);

// ---------- 1. Products + reviews ----------
app.get("/api/products", (req, res) => res.json(loadProducts()));

app.post("/api/products/:id/reviews", (req, res) => {
  const p = getProduct(req.params.id);
  if (!p) return res.status(404).json({ error: "Product not found" });
  const { rating, title, body, author } = req.body || {};
  const r = Number(rating);
  if (!(r >= 1 && r <= 5) || !title || !body || String(body).length < 10 || !author)
    return res.status(400).json({ error: "Please fill in all review fields." });

  const pending = readJSON("reviews-pending.json", []);
  pending.push({
    productId: p.id,
    rating: r,
    title: String(title).slice(0, 80),
    body: String(body).slice(0, 1000),
    author: String(author).slice(0, 60),
    createdAt: new Date().toISOString(),
  }); // held for moderation, not shown publicly
  writeJSON("reviews-pending.json", pending);
  res.json({ ok: true });
});

// ---------- 2. Orders ----------
// Total is ALWAYS computed here from products.json, never from the browser
function buildOrder(body) {
  const c = (body && body.customer) || {};
  if (!c.name || !/^[0-9]{10}$/.test(c.phone || "") || !c.address)
    throw new Error("Invalid customer details");
  if (!Array.isArray(body.items) || !body.items.length) throw new Error("Cart is empty");

  let total = 0;
  const items = body.items.map(({ id, qty }) => {
    const p = getProduct(id);
    qty = Number(qty);
    if (!p || !Number.isInteger(qty) || qty < 1) throw new Error("Invalid item");
    if (qty > p.stock) throw new Error(p.name + ": not enough stock");
    total += p.price * qty;
    return { id: p.id, name: p.name, price: p.price, qty };
  });
  return {
    customer: { name: String(c.name), phone: c.phone, address: String(c.address) },
    items,
    total,
  };
}

// Reduce stock once per order
function reduceStock(order) {
  if (order.stockReduced) return;
  const list = loadProducts();
  for (const it of order.items) {
    const p = list.find((x) => Number(x.id) === Number(it.id));
    if (p) p.stock = Math.max(0, p.stock - it.qty);
  }
  saveProducts(list);
  order.stockReduced = true;
}

// Cash on Delivery
app.post("/api/cod", (req, res) => {
  try {
    const o = buildOrder(req.body);
    const order = {
      id: "ord_" + crypto.randomBytes(6).toString("hex"),
      method: "COD",
      status: "COD_PENDING", // mark PAID manually on delivery
      ...o,
      createdAt: new Date().toISOString(),
    };
    reduceStock(order);
    const all = loadOrders();
    all.push(order);
    saveOrders(all);
    res.json({ ok: true, orderId: order.id });
  } catch (e) {
    res.status(400).json({ ok: false, error: e.message });
  }
});

// UPI / Card: create Razorpay order
app.post("/api/create-order", async (req, res) => {
  try {
    const o = buildOrder(req.body);
    const r = await rzp.orders.create({
      amount: Math.round(o.total * 100), // paise
      currency: "INR",
      receipt: "rcpt_" + Date.now(),
    });
    const all = loadOrders();
    all.push({ id: r.id, method: "ONLINE", status: "CREATED", ...o, createdAt: new Date().toISOString() });
    saveOrders(all);
    res.json({ ok: true, orderId: r.id, amount: r.amount, key: process.env.RAZORPAY_KEY_ID });
  } catch (e) {
    console.error(e);
    res.status(400).json({ ok: false, error: e.message || "Could not create order" });
  }
});

// Verify payment signature
app.post("/api/verify", (req, res) => {
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body || {};
  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature)
    return res.status(400).json({ ok: false, error: "Missing fields" });

  const expected = crypto
    .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
    .update(razorpay_order_id + "|" + razorpay_payment_id)
    .digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(razorpay_signature);
  const valid = a.length === b.length && crypto.timingSafeEqual(a, b);

  const all = loadOrders();
  const order = all.find((x) => x.id === razorpay_order_id);
  if (!order) return res.status(404).json({ ok: false, error: "Order not found" });

  if (valid) {
    order.status = "PAID";
    order.paymentId = razorpay_payment_id;
    reduceStock(order);
  } else if (order.status !== "PAID") {
    order.status = "FAILED";
  }
  saveOrders(all);
  res.status(valid ? 200 : 400).json({ ok: valid, orderId: order.id });
});

// ---------- 3. Webhook (backup if the user closes the tab after paying) ----------
// Testing: `npx ngrok http 3000`, then Razorpay Dashboard > Webhooks >
// https://<ngrok-url>/api/webhook  events: payment.captured, payment.failed
// Put the webhook secret in .env as RAZORPAY_WEBHOOK_SECRET
app.post("/api/webhook", (req, res) => {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) return res.sendStatus(200);

  const sig = req.headers["x-razorpay-signature"] || "";
  const expected = crypto.createHmac("sha256", secret).update(req.body).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(sig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.sendStatus(400);

  const evt = JSON.parse(req.body.toString());
  const p = evt.payload && evt.payload.payment && evt.payload.payment.entity;
  if (p) {
    const all = loadOrders();
    const order = all.find((x) => x.id === p.order_id);
    if (order) {
      if (evt.event === "payment.captured") {
        order.status = "PAID";
        order.paymentId = p.id;
        reduceStock(order);
      } else if (evt.event === "payment.failed" && order.status !== "PAID") {
        order.status = "FAILED";
      }
      saveOrders(all);
    }
  }
  res.sendStatus(200);
});

app.listen(PORT, () => console.log("NOVA running at http://localhost:" + PORT));
