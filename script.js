const state = { products: [], category: 'All', query: '', sort: 'featured', maxPrice: 50000, minRating: 0, inStock: false, cart: readStore('nova-cart', {}), wishlist: readStore('nova-wishlist', []) };
const localPreview = location.protocol === 'file:' || ['localhost', '127.0.0.1'].includes(location.hostname) && location.port !== '3000';
const apiBase = localPreview ? 'http://localhost:3000' : '';
const apiFetch = (url, options) => fetch(`${apiBase}${url}`, options);
const money = value => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(value);
const escapeHTML = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
function readStore(key, fallback) { try { const data = JSON.parse(localStorage.getItem(key)); return data ?? fallback; } catch { return fallback; } }
function saveStore() { localStorage.setItem('nova-cart', JSON.stringify(state.cart)); localStorage.setItem('nova-wishlist', JSON.stringify(state.wishlist)); }
function productById(id) { return state.products.find(product => product.id === Number(id)); }
function stars(rating) { return `<span class="stars" aria-label="${rating} out of 5 stars">★★★★★</span><span class="rating-number">${Number(rating).toFixed(1)}</span>`; }

async function readApiResponse(response, action) {
  const raw = await response.text();
  let payload = null;
  try { payload = raw ? JSON.parse(raw) : null; } catch { /* Report a useful API error below. */ }
  if (!payload || typeof payload !== 'object') {
    if (!response.ok) throw new Error(`${action} failed (HTTP ${response.status}). Make sure NOVA is running from this project, then refresh.`);
    throw new Error(`NOVA returned an empty response while ${action.toLowerCase()}. Restart the server and try again.`);
  }
  if (!response.ok) throw new Error(payload.error || `${action} failed (HTTP ${response.status}).`);
  return payload;
}

async function loadProducts() {
  const grid = document.getElementById('productGrid');
  grid.innerHTML = '<p class="empty-state">Loading the collection…</p>';
  try {
    const response = await apiFetch('/api/products');
    state.products = await readApiResponse(response, 'Loading products');
    renderCategories(); renderProducts(); renderCart(); renderWishlist();
  } catch (error) {
    if (Array.isArray(window.NOVA_PRODUCTS) && window.NOVA_PRODUCTS.length) {
      state.products = window.NOVA_PRODUCTS;
      renderCategories(); renderProducts(); renderCart(); renderWishlist();
      const notice = document.createElement('p');
      notice.className = 'catalog-notice';
      notice.textContent = 'Showing the saved catalog. Start NOVA with npm start for live stock and checkout.';
      grid.before(notice);
      return;
    }
    grid.innerHTML = '<p class="empty-state">Catalog unavailable. Open NOVA at http://localhost:3000 while its server is running.</p>';
  }
}

function renderCategories() {
  const categories = ['All', ...new Set(state.products.map(product => product.category))];
  document.getElementById('categoryList').innerHTML = categories.map(category => `<button class="category-btn ${state.category === category ? 'active' : ''}" data-category="${escapeHTML(category)}">${escapeHTML(category)}<span>${category === 'All' ? state.products.length : state.products.filter(p => p.category === category).length}</span></button>`).join('');
}

function renderProducts() {
  const search = state.query.trim().toLowerCase();
  let list = state.products.filter(product => (state.category === 'All' || product.category === state.category) && (product.name.toLowerCase().includes(search) || product.category.toLowerCase().includes(search) || product.description.toLowerCase().includes(search)) && product.price <= state.maxPrice && product.rating >= state.minRating && (!state.inStock || product.stock > 0));
  if (state.sort === 'price-asc') list.sort((a, b) => a.price - b.price);
  if (state.sort === 'price-desc') list.sort((a, b) => b.price - a.price);
  if (state.sort === 'rating') list.sort((a, b) => b.rating - a.rating);
  if (state.sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name));
  document.getElementById('resultCount').textContent = `${list.length} ${list.length === 1 ? 'piece' : 'pieces'} to discover`;
  document.getElementById('productGrid').innerHTML = list.length ? list.map(product => `<article class="product-card"><button class="wishlist-toggle ${state.wishlist.includes(product.id) ? 'saved' : ''}" data-wishlist="${product.id}" aria-label="${state.wishlist.includes(product.id) ? 'Remove from' : 'Add to'} wishlist">${state.wishlist.includes(product.id) ? '♥' : '♡'}</button><button class="product-image-button" data-detail="${product.id}" aria-label="View ${escapeHTML(product.name)} details"><img src="${escapeHTML(product.image)}" alt="${escapeHTML(product.name)}" loading="lazy"></button><div class="product-info"><p class="product-category">${escapeHTML(product.category)}</p><button class="product-title" data-detail="${product.id}">${escapeHTML(product.name)}</button><div class="rating-line">${stars(product.rating)} <span class="review-count">(${product.reviewCount})</span></div><div class="product-bottom"><strong>${money(product.price)}</strong><button class="add-cart" data-add="${product.id}" ${product.stock < 1 ? 'disabled' : ''}>${product.stock < 1 ? 'Sold out' : 'Add to bag'}</button></div></div></article>`).join('') : '<p class="empty-state">No products match these filters. Try adjusting your search.</p>';
}

