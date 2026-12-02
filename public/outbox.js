'use strict';
// Outbox page logic. Loaded as an external file (CSP allows no inline scripts).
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
      var masked = (m.phone || '').replace('+60', '');
      masked = masked ? '+60 ' + masked.slice(0, 2) + '***' + masked.slice(-3) : '';
      return '<tr><td>' + new Date(m.created_at).toISOString().slice(0, 16).replace('T', ' ') + '</td><td>' +
        m.template + '</td><td>' + (m.direction === 'in' ? 'masuk' : 'keluar') + '</td><td>' +
        m.mode + '</td><td>' + m.status + (m.error ? ' — ' + m.error : '') + '</td><td>' + masked + '</td></tr>';
    }).join('');
  }).catch(function (e) {
    if (e.message !== 'unauthenticated') {
      tb.innerHTML = '<tr><td colspan="6" class="muted">Gagal memuatkan: ' + e.message + ' — cuba muat semula.</td></tr>';
    }
  });
})();
