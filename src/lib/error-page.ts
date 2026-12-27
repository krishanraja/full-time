import { GOOGLE_TAG_HTML } from "./google-tag";

export function renderErrorPage(): string {
  return `<!doctype html>
<html lang="en">
  <head>
${GOOGLE_TAG_HTML}
    <meta charset="utf-8" />
    <title>This page didn&rsquo;t load</title>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <link rel="icon" href="/favicon.ico" sizes="48x48" />
    <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
    <link rel="apple-touch-icon" href="/apple-touch-icon.png" sizes="180x180" />
    <style>
      /* Stands alone when the app's assets are down: the system font, the
         app's umber ground and cream ink inline, nothing loaded. */
      body { font: 17px/1.4 system-ui, -apple-system, sans-serif; background: #1c1611; color: #f1e9da; display: grid; place-items: center; min-height: 100vh; margin: 0; padding: 18px; }
      .card { max-width: 28rem; width: 100%; }
      h1 { font-size: 2rem; line-height: 1.05; margin: 0 0 0.75rem; text-wrap: balance; }
      p { color: #b9ac98; margin: 0 0 1.5rem; text-wrap: balance; }
      .actions { display: flex; gap: 1.25rem; align-items: center; flex-wrap: wrap; }
      a, button { min-height: 44px; display: inline-flex; align-items: center; font: inherit; font-weight: 600; cursor: pointer; }
      .primary { padding: 0 1.25rem; border: 0; border-radius: 0; background: #f1e9da; color: #1c1611; }
      .secondary { color: #f1e9da; text-decoration: underline 2px; text-underline-offset: 0.24em; }
      :focus-visible { outline: 2px solid #f1e9da; outline-offset: 3px; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>This page didn&rsquo;t load</h1>
      <p>Something went wrong on our end. You can try refreshing or head back home.</p>
      <div class="actions">
        <button class="primary" onclick="location.reload()">Try again</button>
        <a class="secondary" href="/">Go home</a>
      </div>
    </div>
  </body>
</html>`;
}
