'use strict';
// "To remind" list for click mode. Fetch due reminders, show a wa.me button
// per item; marking sent calls the API which sets the idempotency flag.
(function () {
  var list = document.getElementById('list');

  function load() {
    fetch('/api/reminders/pending')
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j.rows || !j.rows.length) {
          list.innerHTML = '<p class="muted">Tiada peringatan perlu dihantar sekarang. Senarai ini akan terisi apabila peringatan sampai masanya (sehari sebelum jam 09:00, atau 3 jam sebelum temujanji).</p>';
          return;
        }
        list.innerHTML = j.rows.map(function (r) {
          return '<div class="card" style="max-width:none;margin-bottom:10px;padding:14px">' +
            '<strong>' + escapeHtml(r.patient) + '</strong> <span class="muted">(' + r.phone_masked + ')</span> — ' +
            (r.kind === 'day_before' ? 'peringatan sehari sebelum' : 'peringatan hari temujanji') +
            '<pre class="wa">' + escapeHtml(r.message) + '</pre>' +
            '<div class="row-actions">' +
            '<a class="button primary" href="' + r.wa + '" target="_blank" rel="noopener">Buka WhatsApp</a>' +
            '<button data-id="' + r.appointment_id + '" data-kind="' + r.kind + '" class="secondary">Tanda sudah dihantar</button>' +
            '</div></div>';
        }).join('');
      })
      .catch(function () {
        list.innerHTML = '<p class="muted">Gagal memuatkan. <a href="/staff/reminders">Cuba semula</a>.</p>';
      });
  }

  function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  list.addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-id]');
    if (!btn) return;
    btn.disabled = true;
    fetch('/api/reminders/' + btn.dataset.id + '/' + btn.dataset.kind + '/sent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-csrf-token': window.csrfToken() },
      body: '{}',
    }).then(function () { load(); });
  });

  load();
})();
