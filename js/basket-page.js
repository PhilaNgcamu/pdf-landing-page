// Basket page — static version (no server needed)
(function () {
  'use strict';

  renderBasket();

  function renderBasket() {
    var items = window.TGBasket.getItems();
    var emptyEl = document.getElementById('emptyBasket');
    var contentEl = document.getElementById('basketContent');
    var successEl = document.getElementById('successMessage');
    successEl.style.display = 'none';

    if (!items.length) {
      emptyEl.style.display = 'block';
      contentEl.style.display = 'none';
      return;
    }
    emptyEl.style.display = 'none';
    contentEl.style.display = 'block';

    var itemsHtml = items.map(function (item) {
      var details = [];
      if (item.quantity > 1) details.push('Qty: ' + item.quantity);
      if (item.colour) details.push('Colour: ' + item.colour);
      if (item.size) details.push('Size: ' + item.size);
      if (item.branding_method) details.push('Branding: ' + item.branding_method);
      if (item.notes) details.push('Notes: ' + item.notes);

      return '<div class="basket-item">' +
        '<div class="basket-item-info">' +
          '<h4>' + esc(item.product_name) + '</h4>' +
          '<div class="item-details">' + details.map(esc).join(' · ') + '</div>' +
        '</div>' +
        '<div class="basket-item-actions">' +
          '<button data-remove="' + item.basket_id + '">✕ Remove</button>' +
        '</div>' +
      '</div>';
    }).join('');

    document.getElementById('basketItems').innerHTML =
      '<h3 style="margin-bottom:1rem">Items (' + items.length + ')</h3>' + itemsHtml +
      '<button id="clearBasket" style="margin-top:.5rem;background:none;border:none;color:#dc2626;font-size:.85rem;cursor:pointer;font-weight:600">Clear All Items</button>';

    document.querySelectorAll('[data-remove]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        window.TGBasket.removeItem(btn.dataset.remove);
        renderBasket();
      });
    });

    var clearBtn = document.getElementById('clearBasket');
    if (clearBtn) {
      clearBtn.addEventListener('click', function () {
        if (confirm('Remove all items from your basket?')) { window.TGBasket.clear(); renderBasket(); }
      });
    }
  }

  // Generate reference
  function genRef() {
    var d = new Date();
    var date = d.toISOString().slice(0,10).replace(/-/g,'');
    var rand = Math.floor(1000 + Math.random() * 9000);
    return 'TG-' + date + '-' + rand;
  }

  // Quote submission (WhatsApp by default, email as a fallback)
  document.getElementById('quoteForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var items = window.TGBasket.getItems();
    if (!items.length) { alert('Your basket is empty.'); return; }

    var via = (e.submitter && e.submitter.value) || 'whatsapp';
    var submitBtn = e.submitter || document.getElementById('submitBtn');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Opening…';

    var ref = genRef();
    var name = document.getElementById('custName').value.trim();
    var email = document.getElementById('custEmail').value.trim();
    var phone = document.getElementById('custPhone').value.trim();
    var company = document.getElementById('custCompany').value.trim();
    var address = document.getElementById('custAddress').value.trim();
    var date = document.getElementById('custDate').value;
    var notes = document.getElementById('custNotes').value.trim();

    // Build message body
    var itemLines = items.map(function (item, i) {
      var parts = [(i+1) + '. ' + item.product_name];
      if (item.quantity > 1) parts.push('Qty: ' + item.quantity);
      if (item.colour) parts.push('Colour: ' + item.colour);
      if (item.size) parts.push('Size: ' + item.size);
      if (item.branding_method) parts.push('Branding: ' + item.branding_method);
      if (item.notes) parts.push('Notes: ' + item.notes);
      return parts.join(' | ');
    }).join('\n');

    var body = 'QUOTE REQUEST: ' + ref + '\n\n' +
      'Customer: ' + name + '\nEmail: ' + email +
      (phone ? '\nPhone: ' + phone : '') +
      (company ? '\nCompany: ' + company : '') +
      (address ? '\nDelivery: ' + address : '') +
      (date ? '\nRequired by: ' + date : '') +
      '\n\nITEMS:\n' + itemLines +
      (notes ? '\n\nNotes: ' + notes : '');

    // Save to local storage for records
    var savedQuotes = JSON.parse(localStorage.getItem('tg_quotes') || '[]');
    savedQuotes.push({ ref: ref, name: name, email: email, items: items, date: new Date().toISOString() });
    localStorage.setItem('tg_quotes', JSON.stringify(savedQuotes));

    if (via === 'email') {
      window.location.href = 'mailto:' + window.TGContact.email + '?subject=' +
        encodeURIComponent('Quote Request ' + ref) + '&body=' + encodeURIComponent(body);
    } else {
      window.TGContact.openWhatsApp('Hi Tree Grows, please quote me for the following:\n\n' + body);
    }

    // Show success after a brief delay
    setTimeout(function () {
      window.TGBasket.clear();
      document.getElementById('basketContent').style.display = 'none';
      document.getElementById('emptyBasket').style.display = 'none';
      document.getElementById('successMessage').style.display = 'block';
      document.getElementById('quoteRef').textContent = ref;
    }, 500);
  });

  function esc(str) { var d = document.createElement('div'); d.textContent = str || ''; return d.innerHTML; }
})();
