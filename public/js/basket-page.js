// Quote basket page — review quantities, then submit a quote request
(function () {
  'use strict';

  var productBase = '/product.html?slug=';
  hydrateItems().then(renderBasket);
  bindClear();

  function hydrateItems() {
    var items = window.TGBasket.getItems();
    var missing = items.filter(function (item) {
      return item.product_id && (!item.image_url || !item.slug || item.unit_price == null || !item.min_quantity);
    });
    if (!missing.length) return Promise.resolve();
    return Promise.all(missing.map(function (item) {
      return fetch('/api/products/id/' + encodeURIComponent(item.product_id))
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (product) {
          if (!product) return;
          item.slug = item.slug || product.slug;
          item.product_code = item.product_code || product.external_code || null;
          var variant = (product.variants || []).find(function (v) {
            return (item.variant_code && v.full_code === item.variant_code) ||
              ((!item.colour || v.colour === item.colour) && (!item.size || v.size === item.size) && (item.colour || item.size));
          });
          item.image_url = item.image_url || (variant && variant.image_url) || product.image_url || null;
          if (item.unit_price == null) {
            item.unit_price = (variant && variant.price) || product.price_from || null;
          }
          item.min_quantity = item.min_quantity || product.min_quantity || 1;
          if ((parseInt(item.quantity, 10) || 1) < item.min_quantity) item.quantity = item.min_quantity;
        })
        .catch(function () {});
    })).then(function () {
      window.TGBasket.saveItems(items);
    });
  }

  function renderBasket() {
    var items = window.TGBasket.getItems();
    var emptyEl = document.getElementById('emptyBasket');
    var contentEl = document.getElementById('basketContent');
    var successEl = document.getElementById('successMessage');

    successEl.hidden = true;

    if (!items.length) {
      emptyEl.hidden = false;
      contentEl.hidden = true;
      return;
    }

    emptyEl.hidden = true;
    contentEl.hidden = false;

    document.getElementById('basketItems').innerHTML = items.map(itemHtml).join('');
    document.getElementById('quoteSummary').innerHTML = summaryHtml(items);
    document.getElementById('basketItemsHeading').textContent =
      'Your items (' + items.length + ')';

    bindItemControls();
  }

  function itemHtml(item) {
    var qty = parseInt(item.quantity, 10) || 1;
    var min = parseInt(item.min_quantity, 10) || 1;
    var price = Number(item.unit_price);
    var hasPrice = price > 0;
    var details = [];
    var code = item.variant_code || item.product_code;
    if (code) details.push('Code: ' + code);
    if (item.colour) details.push('Colour: ' + item.colour);
    if (item.size) details.push('Size: ' + item.size);
    if (item.branding_method) details.push('Branding: ' + item.branding_method);
    if (item.notes) details.push('Notes: ' + item.notes);

    var name = esc(item.product_name);
    var title = item.slug
      ? '<a href="' + productBase + encodeURIComponent(item.slug) + '">' + name + '</a>'
      : name;
    var imageUrl = safeUrl(item.image_url);
    var media = imageUrl
      ? '<img src="' + escAttr(imageUrl) + '" alt=""/>'
      : '<span aria-hidden="true">🎁</span>';

    return '<article class="basket-item">' +
      '<div class="basket-item-media">' + media + '</div>' +
      '<div class="basket-item-info">' +
        '<h3>' + title + '</h3>' +
        (details.length ? '<div class="basket-item-meta">' + details.map(esc).join(' · ') + '</div>' : '') +
        '<div class="basket-item-price">' + (hasPrice
          ? '<strong>' + money(price) + '</strong> each, excl. VAT'
          : 'Price on quotation') + '</div>' +
        '<div class="basket-qty">' +
          '<button type="button" data-qty-step="-1" data-id="' + escAttr(item.basket_id) + '" aria-label="Decrease quantity">−</button>' +
          '<input type="number" min="' + min + '" value="' + qty + '" data-qty="' + escAttr(item.basket_id) + '" aria-label="Quantity for ' + escAttr(item.product_name) + '"/>' +
          '<button type="button" data-qty-step="1" data-id="' + escAttr(item.basket_id) + '" aria-label="Increase quantity">+</button>' +
        '</div>' +
        (min > 1 ? '<div class="basket-item-meta">Minimum order: ' + min + '</div>' : '') +
      '</div>' +
      '<div class="basket-item-side">' +
        '<div class="basket-line-total">' + (hasPrice ? money(price * qty) : 'On quote') + '</div>' +
        '<button type="button" class="basket-remove" data-remove="' + escAttr(item.basket_id) + '">Remove</button>' +
      '</div>' +
    '</article>';
  }

  function summaryHtml(items) {
    var units = items.reduce(function (sum, item) { return sum + (parseInt(item.quantity, 10) || 0); }, 0);
    var priced = items.filter(function (item) { return Number(item.unit_price) > 0; });
    var total = priced.reduce(function (sum, item) {
      return sum + Number(item.unit_price) * (parseInt(item.quantity, 10) || 0);
    }, 0);
    var totalLabel = priced.length === items.length && items.length
      ? money(total)
      : (priced.length ? money(total) + ' + items on quote' : 'On quote');

    return '<div><span>Items</span><strong>' + items.length + '</strong></div>' +
      '<div><span>Units</span><strong>' + units + '</strong></div>' +
      '<div><span>Indicative total</span><strong>' + totalLabel + '</strong></div>';
  }

  function bindItemControls() {
    document.querySelectorAll('[data-remove]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        window.TGBasket.removeItem(btn.dataset.remove);
        renderBasket();
      });
    });

    document.querySelectorAll('[data-qty-step]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var item = window.TGBasket.getItems().find(function (line) { return line.basket_id === btn.dataset.id; });
        if (!item) return;
        window.TGBasket.updateQuantity(item.basket_id, (parseInt(item.quantity, 10) || 1) + parseInt(btn.dataset.qtyStep, 10));
        renderBasket();
      });
    });

    document.querySelectorAll('[data-qty]').forEach(function (input) {
      input.addEventListener('change', function () {
        window.TGBasket.updateQuantity(input.dataset.qty, input.value);
        renderBasket();
      });
    });
  }

  function bindClear() {
    var clearBtn = document.getElementById('clearBasket');
    if (!clearBtn) return;
    clearBtn.addEventListener('click', function () {
      if (!window.TGBasket.getItems().length) return;
      if (confirm('Remove all items from your quote list?')) {
        window.TGBasket.clear();
        renderBasket();
      }
    });
  }

  document.getElementById('quoteForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var errorEl = document.getElementById('quoteFormError');
    var items = window.TGBasket.getItems();
    errorEl.textContent = '';

    if (!items.length) {
      errorEl.textContent = 'Your quote list is empty.';
      return;
    }

    var name = document.getElementById('custName').value.trim();
    var email = document.getElementById('custEmail').value.trim();
    var phone = document.getElementById('custPhone').value.trim();
    if (!name) { errorEl.textContent = 'Please enter your name.'; return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { errorEl.textContent = 'Please enter a valid email address.'; return; }
    if (phone.replace(/\D/g, '').length < 9) { errorEl.textContent = 'Please enter a phone number.'; return; }
    if (!document.getElementById('privacyAccepted').checked) { errorEl.textContent = 'Please confirm you have read the privacy notice.'; return; }

    var branding = (document.querySelector('input[name="branding"]:checked') || {}).value || 'unsure';
    var brandingLabel = { branded: 'Branded with your logo', unsure: 'Not sure yet', unbranded: 'Unbranded' }[branding];
    var notes = document.getElementById('custNotes').value.trim();
    var submitBtn = document.getElementById('submitBtn');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Submitting…';

    var payload = {
      customer: {
        name: name,
        email: email,
        phone: phone,
        company: document.getElementById('custCompany').value.trim() || null,
        address: document.getElementById('custAddress').value.trim() || null,
      },
      items: items.map(function (item) {
        return {
          product_id: item.product_id,
          product_name: item.product_name,
          variant_code: item.variant_code || item.product_code || null,
          quantity: item.quantity,
          colour: item.colour,
          size: item.size,
          branding_method: item.branding_method,
          notes: item.notes,
        };
      }),
      delivery_address: document.getElementById('custAddress').value.trim() || null,
      required_date: document.getElementById('custDate').value || null,
      notes: ['Branding: ' + brandingLabel, notes].filter(Boolean).join('\n'),
      privacy_accepted: true,
      marketing_consent: document.getElementById('marketingConsent').checked,
    };

    fetch('/api/quotes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    .then(function (r) { return r.json().then(function (data) { return { ok: r.ok, data: data }; }); })
    .then(function (result) {
      if (result.ok && result.data.success) {
        window.TGBasket.clear();
        document.getElementById('basketContent').hidden = true;
        document.getElementById('emptyBasket').hidden = true;
        document.getElementById('successMessage').hidden = false;
        document.getElementById('quoteRef').textContent = result.data.reference;
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } else {
        errorEl.textContent = result.data.error || 'Something went wrong. Please try again.';
        submitBtn.disabled = false;
        submitBtn.textContent = 'Submit quote request';
      }
    })
    .catch(function () {
      errorEl.textContent = 'Connection error. Please check your internet and try again.';
      submitBtn.disabled = false;
      submitBtn.textContent = 'Submit quote request';
    });
  });

  function money(value) {
    return 'R ' + Number(value).toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function esc(str) {
    var d = document.createElement('div');
    d.textContent = str || '';
    return d.innerHTML;
  }

  function escAttr(str) {
    return String(str || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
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
