import { startTransition, StrictMode } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { RouterProvider } from "@tanstack/react-router";
import { hydrateStart } from "@tanstack/react-start/client";

// Back or Forward can select another history entry while the scripts
// for a reloaded page are arriving. In that case the server DOM belongs
// to a different route. Mount the selected route without a second request.
// Hash-only changes (including removed email grants) keep the same markup.
function changedDocumentRoute() {
  const entry = performance.getEntriesByType?.("navigation")[0];
  if (!entry?.name) return false;
  const initial = new URL(entry.name);
  return initial.pathname !== location.pathname || initial.search !== location.search;
}

void hydrateStart().then((router) => {
  startTransition(() => {
    const app = (
      <StrictMode>
        <RouterProvider router={router} />
      </StrictMode>
    );
    if (changedDocumentRoute()) createRoot(document).render(app);
    else hydrateRoot(document, app);
  });
});
