// Uses globals from script.js: state, apiFetch, renderCart, saveStore
const $ = (s) => document.querySelector(s);
const dlg = $("#checkoutDialog");
const form = $("#checkoutForm");
const statusEl = $("#coStatus");
const submitBtn = form.querySelector('button[type="submit"]');

const getTotal = () => Number($("#cartTotal").textContent.replace(/[^\d.]/g, "")) || 0;
const getItems = () => Object.entries(state.cart).map(([id, qty]) => ({ id: Number(id), qty }));

const post = async (url, body) => {
  const r = await apiFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || data.ok === false) throw new Error(data.error || "Request failed");
  return data;
};

const setBusy = (b) => (submitBtn.disabled = b);

const done = (orderId, msg) => {
  state.cart = {};
  saveStore();
  renderCart();
  dlg.close();
  $("#thanksMsg").textContent = msg;
  $("#thanksOrder").textContent = "Order ID: " + orderId;
  $("#thanksDialog").showModal(); // OK button closes it (data-close-dialog)
};

$("#checkoutButton").addEventListener("click", () => {
  if (!getTotal()) return;
  closePanels();
  $("#coTotal").textContent = "₹" + getTotal().toLocaleString("en-IN");
  statusEl.textContent = "";
  setBusy(false);
  dlg.showModal();
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const d = Object.fromEntries(new FormData(form));
  const payload = { customer: { name: d.name, phone: d.phone, address: d.address }, items: getItems() };
  setBusy(true);
  statusEl.textContent = "Please wait...";

  try {
    if (d.pay === "cod") {
      const res = await post("/api/cod", payload);
      done(res.orderId, "Order placed. Pay on delivery.");
      return setBusy(false);
    }

    const order = await post("/api/create-order", payload);
    const rzp = new Razorpay({
      key: order.key,
      order_id: order.orderId,
      amount: order.amount,
      currency: "INR",
      name: "NOVA",
      description: "Order payment",
      prefill: { name: d.name, contact: d.phone },
      handler: async (r) => {
        try {
          await post("/api/verify", r);
          done(order.orderId, "Payment successful.");
        } catch (err) {
          statusEl.textContent = "Verification failed: " + err.message;
        }
        setBusy(false);
      },
      modal: { ondismiss: () => { statusEl.textContent = "Payment cancelled"; setBusy(false); } },
    });
    rzp.on("payment.failed", (r) => { statusEl.textContent = "Failed: " + r.error.description; setBusy(false); });
    rzp.open();
  } catch (err) {
    statusEl.textContent = "Error: " + err.message;
    setBusy(false);
  }
});
