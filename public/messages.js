'use strict';
// Tukar Temujanji page: lists appointments with RESCHEDULE_REQUESTED status,
// shows the patient's preferred new time (from notes), with staff confirm /
// reject buttons. Plus the dryrun reply simulator.
(function () {
  var list = document.getElementById('reqList');

  function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function maskPhone(p) {
    var d = String(p || '').replace('+60', '');
    if (d.length < 6) return '+60 ***';
    return '+60 ' + d.slice(0, 2) + '*'.repeat(Math.max(d.length - 5, 3)) + d.slice(-3);
  }

  function fmtMyt(iso) {
    var p = new Date(new Date(iso).getTime() + 8 * 3600000);
    return String(p.getUTCDate()).padStart(2, '0') + '/' + (p.getUTCMonth() + 1) + ' ' +
      String(p.getUTCHours()).padStart(2, '0') + ':' + String(p.getUTCMinutes()).padStart(2, '0');
  }

  function post(url, body) {
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-csrf-token': window.csrfToken() },
      body: JSON.stringify(body || {}),
    }).then(function (r) { return r.json(); });
  }

  function load() {
    fetch('/api/appointments?tab=upcoming')
      .then(function (r) { return r.json(); })
      .then(function (j) {
        var reqs = (j.rows || []).filter(function (r) { return r.status === 'RESCHEDULE_REQUESTED'; });
        if (!reqs.length) {
          list.innerHTML = '<p class="muted">Tiada permintaan tukar masa. Permintaan pesakit (melalui pautan dalam WhatsApp) akan muncul di sini.</p>';
          return;
        }
        list.innerHTML = reqs.map(function (r) {
          var pref = (r.notes || '').replace(/^Pesakit minta tukar ke /, '');
          return '<div class="card" style="max-width:none;margin-bottom:10px;padding:14px">' +
            '<strong>' + escapeHtml(r.name) + '</strong> <span class="muted">(' + maskPhone(r.phone) + ')</span>' +
            '<p style="margin:6px 0">Masa sekarang: <strong>' + fmtMyt(r.starts_at) + '</strong> — ' + escapeHtml(r.service) + '</p>' +
            '<p style="margin:6px 0">Pesakit minta tukar ke: <strong>' + escapeHtml(pref) + '</strong></p>' +
            '<div class="row-actions">' +
            '<button data-act="approve" data-id="' + r.id + '" class="primary">Sahkan masa baharu</button>' +
            '<button data-act="reject" data-id="' + r.id + '" class="secondary">Tolak (masa kekal)</button>' +
            '</div></div>';
        }).join('');
      })
      .catch(function () {
        list.innerHTML = '<p class="muted">Gagal memuatkan. <a href="/staff/messages">Cuba semula</a>.</p>';
      });
  }

  list.addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-act]');
    if (!btn) return;
    var id = btn.dataset.id;
    btn.disabled = true;
    if (btn.dataset.act === 'approve') {
      // Patient's preferred time is in notes: "Pesakit minta tukar ke YYYY-MM-DD HH:MM..."
      fetch('/api/appointments?tab=upcoming').then(function (r) { return r.json(); }).then(function (j) {
        var row = (j.rows || []).find(function (x) { return x.id === Number(id); });
        var m = /(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})/.exec(row.notes || '');
        if (!m) { btn.disabled = false; return; }
        post('/api/appointments/' + id + '/reschedule', { date: m[1], time: m[2] }).then(function (res) {
          load();
        });
      });
    } else {
      post('/api/appointments/' + id + '/status', { status: 'CONFIRMED' }).then(function () { load(); });
    }
  });

  // The reply simulator is demo-only: hidden on pilot (real) instances.
  fetch('/health').then(function (r) { return r.json(); }).then(function (h) {
    if (h.demo) {
      var sim = document.getElementById('simBox');
      if (sim) sim.hidden = false;
    }
  });

  var form = document.getElementById('replyForm');
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    fetch('/api/replies/simulate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-csrf-token': window.csrfToken() },
      body: JSON.stringify({ phone: document.getElementById('phone').value, text: document.getElementById('text').value }),
    }).then(function (r) { return r.json(); }).then(function (j) {
      document.getElementById('result').innerHTML = '<div class="flash' + (j.intent ? '' : ' warn') + '"><pre class="wa">' +
        JSON.stringify(j, null, 1) + '</pre></div>';
      load();
    });
  });

  load();
})();
