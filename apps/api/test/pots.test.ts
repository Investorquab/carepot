import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bill, Change } from "@carepot/pot-client";
import { describe, expect, it } from "vitest";
import { once, ownKeys } from "../src/accounts.js";
import { billNeeds, changeNeeds, type PotReader, readBills, readProposals, shared } from "../src/pots.js";
import { readReleases, wasmPath } from "../src/releases.js";

type Info = Awaited<ReturnType<PotReader["info"]>>["result"];
const TRUSTED = "GCLINIC";
const info = (over: Partial<Info["config"]> = {}) =>
  ({
    config: { approvals_needed: 2, ...over },
    // Three siblings, a carer and the parent, who doesn't vote.
    members: [0, 0, 0, 2, 1].map((role, i) => ({ addr: `G${i}`, role })),
    payees: [{ addr: TRUSTED, name: "Clinic", limit: 0n }],
    next_bill_id: 4n,
    next_proposal_id: 3n,
  }) as unknown as Info;
const bill = (over: Partial<Bill>) =>
  ({ id: 1n, amount: 50n, reason: 6, status: 0, to: "GNEW", approvals: [], ...over }) as unknown as Bill;

/** A pot from v0.4.0 on answers these questions itself; an older one has no such functions. */
function pot(over: Record<string, unknown> = {}): PotReader {
  const missing = async () => {
    throw new Error("HostError: Error(WasmVm, MissingValue)");
  };
  return {
    info: async () => ({ result: info() }),
    emergency_approvals: missing,
    emergency_left: missing,
    votes_needed: missing,
    ...over,
  } as unknown as PotReader;
}

describe("how many people a step needs", () => {
  it("asks the pot about an emergency, and only about an emergency", async () => {
    const asked: unknown[] = [];
    const p = pot({
      emergency_approvals: async (q: unknown) => {
        asked.push(q);
        return { result: 1 };
      },
    });
    expect(await billNeeds(p, info(), bill({ to: TRUSTED, amount: 7n }))).toBe(1);
    expect(asked).toEqual([{ to: TRUSTED, amount: 7n }]);
    expect(await billNeeds(p, info(), bill({ reason: 1 }))).toBe(2);
    expect(await billNeeds(p, info({ approvals_needed: 1 }), bill({}))).toBe(1);
    expect(asked).toHaveLength(1);
  });

  it("falls back to what a pot made before v0.4.0 does", async () => {
    const old = pot({ emergency_left: async () => ({ result: 60n }) });
    expect(await billNeeds(old, info(), bill({ to: TRUSTED, amount: 999n }))).toBe(1);
    expect(await billNeeds(old, info(), bill({ amount: 60n }))).toBe(1);
    expect(await billNeeds(old, info(), bill({ amount: 61n }))).toBe(2);
    expect(await billNeeds(pot(), info(), bill({ amount: 1n }))).toBe(2);
  });

  it("asks the pot how many votes a change needs, or takes a majority for an older pot", async () => {
    const change: Change = { tag: "SetReserve", values: [5n] };
    expect(await changeNeeds(pot({ votes_needed: async () => ({ result: 4 }) }), info(), change)).toBe(4);
    expect(await changeNeeds(pot(), info(), change)).toBe(3); // of four voters
  });

  it("shows the number on waiting bills and open votes, and none on settled ones", async () => {
    const p = pot({
      emergency_approvals: async () => ({ result: 1 }),
      votes_needed: async () => ({ result: 3 }),
      bills: async (q: unknown) => {
        expect(q).toEqual({ from_id: 1n, limit: 50 });
        return { result: [bill({ id: 1n, status: 1 }), bill({ id: 2n }), bill({ id: 3n, reason: 4 })] };
      },
      proposals: async () => ({
        result: [
          { id: 1n, status: 1, yes: [], no: [], change: { tag: "SetReserve", values: [1n] } },
          { id: 2n, status: 0, yes: [], no: [], change: { tag: "SetReserve", values: [2n] } },
        ],
      }),
    });
    expect((await readBills("C", null, 50, p)).map((b) => b.needs)).toEqual([null, 1, 2]);
    expect((await readProposals("C", p)).map((x) => x.needs)).toEqual([null, 3]);
  });
});

describe("one answer for everyone who asks at once", () => {
  it("asks the network once, again after a while, and at once when something changed", async () => {
    let t = 0;
    let asked = 0;
    const ask = shared(
      async (id: string) => `${id}${++asked}`,
      1000,
      () => t,
    );
    expect(await Promise.all([ask("a"), ask("a"), ask("b")])).toEqual(["a1", "a1", "b2"]);
    t = 999;
    expect(await ask("a")).toBe("a1");
    t = 1000;
    expect(await ask("a")).toBe("a3");
    ask.forget();
    expect(await ask("a")).toBe("a4");
  });

  it("doesn't keep a failure", async () => {
    let up = false;
    const ask = shared(async () => {
      if (!up) throw new Error("down");
      return "up";
    }, 1000);
    await expect(ask()).rejects.toThrow("down");
    up = true;
    expect(await ask()).toBe("up");
  });

  it("does a job once however many wait for it, and again if it failed", async () => {
    let n = 0;
    const job = once(async () => {
      if (++n === 1) throw new Error("not yet");
    });
    await expect(Promise.all([job(), job()])).rejects.toThrow("not yet");
    await Promise.all([job(), job()]);
    await job();
    expect(n).toBe(2);
  });
});

describe("what the server starts from", () => {
  it("lists every release of the pot, and the newest one's wasm is the code it names", () => {
    const { pot: releases } = readReleases();
    expect(releases.length).toBeGreaterThanOrEqual(4);
    expect(new Set(releases.map((r) => r.wasm)).size).toBe(releases.length);
    for (const r of releases) {
      expect(r.wasm).toMatch(/^[0-9a-f]{64}$/);
      const file = wasmPath(r);
      if (file) expect(createHash("sha256").update(readFileSync(file)).digest("hex")).toBe(r.wasm);
    }
    expect(wasmPath(releases[0] as (typeof releases)[number])).not.toBeNull();
  });

  it("makes its testnet accounts once and keeps them readable by the server only", () => {
    const dir = mkdtempSync(join(tmpdir(), "carepot-"));
    try {
      const a = ownKeys(dir);
      const b = ownKeys(dir);
      expect(b.anchor.publicKey()).toBe(a.anchor.publicKey());
      expect(b.payers.map((k) => k.publicKey())).toEqual(a.payers.map((k) => k.publicKey()));
      expect(b.people.mama.publicKey()).toBe(a.people.mama.publicKey());
      for (const f of ["testnet-keys.json", "anchor-key.json"])
        expect(statSync(join(dir, f)).mode & 0o777).toBe(0o600);
      expect(ownKeys(null).anchor.publicKey()).not.toBe(a.anchor.publicKey());
    } finally {
      rmSync(dir, { recursive: true });
    }
  });
});
