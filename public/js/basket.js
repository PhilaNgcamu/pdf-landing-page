// Shared basket utilities — used across all pages
(function () {
  'use strict';

  var BASKET_KEY = 'tg_basket';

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
      item.basket_id = Date.now() + '_' + Math.random().toString(36).substr(2, 5);
      items.push(item);
      this.saveItems(items);
      return item.basket_id;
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

  // Restore the current count even when navigating back to a cached catalogue.
  function syncCount() { window.TGBasket.updateCount(false); }
  syncCount();
  window.addEventListener('pageshow', syncCount);
  window.addEventListener('storage', syncCount);
})();
