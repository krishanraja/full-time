import { createStart, createMiddleware, createCsrfMiddleware } from "@tanstack/react-start";

import { renderErrorPage } from "./lib/error-page";
import { emailReturn } from "./lib/email-return";
import { hasClientSupabaseConfig } from "@/lib/supabase-availability";

const errorMiddleware = createMiddleware().server(async ({ next }) => {
  try {
    return await next();
  } catch (error) {
    if (error != null && typeof error === "object" && "statusCode" in error) {
      throw error;
    }
    console.error(error);
    return new Response(renderErrorPage(), {
      status: 500,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
});

// Keep the generated token attachment global for every server function.
// Loading it at document startup would make public Play depend on the
// entire Supabase client, even on a fresh device without a session.
const attachBrowserSession = createMiddleware({ type: "function" }).client(async (options) => {
  if (!hasClientSupabaseConfig()) return options.next();
  const signingIn = emailReturn();
  if (signingIn && !(await signingIn)) return options.next();
  const { attachSupabaseAuth } = await import("@/integrations/supabase/auth-attacher");
  const attach = attachSupabaseAuth.options.client;
  if (!attach) throw new Error("Session middleware is unavailable.");
  return attach(options);
});

// Browser RPCs are same-origin. Explicit HTTP handlers have separate
// trust boundaries, including the signed webhook and scheduled requests.
const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === "serverFn",
});

export const startInstance = createStart(() => ({
  // Without browser storage there is no bearer token. Public functions can
  // still run. Private functions independently require a verified server session.
  functionMiddleware: [attachBrowserSession],
  requestMiddleware: [errorMiddleware, csrfMiddleware],
}));
