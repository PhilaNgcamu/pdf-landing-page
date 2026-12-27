// Catalogue page logic — server-side search and paging (the Amrod range is too large to load at once)
(function () {
  'use strict';

  var PAGE_SIZE = 24;
  var state = { category: '', search: '', page: 0, total: 0, loaded: 0, requestId: 0 };
  var searchTimeout = null;

  var grid = document.getElementById('productsGrid');
  var loadMoreBtn = document.getElementById('loadMoreBtn');
  var resultCount = document.getElementById('resultCount');

  var categoryIcons = {
    'printing': '🖨️', 'branded-apparel': '👕', 'promotional-gifts': '🎁',
    'graduation-gowns': '🎓', 'signage-displays': '🏷️', 'packaging': '📦'
  };

  fetch('/api/categories')
    .then(function (r) { return r.json(); })
    .then(renderCategoryFilters)
    .catch(function () { /* filters are optional; products still load */ });

  loadProducts(true);

  function loadProducts(reset) {
    // Keep the existing cards in place while filtering so the page doesn't jump.
    var page = reset ? 1 : state.page + 1;
    grid.setAttribute('aria-busy', 'true');
    var requestId = ++state.requestId;
    var params = new URLSearchParams({ page: page, limit: PAGE_SIZE });
    if (state.category) params.set('category', state.category);
    if (state.search) params.set('search', state.search);

    loadMoreBtn.disabled = true;
    var total;
    fetch('/api/products?' + params.toString())
      .then(function (r) {
        if (!r.ok) throw new Error();
        total = parseInt(r.headers.get('X-Total-Count'), 10) || 0;
        return r.json();
      })
      .then(function (products) {
        if (requestId !== state.requestId) return;
        grid.setAttribute('aria-busy', 'false');
        state.total = total;
        state.page = page;
        if (reset) {
          grid.innerHTML = '';
          state.loaded = 0;
        }
        if (!products.length && state.loaded === 0) {
          grid.innerHTML = '<div class="loading">No products match your search.</div>';
        }
        grid.insertAdjacentHTML('beforeend', products.map(cardHtml).join(''));
        state.loaded += products.length;
        updatePaging();
      })
      .catch(function () {
        if (requestId !== state.requestId) return;
        grid.setAttribute('aria-busy', 'false');
        if (reset) {
          resultCount.textContent = '';
          grid.innerHTML = '<div class="loading">Unable to load products. Please try again later.</div>';
          loadMoreBtn.hidden = true;
        } else {
          resultCount.textContent = 'Could not load more products. Tap Load More to retry.';
          loadMoreBtn.disabled = false;
        }
      });
  }

  function updatePaging() {
    resultCount.textContent = state.total
      ? 'Showing ' + state.loaded + ' of ' + state.total + ' product' + (state.total === 1 ? '' : 's')
      : '';
    loadMoreBtn.hidden = state.loaded >= state.total;
    loadMoreBtn.disabled = false;
  }

  loadMoreBtn.addEventListener('click', function () {
    loadProducts(false);
  });

  function renderCategoryFilters(categories) {
    var container = document.getElementById('categoryFilters');
    categories.forEach(function (cat) {
      var btn = document.createElement('button');
      btn.className = 'cat-btn';
      btn.setAttribute('aria-pressed', 'false');
      btn.dataset.category = cat.slug;
      btn.textContent = (cat.icon ? cat.icon + ' ' : '') + cat.name;
      container.appendChild(btn);
    });
  }

  document.getElementById('categoryFilters').addEventListener('click', function (e) {
    if (!e.target.classList.contains('cat-btn') || e.target.classList.contains('active')) return;
    this.querySelectorAll('.cat-btn.active').forEach(function (b) { b.classList.remove('active'); b.setAttribute('aria-pressed', 'false'); });
    e.target.classList.add('active');
    e.target.setAttribute('aria-pressed', 'true');
    state.category = e.target.dataset.category || '';
    loadProducts(true);
  });

  document.getElementById('searchInput').addEventListener('input', function () {
    var value = this.value.trim();
    clearTimeout(searchTimeout);
    searchTimeout = setTimeout(function () {
      state.search = value;
      loadProducts(true);
    }, 300);
  });

  function cardHtml(p) {
    var url = '/product.html?slug=' + encodeURIComponent(p.slug);
    var imageUrl = safeUrl(p.image_url);
    var image = imageUrl
      ? '<img src="' + escAttr(imageUrl) + '" alt="' + escAttr(p.name) + '" loading="lazy"/>'
      : '<span class="card-image-icon">' + (categoryIcons[p.category_slug] || '🎁') + '</span>';
    // Supplier items need a colour/size chosen on the product page before they can be quoted
    var action = p.variant_count > 0
      ? '<a href="' + url + '" class="btn btn-primary" style="font-size:.85rem">Choose Options</a>'
      : '<button class="btn btn-primary quick-add" data-id="' + p.id + '" data-name="' + escAttr(p.name) + '" data-slug="' + escAttr(p.slug) + '" data-code="' + escAttr(p.external_code || '') + '" data-image="' + escAttr(safeUrl(p.image_url) || '') + '" data-price="' + (p.price_from || '') + '" data-min="' + (p.min_quantity || 1) + '" style="font-size:.85rem">+ Add to Quote</button>';

    return '<div class="product-card">' +
      '<a href="' + url + '" class="card-image">' + image + '</a>' +
      '<div class="card-cat">' + escHtml(p.category_name) + '</div>' +
      '<h3>' + escHtml(p.name) + '</h3>' +
      (p.external_code ? '<div class="card-code">' + escHtml(p.external_code) + '</div>' : '') +
      '<div class="card-desc">' + escHtml(p.short_description || '') + '</div>' +
      (p.price_from ? '<div class="card-price">From R' + p.price_from.toFixed(2) + '</div>' : '<div class="card-price card-price-quote">Price on quotation</div>') +
      '<div class="card-actions">' +
        '<a href="' + url + '" class="btn btn-outline" style="font-size:.85rem">View Details</a>' +
        action +
      '</div>' +
    '</div>';
  }

  grid.addEventListener('click', function (e) {
    var btn = e.target.closest('.quick-add');
    if (!btn) return;
    var minQty = parseInt(btn.dataset.min, 10) || 1;
    window.TGBasket.addItem({
      product_id: parseInt(btn.dataset.id, 10),
      product_name: btn.dataset.name,
      slug: btn.dataset.slug || null,
      product_code: btn.dataset.code || null,
      image_url: btn.dataset.image || null,
      unit_price: btn.dataset.price ? parseFloat(btn.dataset.price) : null,
      min_quantity: minQty,
      quantity: minQty,
      colour: null,
      size: null,
      branding_method: null,
      notes: null,
    });
    btn.textContent = '✓ Added!';
    btn.disabled = true;
    setTimeout(function () {
      btn.textContent = '+ Add to Quote';
      btn.disabled = false;
    }, 1500);
  });

  function escHtml(str) {
    var d = document.createElement('div');
    d.textContent = str || '';
    return d.innerHTML;
  }

  function escAttr(str) {
    return String(str || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;');
  }

  function safeUrl(url) {
    if (!url) return '';
    var value = String(url).trim();
    if (value.charAt(0) === '/' && value.charAt(1) !== '/') return value;
    try {
      var parsed = new URL(value, window.location.origin);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.href;
    } catch (e) { /* ignore invalid URLs */ }
    return '';
  }
})();
