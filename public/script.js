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

  // Mobile menu toggle
  toggle.addEventListener('click', function () {
    const isOpen = links.classList.toggle('open');
    toggle.classList.toggle('active', isOpen);
    toggle.setAttribute('aria-expanded', isOpen);
    document.body.style.overflow = isOpen ? 'hidden' : '';
  });

  // Close mobile menu on link click
  links.querySelectorAll('a').forEach(function (link) {
    link.addEventListener('click', function () {
      links.classList.remove('open');
      toggle.classList.remove('active');
      toggle.setAttribute('aria-expanded', 'false');
      document.body.style.overflow = '';
    });
  });

  // Close mobile menu on outside click
  document.addEventListener('click', function (e) {
    if (links.classList.contains('open') &&
        !links.contains(e.target) &&
        !toggle.contains(e.target)) {
      links.classList.remove('open');
      toggle.classList.remove('active');
      toggle.setAttribute('aria-expanded', 'false');
      document.body.style.overflow = '';
    }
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
  if ('IntersectionObserver' in window) {
    var reveals = document.querySelectorAll(
      '.feature-card, .step, .testimonial-card, .why-card, .section-header, .quote-form, .contact-item, .find-us-grid'
    );

    reveals.forEach(function (el) {
      el.style.opacity = '0';
      el.style.transform = 'translateY(30px)';
      el.style.transition = 'opacity 0.6s ease, transform 0.6s ease';
    });

    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.style.opacity = '1';
          entry.target.style.transform = 'translateY(0)';
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.15, rootMargin: '0px 0px -40px 0px' });

    reveals.forEach(function (el) { observer.observe(el); });
  }
})();
