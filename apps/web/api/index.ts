/**
 * The Carepot API on the site's own address. Everything under /api (and the
 * anchor's stellar.toml) is passed on to the server named in API_ORIGIN, so a
 * phone only ever talks to this site.
 *
 * Two headers go along: the visitor's IP as Vercel saw it, for the server's
 * rate limits, and the token Vercel signs for this project's functions. The
 * server believes the IP only with that token (apps/api/src/site.ts).
 */
const REQUEST_HEADERS = [
  "accept",
  "content-type",
  "if-none-match",
  // Other wallets may use the anchor from their own sites, so CORS checks go through too.
  "origin",
  "access-control-request-method",
  "access-control-request-headers",
];
/** About this one connection, or no longer true once fetch has unpacked the body. */
const DROP = ["connection", "content-encoding", "content-length", "keep-alive", "transfer-encoding"];

export async function forward(
  request: Request,
  origin: string | undefined,
  send: typeof fetch = fetch,
): Promise<Response> {
  if (!origin) return Response.json({ error: "API_ORIGIN is not set" }, { status: 503 });
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api(?=\/|$)/, "") || "/";
  const headers = new Headers();
  for (const h of REQUEST_HEADERS) {
    const v = request.headers.get(h);
    if (v) headers.set(h, v);
  }
  const ip =
    request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const token = request.headers.get("x-vercel-oidc-token");
  if (ip && token) {
    headers.set("x-carepot-client-ip", ip);
    headers.set("x-carepot-site-token", token);
  }
  try {
    const r = await send(`${origin.replace(/\/+$/, "")}${path}${url.search}`, {
      method: request.method,
      headers,
      redirect: "manual",
      ...(request.method === "GET" || request.method === "HEAD" ? {} : { body: await request.arrayBuffer() }),
    });
    const out = new Headers(r.headers);
    for (const h of DROP) out.delete(h);
    return new Response(r.body, { status: r.status, headers: out });
  } catch (e) {
    console.error("[api] server unreachable:", (e as Error).message);
    // `offline` tells the app that nothing was asked of the server at all.
    return Response.json({ error: "the Carepot server can't be reached", offline: true }, { status: 502 });
  }
}

export default {
  fetch: (request: Request) => forward(request, process.env.API_ORIGIN),
};
