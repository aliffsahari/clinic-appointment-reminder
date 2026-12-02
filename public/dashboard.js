'use strict';
// Dashboard logic. CSRF token is injected from sessionStorage by login page;
// simpler: we fetch it from a meta tag set by server? We keep it simple:
// the server injects csrf into the page via cookie; double-submit uses cookie.
(function () {
  function csrf() {
    // read csrf from the session cookie value mirrored by server header
    // simpler approach: server accepts x-csrf-token matching session; we fetch it
    return window.__csrf || '';
  }

  // Get csrf by hitting an endpoint? Simplest robust path: the confirm page and
  // dashboard pages include <meta name="csrf"> injected by the server. Fallback ''.
  var meta = document.querySelector('meta[name="csrf"]');
  if (meta) window.__csrf = meta.content;

  var currentTab = 'today';
  var flash = document.getElementById('flash');

  function setFlash(html, warn) {
    flash.innerHTML = '<div class="flash' + (warn ? ' warn' : '') + '">' + html + '</div>';
    setTimeout(function () { flash.innerHTML = ''; }, 8000);
  }

  function post(url, body) {
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf() },
      body: JSON.stringify(body || {}),
    }).then(function (r) { return r.json().then(function (j) { j._status = r.status; return j; }); });
  }

  function statusPill(s) {
    return '<span class="pill ' + s + '">' + s + '</span>';
  }

  function reminderInfo(r) {
    var parts = [];
    if (r.remind_day_before) parts.push(r.day_before_sent_at ? 'sehari: hantar' : 'sehari: belum');
    if (r.remind_day_of) parts.push(r.day_of_sent_at ? 'hari-h: hantar' : 'hari-h: belum');
    return parts.join(' · ') || '—';
  }

  function fmtMyt(iso) {
    var d = new Date(iso);
    var p = new Date(d.getTime() + 8 * 3600000);
    return p.getUTCHours() + ':' + String(p.getUTCMinutes()).padStart(2, '0') + ' ' +
      p.getUTCDate() + '/' + (p.getUTCMonth() + 1);
  }

  function load() {
    var url = '/api/appointments?tab=' + currentTab;
    if (window.__q) url += '&q=' + encodeURIComponent(window.__q);
    fetch(url).then(function (r) { return r.json(); }).then(function (j) {
      var tb = document.getElementById('rows');
      if (!j.rows || !j.rows.length) {
        tb.innerHTML = '<tr><td colspan="7" class="muted">Tiada temujanji.</td></tr>';
        return;
      }
      tb.innerHTML = j.rows.map(function (r) {
        return '<tr>' +
          '<td>' + fmtMyt(r.starts_at) + '</td>' +
          '<td>' + escapeHtml(r.name) + '</td>' +
          '<td>' + escapeHtml(maskPhone(r.phone)) + '</td>' +
          '<td>' + escapeHtml(r.service) + '</td>' +
          '<td>' + statusPill(r.status) + '</td>' +
          '<td class="muted">' + reminderInfo(r) + '</td>' +
          '<td><div class="row-actions">' +
            '<button data-act="arrived" data-id="' + r.id + '">Tiba</button>' +
            '<button data-act="done" data-id="' + r.id + '">Selesai</button>' +
            '<button data-act="noshow" data-id="' + r.id + '">X hadir</button>' +
            '<button data-act="edit" data-id="' + r.id + '" data-starts="' + r.starts_at + '">Ubah</button>' +
            '<button data-act="cancel" data-id="' + r.id + '" class="danger">Batal</button>' +
          '</div></td>' +
        '</tr>';
      }).join('');
    });
  }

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

  document.querySelectorAll('.tabs button').forEach(function (b) {
    b.addEventListener('click', function () {
      document.querySelectorAll('.tabs button').forEach(function (x) { x.classList.remove('active'); });
      b.classList.add('active');
      currentTab = b.dataset.tab;
      window.__q = '';
      document.getElementById('search').value = '';
      load();
    });
  });

  document.getElementById('searchBtn').addEventListener('click', function () {
    window.__q = document.getElementById('search').value.trim();
    load();
  });

  document.getElementById('rows').addEventListener('click', function (e) {
    var btn = e.target.closest('button');
    if (!btn) return;
    var id = btn.dataset.id;
    var act = btn.dataset.act;
    if (act === 'arrived') post('/api/appointments/' + id + '/status', { status: 'ARRIVED' }).then(function () { load(); });
    if (act === 'done') post('/api/appointments/' + id + '/status', { status: 'DONE' }).then(function () { load(); });
    if (act === 'noshow') post('/api/appointments/' + id + '/status', { status: 'NO_SHOW' }).then(function () { load(); });
    if (act === 'cancel') {
      if (confirm('Batalkan temujanji ini? Peringatan akan berhenti.')) {
        post('/api/appointments/' + id + '/status', { status: 'CANCELLED' }).then(function () { load(); setFlash('Dibatalkan. Peringatan berhenti.'); });
      }
    }
    if (act === 'edit') {
      var dlg = document.getElementById('editDlg');
      var starts = new Date(new Date(btn.dataset.starts).getTime() + 8 * 3600000);
      document.getElementById('eDate').value = starts.toISOString().slice(0, 10);
      document.getElementById('eTime').value = starts.toISOString().slice(11, 16);
      document.getElementById('eMsg').textContent = '';
      dlg.returnValue = '';
      dlg.showModal();
      document.getElementById('eSave').onclick = function (ev) {
        ev.preventDefault();
        var date = document.getElementById('eDate').value;
        var time = document.getElementById('eTime').value;
        post('/api/appointments/' + id + '/reschedule', { date: date, time: time }).then(function (j) {
          if (j.ok) {
            dlg.close();
            load();
            setFlash('Temujanji diubah. Flag peringatan telah direset.' + (j.overlap ? ' (AMARAN: bertindih)' : ''));
          } else {
            document.getElementById('eMsg').textContent = j.error || 'Gagal';
          }
        });
      };
    }
  });

  // demo strip
  fetch('/health').then(function (r) { return r.json(); }).then(function (h) {
    if (h.demo) {
      document.getElementById('demoStrip').hidden = false;
      document.getElementById('ffBtn').addEventListener('click', function () {
        post('/demo/fast-forward', { hours: 24 }).then(function (j) {
          document.getElementById('ffResult').textContent =
            'Majukan ' + j.fastForwardedHours + 'j — ' + j.sentCount + ' peringatan dihantar (simulasi). Lihat Peti mesej keluar.';
          load();
        });
      });
    }
  });

  load();
})();
