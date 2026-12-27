// Cookie choices, optional map loading, and privacy requests
(function () {
  'use strict';

  var PREF_KEY = 'tg_privacy_prefs';
  var MAP_SRC = 'https://maps.google.com/maps?q=7467%20Khedive%20Street%2C%20Braamfischerville%2C%20Johannesburg%2C%201875&z=15&output=embed';

  function readPrefs() {
    try { return JSON.parse(localStorage.getItem(PREF_KEY) || 'null'); }
    catch (e) { return null; }
  }

  function savePrefs(prefs) {
    localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
  }

  function mapsAllowed() {
    var prefs = readPrefs();
    return !!(prefs && prefs.maps);
  }

  function privacyHref() {
    return document.querySelector('a[href="/privacy.html"]') ? '/privacy.html' : 'privacy.html';
  }

  function loadMap() {
    var host = document.getElementById('findUsMap');
    if (!host || host.querySelector('iframe')) return;
    var frame = document.createElement('iframe');
    frame.title = 'Map showing Tree Grows at 7467 Phase 2 Khedive Street, Braamfischerville, Johannesburg';
    frame.src = MAP_SRC;
    frame.loading = 'lazy';
    frame.referrerPolicy = 'no-referrer-when-downgrade';
    frame.allowFullscreen = true;
    host.innerHTML = '';
    host.appendChild(frame);
  }

  function unloadMap() {
    var host = document.getElementById('findUsMap');
    if (host) host.innerHTML = '';
  }

  function renderMapChoice() {
    var host = document.getElementById('findUsMap');
    if (!host) return;
    if (mapsAllowed()) {
      loadMap();
      return;
    }
    unloadMap();
    host.innerHTML =
      '<div class="map-consent">' +
        '<p>The map is provided by Google. It loads only if you allow it. Google may then set cookies and receive your IP address.</p>' +
        '<button type="button" class="btn btn-primary" id="loadMapBtn">Allow and load map</button>' +
      '</div>';
    var btn = document.getElementById('loadMapBtn');
    if (btn) btn.addEventListener('click', function () {
      saveChoice(true);
    });
  }

  function saveChoice(allowMaps) {
    savePrefs({ decided: true, maps: !!allowMaps, updated: new Date().toISOString() });
    hideBanner();
    hideSettings();
    renderMapChoice();
  }

  function hideBanner() {
    var banner = document.getElementById('privacyBanner');
    if (banner) banner.hidden = true;
  }

  function hideSettings() {
    var panel = document.getElementById('cookiePanel');
    if (panel) panel.hidden = true;
  }

  function showBanner() {
    hideSettings();
    var banner = document.getElementById('privacyBanner');
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'privacyBanner';
      banner.className = 'privacy-banner';
      banner.setAttribute('role', 'dialog');
      banner.setAttribute('aria-modal', 'false');
      banner.setAttribute('aria-label', 'Cookie choices');
      banner.innerHTML =
        '<div class="privacy-banner-inner">' +
          '<div>' +
            '<p class="privacy-banner-title">Cookies and browser storage</p>' +
            '<p>We use essential storage to keep your quote basket and remember this choice. We do not use advertising cookies. If you allow the Google map, Google may set its own cookies. <a href="' + privacyHref() + '#cookies">Cookie details</a></p>' +
          '</div>' +
          '<div class="privacy-banner-actions">' +
            '<button type="button" class="btn btn-outline" data-privacy-essential>Essential only</button>' +
            '<button type="button" class="btn btn-primary" data-privacy-maps>Allow map</button>' +
            '<button type="button" class="btn btn-outline" data-cookie-manage>Cookie choices</button>' +
          '</div>' +
        '</div>';
      document.body.appendChild(banner);
      banner.querySelector('[data-privacy-essential]').addEventListener('click', function () {
        saveChoice(false);
      });
      banner.querySelector('[data-privacy-maps]').addEventListener('click', function () {
        saveChoice(true);
      });
      banner.querySelector('[data-cookie-manage]').addEventListener('click', showSettings);
    }
    banner.hidden = false;
  }

  function showSettings() {
    hideBanner();
    var panel = document.getElementById('cookiePanel');
    if (!panel) {
      panel = document.createElement('div');
      panel.id = 'cookiePanel';
      panel.className = 'cookie-panel';
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-modal', 'true');
      panel.setAttribute('aria-labelledby', 'cookiePanelTitle');
      panel.innerHTML =
        '<div class="cookie-panel-card">' +
          '<h2 id="cookiePanelTitle">Cookie choices</h2>' +
          '<p>Essential storage stays on because the quote basket and this choice need it. The Google map is optional.</p>' +
          '<label class="cookie-choice">' +
            '<input type="checkbox" checked disabled/>' +
            '<span><strong>Essential</strong> Quote basket, cookie choice, and the staff login cookie. Always on.</span>' +
          '</label>' +
          '<label class="cookie-choice">' +
            '<input type="checkbox" id="cookieMaps"/>' +
            '<span><strong>Google map</strong> Loads the map on the contact section. Google may set cookies if you allow this.</span>' +
          '</label>' +
          '<p class="cookie-panel-note"><a href="' + privacyHref() + '#cookies">See the cookie list</a></p>' +
          '<div class="privacy-banner-actions">' +
            '<button type="button" class="btn btn-outline" data-cookie-essential>Essential only</button>' +
            '<button type="button" class="btn btn-primary" data-cookie-save>Save choices</button>' +
          '</div>' +
        '</div>';
      document.body.appendChild(panel);
      panel.querySelector('[data-cookie-essential]').addEventListener('click', function () {
        saveChoice(false);
      });
      panel.querySelector('[data-cookie-save]').addEventListener('click', function () {
        saveChoice(panel.querySelector('#cookieMaps').checked);
      });
      panel.addEventListener('click', function (e) {
        if (e.target === panel) hideSettings();
      });
    }
    panel.querySelector('#cookieMaps').checked = mapsAllowed();
    panel.hidden = false;
  }

  var prefs = readPrefs();
  renderMapChoice();
  if (!prefs || !prefs.decided) showBanner();

  document.querySelectorAll('[data-privacy-settings]').forEach(function (btn) {
    btn.addEventListener('click', showSettings);
  });

  var form = document.getElementById('privacyRequestForm');
  if (!form) return;
  var statusEl = document.getElementById('privacyRequestStatus');

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var name = form.name.value.trim();
    var email = form.email.value.trim();
    var type = form.request_type.value;
    var details = form.details.value.trim();
    if (!name) { statusEl.textContent = 'Please enter your name.'; return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { statusEl.textContent = 'Please enter a valid email address.'; return; }
    if (!type) { statusEl.textContent = 'Please choose the request you want to make.'; return; }

    if (form.dataset.mode !== 'api') {
      var labels = {
        access: 'Access to my information',
        correction: 'Correct my information',
        deletion: 'Delete or anonymise my information',
        objection: 'Object to processing',
        marketing: 'Withdraw marketing consent',
      };
      var body = 'POPIA request\n\nName: ' + name + '\nEmail: ' + email + '\nRequest: ' + (labels[type] || type) + (details ? '\n\nDetails: ' + details : '');
      window.location.href = 'mailto:treegrowsltd@gmail.com?subject=' + encodeURIComponent('POPIA privacy request') + '&body=' + encodeURIComponent(body);
      statusEl.textContent = 'Your email app is opening with the request. Please send it so we can respond.';
      return;
    }

    var btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    statusEl.textContent = 'Sending your request…';
    fetch('/api/privacy-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name, email: email, request_type: type, details: details || null }),
    })
      .then(function (r) { return r.json().then(function (data) { return { ok: r.ok, data: data }; }); })
      .then(function (result) {
        if (!result.ok) throw new Error(result.data.error || 'failed');
        statusEl.textContent = 'Thank you. We have received your privacy request and will respond as soon as we can.';
        form.reset();
      })
      .catch(function () {
        statusEl.textContent = 'We could not send that request. Please email treegrowsltd@gmail.com.';
      })
      .then(function () { btn.disabled = false; });
  });
})();
