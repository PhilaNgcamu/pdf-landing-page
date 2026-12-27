// Shared basket utilities — used across all pages
(function () {
  'use strict';

  var BASKET_KEY = 'tg_basket';

  function sameLine(a, b) {
    return String(a.product_id || '') === String(b.product_id || '') &&
      (a.variant_code || '') === (b.variant_code || '') &&
      (a.colour || '') === (b.colour || '') &&
      (a.size || '') === (b.size || '') &&
      (a.branding_method || '') === (b.branding_method || '');
  }

  window.TGBasket = {
    getItems: function () {
      try { return JSON.parse(localStorage.getItem(BASKET_KEY)) || []; }
      catch (e) { return []; }
    },

    saveItems: function (items) {
      localStorage.setItem(BASKET_KEY, JSON.stringify(items));
      this.updateCount();
    },

    addItem: function (item) {
      var items = this.getItems();
      var existing = items.find(function (line) { return sameLine(line, item); });
      if (existing) {
        existing.quantity = (parseInt(existing.quantity, 10) || 0) + (parseInt(item.quantity, 10) || 1);
        if (item.image_url && !existing.image_url) existing.image_url = item.image_url;
        if (item.unit_price && !existing.unit_price) existing.unit_price = item.unit_price;
        if (item.slug && !existing.slug) existing.slug = item.slug;
        if (item.product_code && !existing.product_code) existing.product_code = item.product_code;
        if (item.min_quantity && !existing.min_quantity) existing.min_quantity = item.min_quantity;
        if (item.notes) existing.notes = [existing.notes, item.notes].filter(Boolean).join(' · ');
        this.saveItems(items);
        return existing.basket_id;
      }
      item.basket_id = Date.now() + '_' + Math.random().toString(36).substr(2, 5);
      item.quantity = parseInt(item.quantity, 10) || 1;
      item.min_quantity = parseInt(item.min_quantity, 10) || 1;
      items.push(item);
      this.saveItems(items);
      return item.basket_id;
    },

    updateQuantity: function (basketId, quantity) {
      var items = this.getItems();
      var item = items.find(function (line) { return line.basket_id === basketId; });
      if (!item) return;
      var min = parseInt(item.min_quantity, 10) || 1;
      var next = parseInt(quantity, 10);
      if (!next || next < min) next = min;
      item.quantity = next;
      this.saveItems(items);
    },

    removeItem: function (basketId) {
      var items = this.getItems().filter(function (i) { return i.basket_id !== basketId; });
      this.saveItems(items);
    },

    clear: function () {
      localStorage.removeItem(BASKET_KEY);
      this.updateCount();
    },

    count: function () {
      return this.getItems().length;
    },

    updateCount: function (animate) {
      var countEls = document.querySelectorAll('#basketCount, [data-basket-count]');
      var c = this.count();
      countEls.forEach(function (el) {
        if (el.textContent === String(c)) return;
        el.textContent = c;
        if (animate !== false && el.hasAttribute('data-basket-count') && el.animate &&
            window.matchMedia('(prefers-reduced-motion: no-preference)').matches) {
          el.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.2)' }, { transform: 'scale(1)' }], 220);
        }
      });
    }
  };

  function syncCount() { window.TGBasket.updateCount(false); }
  syncCount();
  window.addEventListener('pageshow', syncCount);
  window.addEventListener('storage', syncCount);
})();
