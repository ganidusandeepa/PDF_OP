/* PDF Studio — ensure shared review/sign links resolve assets from the app root. */
(function () {
  'use strict';
  if (/^\/(r|s)\//.test(location.pathname)) {
    const base = document.createElement('base');
    base.href = '/';
    document.head.appendChild(base);
  }
})();