function renderCart() {
  const items = Object.entries(state.cart).map(([id, quantity]) => ({ product: productById(id), quantity })).filter(item => item.product);
  const count = items.reduce((sum, item) => sum + item.quantity, 0), total = items.reduce((sum, item) => sum + item.product.price * item.quantity, 0);
  document.getElementById('cartCount').textContent = count;
  document.getElementById('cartTotal').textContent = money(total);
  document.getElementById('cartItems').innerHTML = items.length ? items.map(({ product, quantity }) => `<article class="panel-item"><img src="${escapeHTML(product.image)}" alt=""><div class="panel-item-info"><strong>${escapeHTML(product.name)}</strong><span>${money(product.price)}</span><div class="quantity"><button data-quantity="${product.id}" data-delta="-1" aria-label="Decrease quantity">−</button><span>${quantity}</span><button data-quantity="${product.id}" data-delta="1" aria-label="Increase quantity">+</button><button class="remove-item" data-remove="${product.id}">Remove</button></div></div></article>`).join('') : '<p class="empty-state">Your bag is waiting for something lovely.</p>';
  document.getElementById('checkoutButton').disabled = !items.length;
}

function renderWishlist() {
  const products = state.wishlist.map(productById).filter(Boolean);
  document.getElementById('wishlistCount').textContent = products.length;
  document.getElementById('wishlistItems').innerHTML = products.length ? products.map(product => `<article class="panel-item"><img src="${escapeHTML(product.image)}" alt=""><div class="panel-item-info"><strong>${escapeHTML(product.name)}</strong><span>${money(product.price)}</span><button class="small-action" data-add="${product.id}">Add to bag</button></div></article>`).join('') : '<p class="empty-state">Save the pieces you love and find them here.</p>';
}

function changeQuantity(id, delta) {
  const product = productById(id); if (!product) return;
  const next = (state.cart[id] || 0) + delta;
  if (next <= 0) delete state.cart[id]; else if (next <= product.stock) state.cart[id] = next; else showToast('That is all the stock currently available.');
  saveStore(); renderCart();
}

function addToCart(id) {
  const product = productById(id); if (!product) return;
  if ((state.cart[id] || 0) >= product.stock) return showToast('That is all the stock currently available.');
  state.cart[id] = (state.cart[id] || 0) + 1; saveStore(); renderCart(); showToast(`${product.name} added to your bag.`);
}

function toggleWishlist(id) { const productId = Number(id); state.wishlist = state.wishlist.includes(productId) ? state.wishlist.filter(item => item !== productId) : [...state.wishlist, productId]; saveStore(); renderWishlist(); renderProducts(); }
function openPanel(id) { document.getElementById(id).classList.add('open'); document.getElementById('scrim').classList.add('visible'); document.getElementById(id).setAttribute('aria-hidden', 'false'); }
function closePanels() { document.querySelectorAll('.side-panel').forEach(panel => { panel.classList.remove('open'); panel.setAttribute('aria-hidden', 'true'); }); document.getElementById('scrim').classList.remove('visible'); }
function showToast(message) { const toast = document.getElementById('toast'); toast.textContent = message; toast.classList.add('visible'); setTimeout(() => toast.classList.remove('visible'), 2600); }

