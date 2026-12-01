// payments.js — drop next to your existing server.js
require("dotenv").config();
const express = require("express");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const Razorpay = require("razorpay");

// getProduct(id) must return { id, name, price, stock } or undefined
module.exports = function payments(getProduct) {
  const router = express.Router();
  router.use(express.json());

  const rzp = new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_KEY_SECRET,
  });

  const DB = path.join(__dirname, "orders.json");
  const load = () => (fs.existsSync(DB) ? JSON.parse(fs.readFileSync(DB)) : []);
  const save = (o) => fs.writeFileSync(DB, JSON.stringify(o, null, 2));

  // Total is ALWAYS computed here, never taken from the browser
  function buildOrder(body) {
    const c = body.customer || {};
    if (!c.name || !/^[0-9]{10}$/.test(c.phone || "") || !c.address)
      throw new Error("Invalid customer details");
    if (!Array.isArray(body.items) || !body.items.length) throw new Error("Cart is empty");

    let total = 0;
    const lines = body.items.map(({ id, qty }) => {
      const p = getProduct(Number(id));
      qty = Number(qty);
      if (!p || !Number.isInteger(qty) || qty < 1) throw new Error("Invalid item");
      if (qty > p.stock) throw new Error(p.name + ": not enough stock");
      total += p.price * qty;
      return { id: p.id, name: p.name, price: p.price, qty };
    });
    return { customer: { name: c.name, phone: c.phone, address: c.address }, items: lines, total };
  }

  // Cash on Delivery
  router.post("/cod", (req, res) => {
    try {
      const o = buildOrder(req.body);
      const order = {
        id: "ord_" + crypto.randomBytes(6).toString("hex"),
        method: "COD",
        status: "COD_PENDING",
        ...o,
        createdAt: new Date().toISOString(),
      };
      const all = load();
      all.push(order);
      save(all);
      res.json({ ok: true, orderId: order.id });
    } catch (e) {
      res.status(400).json({ ok: false, error: e.message });
    }
  });

  // UPI / Card: create Razorpay order
  router.post("/create-order", async (req, res) => {
    try {
      const o = buildOrder(req.body);
      const r = await rzp.orders.create({
        amount: Math.round(o.total * 100),
        currency: "INR",
        receipt: "rcpt_" + Date.now(),
      });
      const all = load();
      all.push({ id: r.id, method: "ONLINE", status: "CREATED", ...o, createdAt: new Date().toISOString() });
      save(all);
      res.json({ ok: true, orderId: r.id, amount: r.amount, key: process.env.RAZORPAY_KEY_ID });
    } catch (e) {
      console.error(e);
      res.status(400).json({ ok: false, error: e.message || "Could not create order" });
    }
  });

  // Verify signature
  router.post("/verify", (req, res) => {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature)
      return res.status(400).json({ ok: false, error: "Missing fields" });

    const expected = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update(razorpay_order_id + "|" + razorpay_payment_id)
      .digest("hex");
    const a = Buffer.from(expected), b = Buffer.from(razorpay_signature);
    const valid = a.length === b.length && crypto.timingSafeEqual(a, b);

    const all = load();
    const order = all.find((x) => x.id === razorpay_order_id);
    if (!order) return res.status(404).json({ ok: false, error: "Order not found" });
    order.status = valid ? "PAID" : "FAILED";
    if (valid) order.paymentId = razorpay_payment_id;
    save(all);
    res.status(valid ? 200 : 400).json({ ok: valid, orderId: order.id });
  });

  return router;
};
