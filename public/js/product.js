// Product detail page
(function () {
  'use strict';

  var params = new URLSearchParams(window.location.search);
  var slug = params.get('slug');
  if (!slug) { window.location.href = '/catalogue.html'; return; }

  var categoryIcons = {
    'printing': '🖨️', 'branded-apparel': '👕', 'promotional-gifts': '🎁',
    'graduation-gowns': '🎓', 'signage-displays': '🏷️', 'packaging': '📦'
  };

  fetch('/api/products/' + encodeURIComponent(slug))
    .then(function (r) { if (!r.ok) throw new Error(); return r.json(); })
    .then(renderProduct)
    .catch(function () {
      document.getElementById('productDetail').innerHTML =
        '<div class="loading">Product not found. <a href="/catalogue.html" style="color:#16a34a">Back to catalogue</a></div>';
    });

  function unique(list) {
    return list.filter(function (v, i) { return v && list.indexOf(v) === i; });
  }

  function selectHtml(id, label, placeholder, values) {
    if (!values.length) return '';
    return '<div class="option-group"><label for="' + id + '">' + label + '</label><select id="' + id + '">' +
      '<option value="">' + placeholder + '</option>' +
      values.map(function (v) { return '<option value="' + esc(v) + '">' + esc(v) + '</option>'; }).join('') +
      '</select></div>';
  }

  function renderProduct(product) {
    document.title = product.name + ' — Tree Grows Ltd';
    document.getElementById('breadcrumbProduct').textContent = product.name;

    var variants = product.variants || [];
    var hasVariants = variants.length > 0;
    var colours = hasVariants ? unique(variants.map(function (v) { return v.colour; })) : product.colours;
    var sizes = hasVariants ? unique(variants.map(function (v) { return v.size; })) : product.sizes;
    var images = (product.images && product.images.length ? product.images : (product.image_url ? [product.image_url] : []))
      .map(safeUrl).filter(Boolean);

    var imageHtml = images.length
      ? '<div class="product-image has-photo"><img id="mainImage" src="' + esc(images[0]) + '" alt="' + esc(product.name) + '"/></div>' +
        (images.length > 1
          ? '<div class="product-thumbs">' + images.slice(0, 8).map(function (src, i) {
              return '<button type="button" aria-label="Show product photo ' + (i + 1) + '" aria-pressed="' + (i === 0) + '" class="thumb' + (i === 0 ? ' active' : '') + '" data-src="' + esc(src) + '"><img src="' + esc(src) + '" alt="" loading="lazy"/></button>';
            }).join('') + '</div>'
          : '')
      : '<div class="product-image">' + (categoryIcons[product.category_slug] || '📦') + '</div>';

    document.getElementById('productDetail').innerHTML =
      '<div>' + imageHtml + '</div>' +
      '<div class="product-info">' +
        '<div class="product-cat">' + esc(product.category_name) + (product.external_code ? ' · Code ' + esc(product.external_code) : '') + '</div>' +
        '<h1>' + esc(product.name) + '</h1>' +
        '<p class="product-desc">' + esc(product.description || product.short_description || '') + '</p>' +
        '<div class="price-tag" id="priceTag">' + (product.price_from ? 'From R' + product.price_from.toFixed(2) + ' per unit' : 'Price on quotation') + '</div>' +
        (product.min_quantity > 1 ? '<p style="font-size:.85rem;color:#6b7280;margin-bottom:1rem">Minimum quantity: ' + product.min_quantity + '</p>' : '') +
        selectHtml('optColour', 'Colour', 'Select colour', colours) +
        selectHtml('optSize', 'Size', 'Select size', sizes) +
        selectHtml('optBranding', 'Branding Method', 'Select method', product.branding_methods) +
        '<p class="stock-note" id="stockNote" aria-live="polite"></p>' +
        '<div class="option-group"><label for="optQty">Quantity</label><input type="number" id="optQty" min="' + product.min_quantity + '" value="' + product.min_quantity + '"/></div>' +
        '<div class="option-group"><label for="optNotes">Notes (optional)</label><textarea id="optNotes" rows="2" placeholder="Special requirements, logo details, etc."></textarea></div>' +
        '<p class="form-error" id="optionError" role="alert"></p>' +
        '<button class="btn btn-primary btn-lg add-to-basket-btn" id="addToBasketBtn">Add to Quote Basket</button>' +
        (safeUrl(product.branding_guide_url) ? '<p style="margin-top:1rem;font-size:.85rem"><a href="' + esc(safeUrl(product.branding_guide_url)) + '" target="_blank" rel="noopener noreferrer" style="color:#16a34a;font-weight:600">Download branding guide</a></p>' : '') +
      '</div>';

    var colourSel = document.getElementById('optColour');
    var sizeSel = document.getElementById('optSize');

    function selectedVariant() {
      if (!hasVariants) return null;
      var colour = colourSel ? colourSel.value : null;
      var size = sizeSel ? sizeSel.value : null;
      return variants.find(function (v) {
        return (!colourSel || v.colour === colour) && (!sizeSel || v.size === size);
      }) || null;
    }

    function refreshVariant() {
      if (!hasVariants) return;
      // Only offer sizes that exist in the chosen colour
      if (colourSel && sizeSel) {
        var available = variants.filter(function (v) { return !colourSel.value || v.colour === colourSel.value; })
          .map(function (v) { return v.size; });
        Array.prototype.forEach.call(sizeSel.options, function (opt) {
          if (opt.value) opt.disabled = available.indexOf(opt.value) === -1;
        });
        if (sizeSel.selectedOptions[0] && sizeSel.selectedOptions[0].disabled) sizeSel.value = '';
      }

      var v = selectedVariant();
      var note = document.getElementById('stockNote');
      if (!v) { note.textContent = ''; note.className = 'stock-note'; return; }
      if (v.image_url) setMainImage(v.image_url);
      if (v.price) document.getElementById('priceTag').textContent = 'R' + v.price.toFixed(2) + ' per unit (before branding)';
      if (v.stock == null) { note.textContent = ''; note.className = 'stock-note'; }
      else if (v.stock > 0) { note.textContent = v.stock.toLocaleString('en-ZA') + ' in stock'; note.className = 'stock-note in-stock'; }
      else { note.textContent = 'Currently out of stock. Request a quote and we will confirm lead times.'; note.className = 'stock-note out-of-stock'; }
    }

    var pendingPhoto = 0;
    function setMainImage(src) {
      var request = ++pendingPhoto;
      var img = document.getElementById('mainImage');
      if (!img || img.getAttribute('src') === src) return;
      src = safeUrl(src);
      if (!src) return;
      var next = new Image();
      next.alt = img.alt;
      next.id = img.id;
      next.onload = function () {
        if (request !== pendingPhoto) return;
        // Only swap once the new photo is available; keep the old one on failure.
        img.replaceWith(next);
        next.classList.add('store-enter');
        document.querySelectorAll('.product-thumbs .thumb').forEach(function (b) {
          var selected = b.dataset.src === src;
          b.classList.toggle('active', selected);
          b.setAttribute('aria-pressed', String(selected));
        });
      };
      next.src = src;
    }

    if (colourSel) colourSel.addEventListener('change', refreshVariant);
    if (sizeSel) sizeSel.addEventListener('change', refreshVariant);
    refreshVariant();

    document.querySelectorAll('.product-thumbs .thumb').forEach(function (btn) {
      btn.addEventListener('click', function () {
        setMainImage(btn.dataset.src);
      });
    });

    // Add to basket
    document.getElementById('addToBasketBtn').addEventListener('click', function () {
      var branding = document.getElementById('optBranding');
      var qty = parseInt(document.getElementById('optQty').value, 10) || product.min_quantity;
      var notes = document.getElementById('optNotes').value.trim();
      var errorEl = document.getElementById('optionError');
      var variant = selectedVariant();

      if (hasVariants && !variant) {
        errorEl.textContent = 'Please choose ' + [colourSel && 'a colour', sizeSel && 'a size'].filter(Boolean).join(' and ') + '.';
        return;
      }
      if (qty < product.min_quantity) {
        errorEl.textContent = 'The minimum order for this item is ' + product.min_quantity + '.';
        return;
      }
      errorEl.textContent = '';

      window.TGBasket.addItem({
        product_id: product.id,
        product_name: product.name,
        slug: product.slug,
        product_code: product.external_code || null,
        variant_code: variant ? variant.full_code : null,
        image_url: (variant && variant.image_url) || product.image_url || (product.images && product.images[0]) || null,
        unit_price: (variant && variant.price) || product.price_from || null,
        min_quantity: product.min_quantity || 1,
        quantity: qty,
        colour: colourSel ? colourSel.value : null,
        size: sizeSel ? sizeSel.value : null,
        branding_method: branding ? branding.value : null,
        notes: notes || null,
      });

      var btn = document.getElementById('addToBasketBtn');
      btn.textContent = '✓ Added to Basket!';
      btn.style.background = '#059669';
      setTimeout(function () {
        btn.textContent = 'Add to Quote Basket';
        btn.style.background = '';
      }, 2000);
    });

    // Related products
    if (product.related && product.related.length) {
      document.getElementById('relatedSection').style.display = 'block';
      document.getElementById('relatedGrid').innerHTML = product.related.map(function (r) {
        return '<div class="product-card">' +
          (safeUrl(r.image_url) ? '<a href="/product.html?slug=' + encodeURIComponent(r.slug) + '" class="card-image"><img src="' + esc(safeUrl(r.image_url)) + '" alt="' + esc(r.name) + '" loading="lazy"/></a>' : '') +
          '<h3>' + esc(r.name) + '</h3>' +
          '<div class="card-desc">' + esc(r.short_description || '') + '</div>' +
          (r.price_from ? '<div class="card-price">From R' + r.price_from.toFixed(2) + '</div>' : '') +
          '<div class="card-actions"><a href="/product.html?slug=' + encodeURIComponent(r.slug) + '" class="btn btn-outline" style="flex:1;font-size:.85rem">View Details</a></div>' +
        '</div>';
      }).join('');
    }
  }

  function esc(str) {
    var d = document.createElement('div');
    d.textContent = str || '';
    return d.innerHTML.replace(/"/g, '&quot;');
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
