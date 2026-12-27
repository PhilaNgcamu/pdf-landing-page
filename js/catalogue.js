// Catalogue page — uses static data (no server needed)
(function () {
  'use strict';

  var allProducts = window.TGData.products;
  var categories = window.TGData.categories;
  var currentCategory = '';
  var searchTimeout = null;

  renderCategoryFilters(categories);
  renderProducts(allProducts);

  function renderCategoryFilters(categories) {
    var container = document.getElementById('categoryFilters');
    categories.forEach(function (cat) {
      var btn = document.createElement('button');
      btn.className = 'cat-btn';
      btn.setAttribute('aria-pressed', 'false');
      btn.dataset.category = cat.slug;
      btn.textContent = cat.icon + ' ' + cat.name;
      container.appendChild(btn);
    });

    container.addEventListener('click', function (e) {
      if (!e.target.classList.contains('cat-btn') || e.target.classList.contains('active')) return;
      container.querySelectorAll('.cat-btn.active').forEach(function (b) { b.classList.remove('active'); b.setAttribute('aria-pressed', 'false'); });
      e.target.classList.add('active');
      e.target.setAttribute('aria-pressed', 'true');
      currentCategory = e.target.dataset.category || '';
      filterProducts();
    });
  }

  function filterProducts() {
    var search = document.getElementById('searchInput').value.toLowerCase().trim();
    var filtered = allProducts.filter(function (p) {
      var matchesCat = !currentCategory || p.category_slug === currentCategory;
      var matchesSearch = !search ||
        p.name.toLowerCase().includes(search) ||
        (p.short_description || '').toLowerCase().includes(search) ||
        p.category_name.toLowerCase().includes(search);
      return matchesCat && matchesSearch;
    });
    renderProducts(filtered);
  }

  document.getElementById('searchInput').addEventListener('input', function () {
    clearTimeout(searchTimeout);
    searchTimeout = setTimeout(filterProducts, 250);
  });

  function renderProducts(products) {
    var grid = document.getElementById('productsGrid');
    document.getElementById('resultCount').textContent = products.length + (products.length === 1 ? ' product' : ' products');
    if (!products.length) {
      grid.innerHTML = '<div class="loading">No products match your search.</div>';
      return;
    }

    grid.innerHTML = products.map(function (p) {
      var category = categories.find(function (c) { return c.slug === p.category_slug; });
      return '<div class="product-card">' +
        '<a href="product.html?slug=' + encodeURIComponent(p.slug) + '" class="card-image" aria-label="View ' + escAttr(p.name) + '"><span class="card-image-icon" aria-hidden="true">' + (category ? category.icon : '📦') + '</span></a>' +
        '<div class="card-cat">' + escHtml(p.category_name) + '</div>' +
        '<h3>' + escHtml(p.name) + '</h3>' +
        '<div class="card-desc">' + escHtml(p.short_description || '') + '</div>' +
        (p.price_from ? '<div class="card-price">From R' + p.price_from.toFixed(2) + '</div>' : '') +
        '<div class="card-actions">' +
          '<a href="product.html?slug=' + encodeURIComponent(p.slug) + '" class="btn btn-outline" style="font-size:.85rem">View Details</a>' +
          '<button class="btn btn-primary quick-add" data-id="' + p.id + '" data-name="' + escAttr(p.name) + '" data-slug="' + escAttr(p.slug) + '" data-price="' + (p.price_from || '') + '" data-min="' + (p.min_quantity || 1) + '" style="font-size:.85rem">+ Add to Quote</button>' +
        '</div>' +
      '</div>';
    }).join('');

    grid.querySelectorAll('.quick-add').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var minQty = parseInt(btn.dataset.min, 10) || 1;
        window.TGBasket.addItem({
          product_id: parseInt(btn.dataset.id),
          product_name: btn.dataset.name,
          slug: btn.dataset.slug || null,
          unit_price: btn.dataset.price ? parseFloat(btn.dataset.price) : null,
          min_quantity: minQty,
          quantity: minQty, colour: null, size: null, branding_method: null, notes: null,
        });
        btn.textContent = '✓ Added!';
        btn.disabled = true;
        setTimeout(function () { btn.textContent = '+ Add to Quote'; btn.disabled = false; }, 1500);
      });
    });
  }

  function escHtml(str) { var d = document.createElement('div'); d.textContent = str; return d.innerHTML; }
  function escAttr(str) { return str.replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
})();
