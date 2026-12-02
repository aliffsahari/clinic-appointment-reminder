'use strict';
// Reply simulation page logic. External file (CSP allows no inline scripts).
(function () {
  document.getElementById('replyForm').addEventListener('submit', function (e) {
    e.preventDefault();
    fetch('/api/replies/simulate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-csrf-token': window.csrfToken() },
      body: JSON.stringify({ phone: document.getElementById('phone').value, text: document.getElementById('text').value }),
    }).then(function (r) { return r.json(); }).then(function (j) {
      document.getElementById('result').innerHTML = '<div class="flash' + (j.intent ? '' : ' warn') + '"><pre class="wa">' +
        JSON.stringify(j, null, 1) + '</pre></div>';
    });
  });
})();
