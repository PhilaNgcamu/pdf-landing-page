// Tree Grows Ltd — Landing Page Scripts

window.TGContact = {
  whatsappNumber: '27671625266',
  whatsappDisplay: '067 162 5266',
  email: 'treegrowsltd@gmail.com',
  whatsappUrl: function (text) {
    return 'https://wa.me/' + this.whatsappNumber + (text ? '?text=' + encodeURIComponent(text) : '');
  },
  // Must be called directly from a click/submit handler so the new tab isn't blocked
  openWhatsApp: function (text) {
    var url = this.whatsappUrl(text);
    var win = window.open(url, '_blank');
    if (win) win.opener = null;
    else window.location.href = url;
  },
};

(function () {
  'use strict';

  const navbar = document.getElementById('navbar');
  const toggle = document.getElementById('navToggle');
  const links  = document.getElementById('navLinks');

  // Navbar scroll shadow
  function handleScroll() {
    navbar.classList.toggle('scrolled', window.scrollY > 20);
  }
  window.addEventListener('scroll', handleScroll, { passive: true });
  handleScroll();

  const compact = window.matchMedia('(max-width: 960px)');
  function setMenu(open) {
    links.classList.toggle('open', open);
    links.inert = compact.matches && !open;
    toggle.classList.toggle('active', open);
    toggle.setAttribute('aria-expanded', String(open));
  }
  setMenu(false);
  toggle.addEventListener('click', function () { setMenu(!links.classList.contains('open')); });
  compact.addEventListener('change', function () { setMenu(false); });
  window.addEventListener('pageshow', function () { setMenu(false); });
  links.addEventListener('click', function (e) { if (e.target.closest('a')) setMenu(false); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && links.classList.contains('open')) {
      setMenu(false);
      toggle.focus();
    }
  });
  navbar.addEventListener('focusout', function (e) {
    if (e.relatedTarget && !navbar.contains(e.relatedTarget)) setMenu(false);
  });
  document.addEventListener('click', function (e) {
    if (!navbar.contains(e.target) && links.classList.contains('open')) setMenu(false);
  });

  // Homepage quote form — data-mode="api" posts to the server, otherwise it opens WhatsApp
  var contactForm = document.getElementById('contactForm');
  if (contactForm) {
    var statusEl = document.getElementById('contactStatus');
    var setStatus = function (text) { if (statusEl) statusEl.textContent = text; };

    contactForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var data = new FormData(contactForm);
      var field = function (name) { return String(data.get(name) || '').trim(); };
      var enquiry = {
        name: field('name'), email: field('email'), phone: field('phone'),
        category: field('category') || 'General enquiry', details: field('details'),
      };

      if (contactForm.dataset.mode !== 'api') {
        window.TGContact.openWhatsApp(
          'Hi Tree Grows, I would like a quote.\n\n' +
          'Name: ' + enquiry.name + '\nEmail: ' + enquiry.email +
          (enquiry.phone ? '\nPhone: ' + enquiry.phone : '') +
          '\nCategory: ' + enquiry.category +
          (enquiry.details ? '\n\nDetails: ' + enquiry.details : '')
        );
        setStatus('WhatsApp is opening with your request. Just press send!');
        contactForm.reset();
        return;
      }

      var btn = contactForm.querySelector('button[type="submit"]');
      btn.disabled = true;
      setStatus('Sending your request…');

      fetch('/api/quotes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer: { name: enquiry.name, email: enquiry.email, phone: enquiry.phone || null },
          items: [{ product_name: 'Enquiry: ' + enquiry.category, quantity: 1, notes: enquiry.details || null }],
          notes: enquiry.details || null,
        }),
      })
        .then(function (r) { return r.json(); })
        .then(function (res) {
          if (!res.success) throw new Error(res.error || 'failed');
          setStatus('Thank you! Your reference is ' + res.reference + '. We will be in touch within 24 hours.');
          contactForm.reset();
        })
        .catch(function () {
          setStatus('Sorry, we could not send that. Please WhatsApp us on ' + window.TGContact.whatsappDisplay + '.');
        })
        .then(function () { btn.disabled = false; });
    });
  }

  // Scroll-reveal animation
  if ('IntersectionObserver' in window && window.matchMedia('(prefers-reduced-motion: no-preference)').matches) {
    var reveals = document.querySelectorAll(
      '.feature-card, .step, .testimonial-card, .why-card, .section-header, .quote-form, .contact-item, .find-us-grid'
    );

    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('store-enter');
          observer.unobserve(entry.target);
        }
      });
    }, { rootMargin: '24px 0px' });

    reveals.forEach(function (el) { observer.observe(el); });
  }
})();
