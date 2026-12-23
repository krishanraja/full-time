// This has to run before the entry bundle can load. WebKit can remember
// a failed preload across a normal reload. Refresh only our static script
// headers, once, on an explicit retry. Leave the ordinary link usable if
// inline scripts are blocked. Never delay a reload for a stuck request.
export const PLAYER_RELOAD = String.raw`(function(link) {
  if (!link || !window.fetch || !window.AbortController || !Promise.allSettled) return;
  var busy = false;
  link.addEventListener("click", function(event) {
    if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey ||
        event.shiftKey || event.altKey) return;
    var scripts = new Set();
    document.head.querySelectorAll('link[rel="modulepreload"]').forEach(function(node) {
      var path = node.getAttribute("href");
      if (/^\/assets\/[\w.$-]+\.js$/.test(path) && scripts.size < 12) scripts.add(path);
    });
    if (!scripts.size) return;
    event.preventDefault();
    if (busy) return;
    busy = true;
    var url = location.href;
    var controller = new AbortController();
    function finish() {
      if (!busy) return;
      busy = false;
      clearTimeout(timer);
      controller.abort();
      if (link.isConnected && location.href === url) location.reload();
    }
    var timer = setTimeout(finish, 900);
    Promise.allSettled(Array.from(scripts, function(path) {
      return fetch(path, {
        method: "HEAD", cache: "reload", credentials: "omit", mode: "same-origin",
        redirect: "error", referrerPolicy: "no-referrer", signal: controller.signal
      });
    })).then(finish);
  });
})(document.currentScript && document.currentScript.previousElementSibling);`;
