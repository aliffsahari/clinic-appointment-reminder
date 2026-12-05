'use strict';
// Tukar/Batal page logic. External file (CSP blocks inline scripts).
(function () {
  var q = new URLSearchParams(location.search);
  var apptId = q.get('appt');
  var token = q.get('t');
  var action = q.get('action');

  fetch('/api/change-lookup?appt=' + encodeURIComponent(apptId) + '&t=' + encodeURIComponent(token))
    .then(function (r) { return r.json(); })
    .then(function (j) {
      if (!j.ok) {
        document.getElementById('greeting').textContent = 'Pautan tidak sah. Sila hubungi klinik untuk tukar temujanji.';
        return;
      }
      if (j.status === 'CANCELLED') {
        document.getElementById('greeting').textContent = 'Temujanji ini telah dibatalkan. Untuk buat temujanji baharu, sila hubungi klinik.';
        return;
      }
      var opts = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kuala_Lumpur' };
      var when = new Date(j.starts_at).toLocaleString('ms-MY', opts);
      document.getElementById('greeting').textContent =
        'Temujanji anda: ' + j.service + ', ' + when + ' (' + (j.status === 'RESCHEDULE_REQUESTED' ? 'menunggu pengesahan staf' : 'disahkan') + ')';
      if (action === 'batal') {
        document.getElementById('cancelBox').hidden = false;
        document.getElementById('cancelBox').scrollIntoView();
      } else {
        document.getElementById('rescheduleBox').hidden = false;
        // sensible default: same time one week later
        var d = new Date(new Date(j.starts_at).getTime() + 7 * 24 * 3600000);
        var myt = new Date(d.getTime() + 8 * 3600000);
        document.getElementById('newDate').value = myt.toISOString().slice(0, 10);
        document.getElementById('newTime').value = myt.toISOString().slice(11, 16);
      }
    })
    .catch(function () {
      document.getElementById('greeting').textContent = 'Gagal memuatkan. Sila muat semula muka surat ini.';
    });

  document.getElementById('submitChange').addEventListener('click', function () {
    var date = document.getElementById('newDate').value;
    var time = document.getElementById('newTime').value;
    if (!date || !time) { alert('Sila pilih tarikh dan masa baharu.'); return; }
    fetch('/api/change-request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appt: apptId, t: token, date: date, time: time }),
    }).then(function (r) { return r.json(); }).then(function (j) {
      document.getElementById('result').innerHTML = j.ok
        ? '<div class="flash">Permintaan tukar masa anda (' + date + ' ' + time + ') telah dihantar. Staf klinik akan WhatsApp anda untuk sahkan masa baharu.</div>'
        : '<div class="flash warn">' + (j.error || 'Gagal') + '</div>';
      document.getElementById('rescheduleBox').hidden = true;
    });
  });

  document.getElementById('submitCancel').addEventListener('click', function () {
    if (!confirm('Betul anda mahu batalkan temujanji ini?')) return;
    fetch('/api/change-request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appt: apptId, t: token, cancel: true }),
    }).then(function (r) { return r.json(); }).then(function (j) {
      document.getElementById('result').innerHTML = j.ok
        ? '<div class="flash">Temujanji anda telah dibatalkan. Terima kasih.</div>'
        : '<div class="flash warn">' + (j.error || 'Gagal') + '</div>';
      document.getElementById('rescheduleBox').hidden = true;
      document.getElementById('cancelBox').hidden = true;
    });
  });
})();
