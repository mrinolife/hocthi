/* boot.js — must load in <head> BEFORE the stylesheet.
   Lives in its own file (not inline) because the server's CSP is
   script-src 'self' with no 'unsafe-inline': inline scripts are blocked. */

/* If this page loads at a path missing its trailing slash (e.g. mounted
   under a host/subpath without one), every relative asset would resolve
   one directory too high and 404. Fix the URL before anything else loads. */
if (!location.pathname.endsWith('/')) {
  location.replace(location.pathname + '/' + location.search + location.hash);
}

/* Apply the saved light/dark choice before the stylesheet paints anything,
   so switching theme (or opening on a device whose OS theme differs from
   the saved choice) never flashes the wrong colors first. */
(function () {
  var saved = localStorage.getItem('hocthi.theme.v1');
  var theme = (saved === 'light' || saved === 'dark') ? saved :
    ((window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light');
  document.documentElement.setAttribute('data-theme', theme);
})();

/* Register the offline service worker (was inline at the bottom of the page,
   where CSP silently blocked it — offline mode never actually engaged). */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', function () {
    navigator.serviceWorker.register('sw.js').catch(function () {});
  });
}
