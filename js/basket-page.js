// Quote basket page — static version
(function () {
  'use strict';

  var productBase = 'product.html?slug=';
  renderBasket();
  bindClear();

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
    document.getElementById('basketItemsHeading').textContent = 'Your items (' + items.length + ')';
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

  function genRef() {
    var d = new Date();
    var date = d.toISOString().slice(0, 10).replace(/-/g, '');
    var rand = Math.floor(1000 + Math.random() * 9000);
    return 'TG-' + date + '-' + rand;
  }

  document.getElementById('quoteForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var errorEl = document.getElementById('quoteFormError');
    var items = window.TGBasket.getItems();
    errorEl.textContent = '';
    if (!items.length) { errorEl.textContent = 'Your quote list is empty.'; return; }

    var name = document.getElementById('custName').value.trim();
    var email = document.getElementById('custEmail').value.trim();
    var phone = document.getElementById('custPhone').value.trim();
    if (!name) { errorEl.textContent = 'Please enter your name.'; return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { errorEl.textContent = 'Please enter a valid email address.'; return; }
    if (phone.replace(/\D/g, '').length < 9) { errorEl.textContent = 'Please enter a phone number.'; return; }
    if (!document.getElementById('privacyAccepted').checked) { errorEl.textContent = 'Please confirm you have read the privacy notice.'; return; }

    var via = (e.submitter && e.submitter.value) || 'whatsapp';
    var submitBtn = e.submitter || document.getElementById('submitBtn');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Opening…';

    var branding = (document.querySelector('input[name="branding"]:checked') || {}).value || 'unsure';
    var brandingLabel = { branded: 'Branded with your logo', unsure: 'Not sure yet', unbranded: 'Unbranded' }[branding];
    var ref = genRef();
    var company = document.getElementById('custCompany').value.trim();
    var address = document.getElementById('custAddress').value.trim();
    var date = document.getElementById('custDate').value;
    var notes = document.getElementById('custNotes').value.trim();

    var itemLines = items.map(function (item, i) {
      var parts = [(i + 1) + '. ' + item.product_name, 'Qty: ' + item.quantity];
      if (item.variant_code || item.product_code) parts.push('Code: ' + (item.variant_code || item.product_code));
      if (item.colour) parts.push('Colour: ' + item.colour);
      if (item.size) parts.push('Size: ' + item.size);
      if (item.branding_method) parts.push('Branding: ' + item.branding_method);
      if (item.notes) parts.push('Notes: ' + item.notes);
      return parts.join(' | ');
    }).join('\n');

    var body = 'QUOTE REQUEST: ' + ref + '\n\n' +
      'Customer: ' + name + '\nEmail: ' + email + '\nPhone: ' + phone +
      (company ? '\nCompany: ' + company : '') +
      (address ? '\nDelivery: ' + address : '') +
      (date ? '\nRequired by: ' + date : '') +
      '\nBranding: ' + brandingLabel +
      '\nMarketing consent: ' + (document.getElementById('marketingConsent').checked ? 'Yes' : 'No') +
      '\n\nITEMS:\n' + itemLines +
      (notes ? '\n\nNotes: ' + notes : '');

    var savedQuotes = JSON.parse(localStorage.getItem('tg_quotes') || '[]');
    savedQuotes.push({ ref: ref, date: new Date().toISOString() });
    localStorage.setItem('tg_quotes', JSON.stringify(savedQuotes));

    if (via === 'email') {
      window.location.href = 'mailto:' + window.TGContact.email + '?subject=' +
        encodeURIComponent('Quote Request ' + ref) + '&body=' + encodeURIComponent(body);
    } else {
      window.TGContact.openWhatsApp('Hi Tree Grows, please quote me for the following:\n\n' + body);
    }

    setTimeout(function () {
      window.TGBasket.clear();
      document.getElementById('basketContent').hidden = true;
      document.getElementById('emptyBasket').hidden = true;
      document.getElementById('successMessage').hidden = false;
      document.getElementById('quoteRef').textContent = ref;
    }, 500);
  });

  function money(value) {
    return 'R ' + Number(value).toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function esc(str) { var d = document.createElement('div'); d.textContent = str || ''; return d.innerHTML; }
  function escAttr(str) { return String(str || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); }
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