function openProduct(id) {
  const product = productById(id); if (!product) return;
  document.getElementById('productDetail').innerHTML = `<img class="detail-image" src="${escapeHTML(product.image)}" alt="${escapeHTML(product.name)}"><div class="detail-copy"><p class="eyebrow">${escapeHTML(product.category)}</p><h2>${escapeHTML(product.name)}</h2><div class="rating-line">${stars(product.rating)} <span class="review-count">${product.rating} · ${product.reviewCount} reviews</span></div><p class="detail-price">${money(product.price)}</p><p class="detail-description">${escapeHTML(product.description)}</p><p class="stock-note">${product.stock > 0 ? `${product.stock} available` : 'Currently sold out'}</p><button class="primary-button" data-add="${product.id}" ${product.stock < 1 ? 'disabled' : ''}>Add to bag <span>→</span></button><section class="reviews"><h3>Customer reviews</h3>${product.reviews.map(review => `<article class="review"><div>${stars(review.rating)} <strong>${escapeHTML(review.title)}</strong></div><p>${escapeHTML(review.body)}</p><small>${escapeHTML(review.author)}</small></article>`).join('')}<form class="review-form" id="reviewForm"><h3>Share your experience</h3><label>Your rating<select name="rating" required><option value="5">5 stars</option><option value="4">4 stars</option><option value="3">3 stars</option><option value="2">2 stars</option><option value="1">1 star</option></select></label><label>Title<input name="title" required maxlength="80"></label><label>Your review<textarea name="body" required minlength="10" maxlength="1000" rows="3"></textarea></label><label>Your name<input name="author" required maxlength="60"></label><button class="secondary-button">Submit review</button><p class="tiny muted">Reviews are held for moderation before appearing publicly.</p></form></section></div>`;
  document.getElementById('productDialog').showModal();
}

async function submitReview(event) {
  event.preventDefault(); const form = event.target, productId = Number(document.querySelector('#productDetail [data-add]')?.dataset.add);
  if (!productId) return;
  const data = Object.fromEntries(new FormData(form));
  try { const response = await apiFetch(`/api/products/${productId}/reviews`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }); await readApiResponse(response, 'Submitting review'); form.reset(); showToast('Thank you! Your review is awaiting moderation.'); }
  catch (error) { showToast(error.message); }
}

document.addEventListener('click', event => {
  const target = event.target.closest('button'); if (!target) return;
  if (target.dataset.category) { state.category = target.dataset.category; renderCategories(); renderProducts(); }
  if (target.dataset.add) addToCart(target.dataset.add);
  if (target.dataset.wishlist) toggleWishlist(target.dataset.wishlist);
  if (target.dataset.detail) openProduct(target.dataset.detail);
  if (target.dataset.quantity) changeQuantity(target.dataset.quantity, Number(target.dataset.delta));
  if (target.dataset.remove) { delete state.cart[target.dataset.remove]; saveStore(); renderCart(); }
  if (target.hasAttribute('data-close-panel')) closePanels();
  if (target.hasAttribute('data-close-dialog')) target.closest('dialog').close();
});

document.getElementById('categoryList').addEventListener('click', event => { const button = event.target.closest('[data-category]'); if (!button) return; state.category = button.dataset.category; renderCategories(); renderProducts(); });
document.getElementById('searchInput').addEventListener('input', event => { state.query = event.target.value; renderProducts(); });
document.getElementById('sortSelect').addEventListener('change', event => { state.sort = event.target.value; renderProducts(); });
document.getElementById('priceFilter').addEventListener('input', event => { state.maxPrice = Number(event.target.value); document.getElementById('priceOutput').textContent = money(state.maxPrice); renderProducts(); });
document.getElementById('ratingFilter').addEventListener('change', event => { state.minRating = Number(event.target.value); renderProducts(); });
document.getElementById('inStockFilter').addEventListener('change', event => { state.inStock = event.target.checked; renderProducts(); });
document.getElementById('clearFilters').addEventListener('click', () => { state.category = 'All'; state.query = ''; state.sort = 'featured'; state.maxPrice = 50000; state.minRating = 0; state.inStock = false; document.getElementById('searchInput').value = ''; document.getElementById('sortSelect').value = 'featured'; document.getElementById('priceFilter').value = 50000; document.getElementById('priceOutput').textContent = money(50000); document.getElementById('ratingFilter').value = '0'; document.getElementById('inStockFilter').checked = false; renderCategories(); renderProducts(); });
document.getElementById('cartButton').addEventListener('click', () => openPanel('cartPanel'));
document.getElementById('wishlistButton').addEventListener('click', () => openPanel('wishlistPanel'));
document.getElementById('scrim').addEventListener('click', closePanels);
// Checkout is handled by checkout.js (popup with UPI / Card / COD)
document.getElementById('productDetail').addEventListener('submit', event => { if (event.target.id === 'reviewForm') submitReview(event); });
document.getElementById('searchToggle').addEventListener('click', () => { document.getElementById('searchInput').focus(); document.getElementById('searchInput').scrollIntoView({ behavior: 'smooth', block: 'center' }); });
document.getElementById('year').textContent = new Date().getFullYear();
loadProducts();