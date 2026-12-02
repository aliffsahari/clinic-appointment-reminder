'use strict';
// Shared CSRF helper: reads the non-HttpOnly clinic.csrf cookie (double-submit
// pattern) and returns it. All fetch POSTs must send it as x-csrf-token.
function csrfToken() {
  var m = document.cookie.match(/(?:^|;\s*)clinic\.csrf=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : '';
}
window.csrfToken = csrfToken;
