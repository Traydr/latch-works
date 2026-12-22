import { createFileRoute } from "@tanstack/react-router";
import { SendLinkInputSchema } from "@/features/to-archive/to-archive-contract";
import { requireGatherBoxToken } from "../server/auth/gather-box-tokens";
import { sendLink } from "../server/to-archive/archive-links";

/**
 * To archive for Gather Box, behind a Gather Box token: GET checks the address and the token, POST
 * sends one page. It answers with what became of the link, and nothing else in the list.
 */
export const Route = createFileRoute("/api/to-archive")({
  server: {
    handlers: {
      GET: async ({ request }) =>
        (await requireGatherBoxToken(request)) ?? Response.json({ ok: true }),
      POST: async ({ request }) => {
        const unauthorized = await requireGatherBoxToken(request);

        if (unauthorized) return unauthorized;

        const input = SendLinkInputSchema.safeParse(await request.json().catch(() => null));

        if (!input.success) {
          return Response.json({ error: "Send a url and an action." }, { status: 400 });
        }

        const outcome = await sendLink(input.data);

        return outcome
          ? Response.json({ kind: outcome.kind })
          : Response.json({ error: "That isn't a link Pane View can store." }, { status: 422 });
      },
    },
  },
});
