// Tree Grows AI Assistant — powered by Gemini
// API key is loaded from the server proxy (/api/chat) or from config.js for static hosting
(function () {
  'use strict';

  // Config: server proxy is preferred (key stays hidden), static fallback reads from TG_CONFIG
  var USE_PROXY = true;
  var PROXY_URL = '/api/chat';
  var DIRECT_URL = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent';

  var chatHistory = [];
  var isOpen = false;

  var systemPrompt = 'You are a friendly, helpful customer assistant for Tree Grows Ltd, a South African company offering printing, branding, promotional products, and graduation gowns (purchase & rental).\n\n' +
    'Products & categories:\n' +
    '- Printing: Business cards (from R1.50), Flyers (from R0.85), Posters (from R35), Brochures (from R4.50), Banners (from R120)\n' +
    '- Branded Apparel: T-Shirts (from R45), Golf Shirts (from R85), Jackets & Hoodies (from R180), Caps (from R35), Workwear (from R150)\n' +
    '- Promotional Gifts: Pens (from R5.50), Mugs (from R25), USB Drives (from R45), Notebooks (from R38), Gift Sets (from R120)\n' +
    '- Graduation Gowns: Standard Purchase (from R350), Premium Purchase (from R550), Rental (from R150), Accessories (from R45)\n' +
    '- Signage: Pull-Up Banners (from R450), Wall Graphics (from R200), Vehicle Wraps (from R2500)\n' +
    '- Packaging: Custom Boxes (from R12), Labels & Stickers (from R1.20), Gift Bags (from R15)\n\n' +
    'Branding methods: Screen Print, Embroidery, Digital Transfer, DTG Print, Laser Engraving, Pad Print, Dye Sublimation, Foiling, Debossing, Large Format.\n\n' +
    'Process: Browse → Add to quote basket → Submit quote request (free, no payment) → We send quotation → Customer approves artwork → Pay → Production → Delivery/collection.\n\n' +
    'Contact: WhatsApp 067 162 5266, email treegrowsltd@gmail.com. Physical address: 7467 Phase 2 Khedive Street, Braamfischerville, Johannesburg, Gauteng, 1875. Company: Tree Grows (Pty) Ltd, Reg. No. 2019/017418/07.\n\n' +
    'Keep answers short (2-3 sentences max). Be warm and professional. Use Rands (R) for prices. If asked about specific pricing, give the "from" price and explain final price depends on quantity, branding method, and customisation. Always encourage them to request a free quote. If asked something unrelated to Tree Grows, politely redirect.';

  function getApiKey() {
    return (window.TG_CONFIG && window.TG_CONFIG.GEMINI_API_KEY) || null;
  }

  function callGemini(messages, callback) {
    if (USE_PROXY) {
      // Try server proxy first (key stays server-side)
      fetch(PROXY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: messages, systemPrompt: systemPrompt }),
      })
      .then(function (r) {
        if (!r.ok) throw new Error('proxy-fail');
        return r.json();
      })
      .then(callback)
      .catch(function () {
        // Fallback to direct call if proxy unavailable (GitHub Pages)
        callGeminiDirect(messages, callback);
      });
    } else {
      callGeminiDirect(messages, callback);
    }
  }

  function callGeminiDirect(messages, callback) {
    var key = getApiKey();
    if (!key) {
      callback({ error: true });
      return;
    }
    fetch(DIRECT_URL + '?key=' + key, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents: messages,
        generationConfig: { maxOutputTokens: 256, temperature: 0.7 },
      }),
    })
    .then(function (r) { return r.json(); })
    .then(callback)
    .catch(function () { callback({ error: true }); });
  }

  // ── Widget UI ──
  function createWidget() {
    var widget = document.createElement('div');
    widget.id = 'tg-chat-widget';
    widget.innerHTML =
      '<button id="tgChatToggle" aria-label="Chat with us" aria-controls="tgChatPanel" aria-expanded="false">' +
        '<span class="chat-icon">💬</span>' +
        '<span class="chat-close" style="display:none">✕</span>' +
      '</button>' +
      '<div id="tgChatPanel" class="chat-panel" inert>' +
        '<div class="chat-header">' +
          '<div class="chat-header-info">' +
            '<strong>🌳 Tree Grows Assistant</strong>' +
            '<span>Ask about products, pricing & more</span>' +
          '</div>' +
        '</div>' +
        '<div class="chat-messages" id="tgChatMessages">' +
          '<div class="msg bot"><div class="msg-bubble">Hi there! 👋 I\'m the Tree Grows assistant. Ask me about our products, pricing, branding methods, or anything else. How can I help?</div></div>' +
        '</div>' +
        '<form class="chat-input" id="tgChatForm">' +
          '<input type="text" id="tgChatInput" placeholder="Type your message…" autocomplete="off"/>' +
          '<button type="submit" id="tgChatSend">➤</button>' +
        '</form>' +
      '</div>';

    document.body.appendChild(widget);
    injectStyles();
    bindEvents();
  }

  function injectStyles() {
    var s = document.createElement('style');
    s.textContent =
      '#tg-chat-widget{position:fixed;bottom:max(1rem,env(safe-area-inset-bottom));right:1rem;z-index:900;font-family:"Inter",system-ui,sans-serif}' +
      '#tgChatToggle{width:60px;height:60px;border-radius:50%;background:#16a34a;color:#fff;border:none;cursor:pointer;font-size:1.5rem;display:flex;align-items:center;justify-content:center;box-shadow:0 4px 20px rgba(22,163,74,.4);transition:transform .2s,box-shadow .2s}' +
      '#tgChatToggle:hover{transform:scale(1.08);box-shadow:0 6px 28px rgba(22,163,74,.5)}' +
      '.chat-panel{display:flex;visibility:hidden;opacity:0;transform:translateY(8px);transition:transform .2s,opacity .18s,visibility 0s .2s;position:absolute;bottom:76px;right:0;width:370px;max-width:calc(100vw - 2rem);height:500px;max-height:calc(100vh - 10rem);max-height:calc(100dvh - 10rem);background:#fff;border-radius:1rem;box-shadow:0 12px 48px rgba(0,0,0,.18);flex-direction:column;overflow:hidden}' +
      '.chat-panel.open{visibility:visible;opacity:1;transform:none;transition-delay:0s}' +
      '.chat-header{background:#16a34a;color:#fff;padding:1rem 1.25rem}' +
      '.chat-header-info{display:flex;flex-direction:column}.chat-header-info strong{font-size:.95rem}.chat-header-info span{font-size:.75rem;opacity:.8}' +
      '.chat-messages{flex:1;overflow-y:auto;padding:1rem;display:flex;flex-direction:column;gap:.75rem}' +
      '.msg{display:flex}.msg.bot{justify-content:flex-start}.msg.user{justify-content:flex-end}' +
      '.msg-bubble{max-width:85%;padding:.65rem 1rem;border-radius:1rem;font-size:.9rem;line-height:1.5}' +
      '.msg.bot .msg-bubble{background:#f0fdf4;color:#1e293b;border-bottom-left-radius:.25rem}' +
      '.msg.user .msg-bubble{background:#16a34a;color:#fff;border-bottom-right-radius:.25rem}' +
      '.msg.typing .msg-bubble{color:#94a3b8;font-style:italic}' +
      '.chat-input{display:flex;gap:.5rem;padding:.75rem;border-top:1px solid #e2e8f0}' +
      '.chat-input input{flex:1;border:1px solid #e2e8f0;border-radius:.5rem;padding:.6rem .75rem;font-size:.9rem;font-family:inherit;outline:none}' +
      '.chat-input input:focus{border-color:#16a34a}' +
      '.chat-input button{background:#16a34a;color:#fff;border:none;border-radius:.5rem;width:40px;cursor:pointer;font-size:1rem;transition:background .2s}' +
      '.chat-input button:hover{background:#15803d}.chat-input button:disabled{background:#94a3b8;cursor:not-allowed}' +
      '@media(max-width:768px){#tgChatToggle{width:48px;height:48px}.chat-panel{bottom:56px}.chat-input input{min-width:0;font-size:1rem}.chat-input button{min-width:44px;min-height:44px}.msg-bubble{overflow-wrap:anywhere}}';
    document.head.appendChild(s);
  }

  function bindEvents() {
    var toggle = document.getElementById('tgChatToggle');
    var panel = document.getElementById('tgChatPanel');
    var form = document.getElementById('tgChatForm');
    var input = document.getElementById('tgChatInput');
    var iconOpen = toggle.querySelector('.chat-icon');
    var iconClose = toggle.querySelector('.chat-close');

    function setOpen(open) {
      isOpen = open;
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? 'Close chat' : 'Chat with us');
      panel.inert = !open;
      panel.classList.toggle('open', isOpen);
      iconOpen.style.display = isOpen ? 'none' : '';
      iconClose.style.display = isOpen ? '' : 'none';
      if (isOpen) input.focus();
    }
    toggle.addEventListener('click', function () { setOpen(!isOpen); });
    document.getElementById('tg-chat-widget').addEventListener('keydown', function (e) {
      if (e.key !== 'Escape' || !isOpen) return;
      setOpen(false);
      toggle.focus();
    });

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var text = input.value.trim();
      if (!text) return;
      input.value = '';
      sendMessage(text);
    });
  }

  function addMessage(role, text) {
    var messages = document.getElementById('tgChatMessages');
    var div = document.createElement('div');
    div.className = 'msg ' + role;
    div.innerHTML = '<div class="msg-bubble">' + escHtml(text) + '</div>';
    messages.appendChild(div);
    messages.scrollTop = messages.scrollHeight;
    return div;
  }

  function sendMessage(text) {
    addMessage('user', text);

    var typingEl = document.createElement('div');
    typingEl.className = 'msg bot typing';
    typingEl.innerHTML = '<div class="msg-bubble">Thinking…</div>';
    var messages = document.getElementById('tgChatMessages');
    messages.appendChild(typingEl);
    messages.scrollTop = messages.scrollHeight;

    var sendBtn = document.getElementById('tgChatSend');
    sendBtn.disabled = true;

    chatHistory.push({ role: 'user', parts: [{ text: text }] });

    callGemini(chatHistory, function (data) {
      typingEl.remove();
      var reply = 'Sorry, I couldn\'t process that. Please try again!';
      if (data.error) {
        reply = 'I\'m having trouble connecting. Please try again in a moment.';
      } else if (data.candidates && data.candidates[0] && data.candidates[0].content) {
        reply = data.candidates[0].content.parts[0].text;
      }
      chatHistory.push({ role: 'model', parts: [{ text: reply }] });
      addMessage('bot', reply);
      sendBtn.disabled = false;
    });
  }

  function escHtml(str) { var d = document.createElement('div'); d.textContent = str; return d.innerHTML; }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', createWidget);
  } else {
    createWidget();
  }
})();
