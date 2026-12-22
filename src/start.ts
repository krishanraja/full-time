import { createStart, createMiddleware } from "@tanstack/react-start";

import { renderErrorPage } from "./lib/error-page";
import { attachSupabaseAuth } from "@/integrations/supabase/auth-attacher";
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

export const startInstance = createStart(() => ({
  // Without browser storage there is no bearer token. Public functions can
  // still run. Private functions independently require a verified server session.
  functionMiddleware:
    typeof window !== "undefined" && !hasClientSupabaseConfig() ? [] : [attachSupabaseAuth],
  requestMiddleware: [errorMiddleware],
}));
