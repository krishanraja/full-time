import { createFileRoute } from "@tanstack/react-router";
import { emptyDispatchBody } from "@/lib/api/editorial-request";
import { isCronAuthorized } from "@/lib/cron-auth";

export const Route = createFileRoute("/api/internal/rehearsal")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!isCronAuthorized(request)) return new Response("Unauthorized", { status: 401 });
        if (process.env.ENABLE_PRIVATE_REHEARSALS !== "true") {
          return Response.json({ error: "Private rehearsals are disabled." }, { status: 409 });
        }
        const params = new URL(request.url).searchParams;
        const matchId = params.get("matchId");
        const token = params.get("token");
        if (
          !matchId ||
          !/^[a-zA-Z0-9_-]{1,100}$/.test(matchId) ||
          (token !== null && !/^[a-zA-Z0-9_.:-]{1,120}$/.test(token)) ||
          params.getAll("matchId").length !== 1 ||
          params.size !== (token === null ? 1 : 2) ||
          !(await emptyDispatchBody(request))
        )
          return Response.json(
            { error: "Use one matchId, an optional retry token and an empty body." },
            { status: 400 },
          );
        const started = Date.now();
        const requestId = request.headers.get("x-vercel-id");
        console.log(
          JSON.stringify({ level: "info", message: "rehearsal_started", requestId, matchId }),
        );
        try {
          const result = await (
            await import("@/lib/pundit/pundit-rehearsal.server")
          ).runScriptRehearsal(matchId, token ? `manual:${token}` : `manual:script/${matchId}`);
          if (!result)
            return Response.json(
              { error: "Check the prior request or existing run." },
              { status: 409 },
            );
          console.log(
            JSON.stringify({
              level: "info",
              message: "rehearsal_completed",
              requestId,
              matchId,
              durationMs: Date.now() - started,
              status: result.status,
            }),
          );
          return Response.json(result);
        } catch (error: unknown) {
          console.error(
            JSON.stringify({
              level: "error",
              message: "rehearsal_failed",
              requestId,
              matchId,
              durationMs: Date.now() - started,
              error: error instanceof Error ? error.message : String(error),
            }),
          );
          return Response.json({ error: "Rehearsal failed closed." }, { status: 500 });
        }
      },
    },
  },
});
