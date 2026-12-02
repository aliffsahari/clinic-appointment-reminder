'use strict';
// /book — client-side only. Builds the wa.me link and the staff confirm link.
// The staff link payload lives ONLY in the URL fragment (#data=...) which is
// never sent to the server. Nothing is stored server-side.

(function () {
  var CFG = { clinicName: '', clinicPhone: '', appUrl: '' };

  fetch('/config/clinic').then(function (r) { return r.json(); }).then(function (c) {
    CFG = c;
  });

  fetch('/config/services').then(function (r) { return r.json(); }).then(function (s) {
    var sel = document.getElementById('service');
    (s.services || []).forEach(function (sv) {
      var o = document.createElement('option');
      o.value = sv.name;
      o.textContent = sv.name;
      sel.appendChild(o);
    });
  });

  function b64url(obj) {
    return btoa(unescape(encodeURIComponent(JSON.stringify(obj))))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function buildMessage(f) {
    return [
      'Salam, saya ingin buat temujanji di ' + CFG.clinicName + '.',
      '',
      'Nama: ' + f.name,
      'Telefon: ' + f.phone,
      'Servis: ' + f.service,
      'Tarikh pilihan: ' + f.date,
      'Waktu pilihan: ' + f.window,
      f.note ? 'Catatan: ' + f.note : null,
      'Peringatan sehari sebelum: ' + (f.remindDayBefore ? 'Ya' : 'Tidak'),
      'Peringatan hari temujanji: ' + (f.remindDayOf ? 'Ya' : 'Tidak'),
      'Persetujuan WhatsApp: Ya',
    ].filter(Boolean).join('\n');
  }

  document.getElementById('bookForm').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!document.getElementById('consent').checked) return;
    var f = {
      name: document.getElementById('name').value.trim(),
      phone: document.getElementById('phone').value.trim(),
      service: document.getElementById('service').value,
      date: document.getElementById('date').value,
      window: document.getElementById('window').value,
      note: document.getElementById('note').value.trim(),
      remindDayBefore: document.getElementById('remindDayBefore').checked,
      remindDayOf: document.getElementById('remindDayOf').checked,
      consent: true,
      ts: Date.now(),
    };
    if (!f.name || !f.phone || !f.date) return;
    var msg = buildMessage(f);
    var staffLink = CFG.appUrl + '/staff/confirm#data=' + b64url(f);
    var full = msg + '\n\n(Link rujukan staf akan dihantar melalui sistem kami)';
    var wa = 'https://wa.me/' + CFG.clinicPhone + '?text=' + encodeURIComponent(full);
    // The staff link is carried in the fragment of the page the staff opens
    // from the WhatsApp Web companion (desktop) or copied by staff. To keep
    // the patient message clean we do NOT include the staff link in it.
    try { sessionStorage.setItem('lastBooking', staffLink); } catch (err) {}
    document.getElementById('done').hidden = false;
    var a = document.getElementById('waLink');
    a.href = wa;
    window.open(wa, '_blank');
  });
})();
