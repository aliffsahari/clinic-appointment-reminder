'use strict';
// Outbox page logic. External file (CSP allows no inline scripts).
(function () {
  var tb = document.getElementById('rows');
  fetch('/api/messages').then(function (r) {
    if (r.redirected || r.status === 302 || r.status === 401) {
      tb.innerHTML = '<tr><td colspan="6" class="muted">Sesi tamat. <a href="/staff/login">Log masuk semula</a>.</td></tr>';
      throw new Error('unauthenticated');
    }
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }).then(function (j) {
    if (!j.rows.length) { tb.innerHTML = '<tr><td colspan="6" class="muted">Tiada mesej lagi.</td></tr>'; return; }
    tb.innerHTML = j.rows.map(function (m) {
      // WhatsApp rows show masked phone; email rows show masked email.
      var dest = '';
      if (String(m.template).indexOf('email:') === 0) {
        var e = String(m.patient_email || '');
        if (e) dest = e.slice(0, 2) + '***@' + e.slice(e.indexOf('@') + 1);
      } else {
        var d = String(m.phone || '').replace('+60', '');
        dest = d ? '+60 ' + d.slice(0, 2) + '***' + d.slice(-3) : '';
      }
      // Render in Malaysia time (+8), matching the rest of the app.
      var myt = new Date(new Date(m.created_at).getTime() + 8 * 3600000);
      var when = myt.toISOString().slice(0, 16).replace('T', ' ');
      return '<tr><td>' + when + '</td><td>' +
        escapeHtml(m.template) + '</td><td>' + (m.direction === 'in' ? 'masuk' : 'keluar') + '</td><td>' +
        m.mode + '</td><td>' + m.status + (m.error ? ' — ' + m.error : '') + '</td><td>' + escapeHtml(dest) + '</td></tr>';
    }).join('');
  }).catch(function (e) {
    if (e.message !== 'unauthenticated') {
      tb.innerHTML = '<tr><td colspan="6" class="muted">Gagal memuatkan: ' + e.message + ' — cuba muat semula.</td></tr>';
    }
  });

  function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
})();
