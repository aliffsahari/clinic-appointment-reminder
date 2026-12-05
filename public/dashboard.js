'use strict';
// Dashboard logic. CSRF uses the double-submit cookie pattern (csrf.js).
(function () {
  function csrf() {
    return window.csrfToken ? window.csrfToken() : '';
  }

  var currentTab = 'today';
  var flash = document.getElementById('flash');

  var logoutField = document.getElementById('logoutCsrf');
  if (logoutField) logoutField.value = csrf();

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
    if (currentTab === 'day' && window.__calDate) url += '&date=' + window.__calDate;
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

  // ---------- month calendar ----------
  var calMonth = (function () {
    var p = new Date(Date.now() + 8 * 3600000);
    return p.toISOString().slice(0, 7); // YYYY-MM in MYT
  })();
  var MONTH_NAMES = ['Januari', 'Februari', 'Mac', 'April', 'Mei', 'Jun', 'Julai', 'Ogos', 'September', 'Oktober', 'November', 'Disember'];

  function loadCalendar() {
    document.getElementById('calTitle').textContent =
      MONTH_NAMES[Number(calMonth.slice(5, 7)) - 1] + ' ' + calMonth.slice(0, 4);
    fetch('/api/appointments?tab=calendar&month=' + calMonth)
      .then(function (r) { return r.json(); })
      .then(function (j) {
        var byDay = {};
        (j.rows || []).forEach(function (r) {
          var myt = new Date(new Date(r.starts_at).getTime() + 8 * 3600000);
          var day = String(myt.getUTCDate()).padStart(2, '0');
          if (!byDay[day]) byDay[day] = [];
          var hh = String(myt.getUTCHours()).padStart(2, '0');
          var mm2 = String(myt.getUTCMinutes()).padStart(2, '0');
          byDay[day].push({ time: hh + ':' + mm2, name: r.name, status: r.status, id: r.id });
        });
        renderCalendar(byDay);
      });
  }

  function renderCalendar(byDay) {
    var grid = document.getElementById('calGrid');
    var [y, m] = calMonth.split('-').map(Number);
    var todayMyt = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    var firstDow = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(); // 0=Sun
    var daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    var html = '<thead><tr><th>Aha</th><th>Isn</th><th>Sel</th><th>Rab</th><th>Kha</th><th>Jum</th><th>Sab</th></tr></thead><tbody><tr>';
    var cell = 0;
    for (var s = 0; s < firstDow; s++) { html += '<td></td>'; cell++; }
    for (var d = 1; d <= daysInMonth; d++) {
      var key = String(d).padStart(2, '0');
      var isToday = (calMonth + '-' + key) === todayMyt;
      var items = (byDay[key] || []).filter(function (i) { return i.status !== 'CANCELLED'; });
      var cls = 'cal-day' + (isToday ? ' cal-today' : '');
      html += '<td class="' + cls + '" data-date="' + calMonth + '-' + key + '"><div class="cal-num">' + d + '</div>';
      items.slice(0, 3).forEach(function (i) {
        html += '<div class="cal-evt" title="' + escapeHtml(i.time + ' ' + i.name) + '">' + i.time + ' ' + escapeHtml(i.name.split(' ')[0]) + '</div>';
      });
      if (items.length > 3) html += '<div class="cal-evt">+' + (items.length - 3) + ' lagi</div>';
      html += '</td>';
      cell++;
      if (cell % 7 === 0 && d < daysInMonth) html += '</tr><tr>';
    }
    while (cell % 7 !== 0) { html += '<td></td>'; cell++; }
    html += '</tr></tbody>';
    grid.innerHTML = html;
  }

  function shiftMonth(delta) {
    var y = Number(calMonth.slice(0, 4));
    var m = Number(calMonth.slice(5, 7)) + delta;
    if (m < 1) { m = 12; y--; }
    if (m > 12) { m = 1; y++; }
    calMonth = y + '-' + String(m).padStart(2, '0');
    loadCalendar();
  }

  document.getElementById('calPrev').addEventListener('click', function () { shiftMonth(-1); });
  document.getElementById('calNext').addEventListener('click', function () { shiftMonth(1); });
  document.getElementById('calToday').addEventListener('click', function () {
    calMonth = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 7);
    loadCalendar();
    window.__q = '';
    document.getElementById('search').value = '';
    currentTab = 'today';
    document.querySelectorAll('.tabs button').forEach(function (x) {
      x.classList.toggle('active', x.dataset.tab === 'today');
    });
    load();
  });

  // Click a day -> load that day's schedule into the table below.
  document.getElementById('calGrid').addEventListener('click', function (e) {
    var td = e.target.closest('td.cal-day');
    if (!td) return;
    document.querySelectorAll('.tabs button').forEach(function (x) { x.classList.remove('active'); });
    currentTab = 'day';
    window.__calDate = td.dataset.date;
    window.__q = '';
    document.getElementById('search').value = '';
    load();
  });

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

  // ---------- due-reminder strip on the dashboard (click mode) ----------
  function loadDueReminders() {
    fetch('/api/reminders/pending').then(function (r) { return r.json(); }).then(function (j) {
      var box = document.getElementById('dueReminders');
      var listEl = document.getElementById('dueList');
      var countEl = document.getElementById('dueCount');
      var rows = j.rows || [];
      if (!rows.length) { box.hidden = true; return; }
      box.hidden = false;
      countEl.textContent = rows.length;
      listEl.innerHTML = rows.map(function (r) {
        return '<div class="due-row">' +
          '<span><strong>' + escapeHtml(r.patient) + '</strong> <span class="muted">(' + r.phone_masked + ')</span> — ' +
          (r.kind === 'day_before' ? 'sehari sebelum' : 'hari temujanji') + '</span>' +
          '<span class="due-actions">' +
          '<a class="button primary" style="margin:0;padding:6px 12px" href="' + r.wa + '" target="_blank" rel="noopener">Buka WhatsApp</a>' +
          '<button data-id="' + r.appointment_id + '" data-kind="' + r.kind + '" class="due-sent secondary" style="margin:0;padding:6px 12px">Tanda dihantar</button>' +
          '</span></div>';
      }).join('');
    }).catch(function () { /* dashboard still loads without it */ });
  }

  document.getElementById('dueList').addEventListener('click', function (e) {
    var btn = e.target.closest('button.due-sent');
    if (!btn) return;
    btn.disabled = true;
    fetch('/api/reminders/' + btn.dataset.id + '/' + btn.dataset.kind + '/sent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-csrf-token': window.csrfToken() },
      body: '{}',
    }).then(function () { loadDueReminders(); });
  });

  // demo strip: fast-forward with different steps; smaller steps land inside
  // reminder windows, 24h may overshoot tomorrow's appointments (honest UX).
  fetch('/health').then(function (r) { return r.json(); }).then(function (h) {
    if (h.demo) {
      document.getElementById('demoStrip').hidden = false;
      // Show judges the email quota so the cap is transparent.
      if (h.emailQuota) {
        document.getElementById('emailQuota').textContent =
          'Emel demo: ' + h.emailQuota.used + '/' + h.emailQuota.limit + ' sejam digunakan';
      }
      function wire(btnId, hours) {
        var btn = document.getElementById(btnId);
        if (!btn) return;
        btn.addEventListener('click', function () {
          btn.disabled = true;
          post('/api/demo/fast-forward', { hours: hours }).then(function (j) {
            btn.disabled = false;
            var detail = j.sentCount + ' peringatan dihantar';
            if (j.skipped && j.skipped.length) detail += ', ' + j.skipped.length + ' dilepasi';
            document.getElementById('ffResult').textContent =
              '+' + j.fastForwardedHours + 'j → ' + detail + ' (simulasi). Lihat Peti mesej keluar.';
            load();
          }).catch(function () { btn.disabled = false; });
        });
      }
      wire('ffBtn2', 2);
      wire('ffBtn', 24);
    }
  });

  load();
  loadCalendar();
  loadDueReminders();
})();
