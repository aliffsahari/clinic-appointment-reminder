'use strict';
// Confirm page. Prefills from #data=<base64url JSON> (never sent to server),
// or supports manual entry for walk-ins. Speed target: <15 seconds.

(function () {
  var force = false;

  fetch('/config/services').then(function (r) { return r.json(); }).then(function (s) {
    var sel = document.getElementById('cService');
    (s.services || []).forEach(function (sv) {
      var o = document.createElement('option');
      o.value = sv.name;
      o.textContent = sv.name;
      sel.appendChild(o);
    });
  });

  // Prefill from fragment (staff tapped the link inside the patient's
  // WhatsApp message) or from sessionStorage fallback set by /book.
  var prefilled = false;
  if (location.hash.startsWith('#data=')) {
    try {
      var b64 = location.hash.slice(6).replace(/-/g, '+').replace(/_/g, '/');
      var data = JSON.parse(decodeURIComponent(escape(atob(b64))));
      document.getElementById('cName').value = data.name || '';
      document.getElementById('cPhone').value = data.phone || '';
      document.getElementById('cEmail').value = data.email || '';
      document.getElementById('cDate').value = data.date || '';
      if (data.service) {
        var sel = document.getElementById('cService');
        for (var i = 0; i < sel.options.length; i++) {
          if (sel.options[i].value === data.service) sel.selectedIndex = i;
        }
      }
      document.getElementById('cRemindBefore').checked = !!data.remindDayBefore;
      document.getElementById('cRemindDayOf').checked = !!data.remindDayOf;
      document.getElementById('cConsent').checked = !!data.consent;
      prefilled = true;
    } catch (e) { /* bad payload — staff enters manually */ }
  }
  if (!prefilled) {
    try {
      var last = sessionStorage.getItem('lastBooking');
      if (last && last.startsWith(location.origin + '/staff/confirm#data=')) {
        location.replace(last); // same prefill path, keeps history clean
        return;
      }
    } catch (e2) { /* storage unavailable */ }
  }
  if (!prefilled) {
    // Manual entry default: today, next quarter-hour
    var now = new Date(Date.now() + 8 * 3600000);
    var mins = Math.ceil(now.getUTCMinutes() / 15) * 15;
    if (mins >= 60) { now.setUTCHours(now.getUTCHours() + 1); mins = 0; }
    document.getElementById('cDate').value = now.toISOString().slice(0, 10);
    document.getElementById('cTime').value = String(now.getUTCHours()).padStart(2, '0') + ':' + String(mins).padStart(2, '0');
    document.getElementById('cConsent').checked = true; // walk-in consent given verbally; untick if not
  }

  function post(url, body) {
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-csrf-token': window.csrfToken() },
      body: JSON.stringify(body),
    }).then(function (r) { return r.json().then(function (j) { j._status = r.status; return j; }); });
  }

  document.getElementById('confirmForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var body = {
      name: document.getElementById('cName').value.trim(),
      phone: document.getElementById('cPhone').value.trim(),
      email: document.getElementById('cEmail').value.trim(),
      service: document.getElementById('cService').value,
      date: document.getElementById('cDate').value,
      time: document.getElementById('cTime').value,
      remind_day_before: document.getElementById('cRemindBefore').checked,
      remind_day_of: document.getElementById('cRemindDayOf').checked,
      consent: document.getElementById('cConsent').checked,
      notes: document.getElementById('cNotes').value.trim(),
      force: force,
    };
    post('/api/confirm', body).then(function (j) {
      if (j._status === 403) {
        alert('Sesi tamat. Muat semula muka surat dan cuba lagi.');
        location.reload();
        return;
      }
      if (j._status === 409 && j.error === 'overlap') {
        force = true;
        document.getElementById('overlapWarn').hidden = false;
        return;
      }
      if (!j.ok) {
        alert(j.error || 'Gagal');
        return;
      }
      document.getElementById('confirmForm').hidden = true;
      document.getElementById('overlapWarn').hidden = true;
      document.getElementById('result').hidden = false;
      document.getElementById('rName').textContent = body.name;
      document.getElementById('rPhone').textContent = j.phone;
      document.getElementById('rWa').href = j.wa;
      // fetch the exact message for preview
      fetch('/api/appointments/' + j.id + '/reminders/relink').then(function (r) { return r.json(); }).catch(function () {});
    });
  });

  document.getElementById('anotherBtn').addEventListener('click', function () {
    location.href = '/staff/confirm';
  });
})();
