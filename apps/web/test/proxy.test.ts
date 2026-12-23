import { describe, expect, it } from "vitest";
import { forward } from "../api/index";

const vercel = { "x-real-ip": "1.2.3.4", "x-vercel-oidc-token": "signed-by-vercel" };

function server(reply: () => Response = () => Response.json({ ok: true })) {
  const calls: { url: string; init: RequestInit }[] = [];
  const send = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return reply();
  }) as unknown as typeof fetch;
  return { calls, send };
}

describe("the site's /api function", () => {
  it("passes a read on with its path and query, the visitor's IP and Vercel's token", async () => {
    const { calls, send } = server();
    const r = await forward(
      new Request("https://carepot.example/api/pots/C1/ledger?limit=5", { headers: vercel }),
      "https://server.example/",
      send,
    );
    expect(await r.json()).toEqual({ ok: true });
    expect(calls[0]?.url).toBe("https://server.example/pots/C1/ledger?limit=5");
    const h = new Headers(calls[0]?.init.headers);
    expect(h.get("x-carepot-client-ip")).toBe("1.2.3.4");
    expect(h.get("x-carepot-site-token")).toBe("signed-by-vercel");
  });

  it("never passes on a visitor's own copy of those headers, or their cookies", async () => {
    const { calls, send } = server();
    await forward(
      new Request("https://carepot.example/api/fx", {
        headers: {
          "x-carepot-client-ip": "6.6.6.6",
          "x-carepot-site-token": "made-up",
          "x-forwarded-for": "6.6.6.6",
          cookie: "a=b",
        },
      }),
      "https://server.example",
      send,
    );
    expect([...new Headers(calls[0]?.init.headers).keys()]).toEqual([]);
  });

  it("sends a posted body through unchanged and returns the server's status", async () => {
    const { calls, send } = server(() => Response.json({ error: "too many requests" }, { status: 429 }));
    const r = await forward(
      new Request("https://carepot.example/api/relay", {
        method: "POST",
        headers: { ...vercel, "content-type": "application/json" },
        body: '{"func":"x"}',
      }),
      "https://server.example",
      send,
    );
    expect(r.status).toBe(429);
    expect(new Headers(calls[0]?.init.headers).get("content-type")).toBe("application/json");
    expect(Buffer.from(calls[0]?.init.body as ArrayBuffer).toString()).toBe('{"func":"x"}');
  });

  it("serves the anchor's stellar.toml from the site's root", async () => {
    const { calls, send } = server();
    await forward(
      new Request("https://carepot.example/.well-known/stellar.toml"),
      "https://server.example",
      send,
    );
    expect(calls[0]?.url).toBe("https://server.example/.well-known/stellar.toml");
  });

  it("says plainly when the server can't be reached, or isn't set up", async () => {
    const down = (async () => {
      throw new Error("connect ECONNREFUSED");
    }) as unknown as typeof fetch;
    const req = () => new Request("https://carepot.example/api/health");
    expect((await forward(req(), "https://server.example", down)).status).toBe(502);
    expect((await forward(req(), undefined, down)).status).toBe(503);
  });
});
