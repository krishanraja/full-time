import { CONSENT_CHANGED, CONSENT_KEY } from "./consent";

// Nothing loads until the listener has said yes. A yes given on this page
// loads the script then, once, without a reload, even in a browser that will
// not store it.
//
// An email link can initially contain a sign-in code or fragment. Avoid
// loading either third-party script on that document, even before hydration
// and on the plain-HTML error page. Keep the decision for this document
// after an email grant has been removed from the browser's address.
// Local test editions also stay out of both measurement systems.
export function guardAnalytics(script: string) {
  return `(function(){
  if (window.__ftPrivateReturn) return;
  var privateKey = /^(?:code|access_token|refresh_token|provider_token|provider_refresh_token|token|token_hash|error|error_code|error_description|session_id|email)$/i;
  try {
    var params = new URLSearchParams(location.search);
    var fragment = new URLSearchParams(location.hash.slice(1));
    if (${import.meta.env.DEV ? "params.get('fixture') === 'today' || " : ""}params.get('link') === 'failed' ||
        Array.from(params.keys()).some(k=>privateKey.test(k)) ||
        Array.from(fragment.keys()).some(k=>privateKey.test(k))) {
      window.__ftPrivateReturn = true;
      return;
    }
  } catch (_) { return; }
  var started = false;
  function start(given) {
    var answer = given && given.detail;
    if (!answer) try { answer = localStorage.getItem('${CONSENT_KEY}'); } catch (_) { return; }
    if (started || answer !== 'yes') return;
    started = true;
    ${script}
  }
  start();
  if (!started) addEventListener('${CONSENT_CHANGED}', start);
})();`;
}

// Public tag id. Normal navigation still uses GA4 history tracking.
export const GOOGLE_TAG_ID = "G-W2QL8RKFJ1";
export const GOOGLE_TAG_SRC = `https://www.googletagmanager.com/gtag/js?id=${GOOGLE_TAG_ID}`;
export const GOOGLE_TAG_INIT = guardAnalytics(`
window.dataLayer = window.dataLayer || [];
window.gtag = function(){window.dataLayer.push(arguments);};
window.gtag('js', new Date());
window.gtag('config', '${GOOGLE_TAG_ID}');
var tag=document.createElement('script');
tag.async=true;
tag.src='${GOOGLE_TAG_SRC}';
document.head.appendChild(tag);`);
export const GOOGLE_TAG_HTML = `<script>${GOOGLE_TAG_INIT}</script>`;
