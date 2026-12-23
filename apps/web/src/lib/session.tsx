import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import {
  type DemoInfo,
  type Family,
  fetchDemo,
  payeeBook,
  SHARED,
  saveDemo,
  savedDemo,
  setDemoActor,
  startFamily,
  whoWasRung,
} from "./demo";
import { createAccount, restore, signIn, signOut } from "./wallet";

/** The demo as one visitor sees it: `pot` is their own family's, once they have one. */
export type Demo = Omit<DemoInfo, "pot"> & { pot: string | null };

interface Session {
  /** Who the app acts as: the demo member chosen in this tab, else the signed-in wallet. */
  me: string | null;
  /** The passkey wallet on this device, if any. */
  wallet: string | null;
  /** The demo, once loaded, and the member chosen in this tab. */
  demo: Demo | null;
  demoAs: string | null;
  /** The visitor's own family, for opening it on a second phone. */
  family: Family | null;
  /** Becomes someone in the visitor's family (null: nobody). */
  actAs(addr: string | null): void;
  /** Gives the visitor a family: the one they have, one from a link, or a fresh one. Returns its pot. */
  startDemo(o?: { from?: Family | null; fresh?: boolean; onWait?: () => void }): Promise<string>;
  /** The Carepot server didn't answer; `retry` asks again. */
  offline: boolean;
  retry(): Promise<void>;
  ready: boolean;
  create(name: string): Promise<string>;
  signIn(): Promise<string>;
  signOut(): Promise<void>;
  /** Signs in as `addr` once a new phone's passkey has been added to it. */
  adopt(addr: string): void;
}

const Ctx = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [wallet, setWallet] = useState<string | null>(null);
  const [walletReady, setWalletReady] = useState(false);
  const [demoReady, setDemoReady] = useState(false);
  const [info, setInfo] = useState<DemoInfo | null>(null);
  const [{ family, as }, setPlaying] = useState(savedDemo);
  const [offline, setOffline] = useState(false);

  const play = useCallback((f: Family | null, who: string | null) => {
    saveDemo(f, who);
    setDemoActor(f && who ? { ...f, as: who } : null);
    setPlaying({ family: f, as: who });
  }, []);
  const retry = useCallback(async () => {
    try {
      const d = await fetchDemo();
      setOffline(false);
      setInfo(d);
      for (const p of d?.payees ?? []) payeeBook.set(p.addr, p.name);
      const saved = savedDemo();
      const as = whoWasRung() ?? saved.as;
      play(d ? saved.family : null, d?.members.some((m) => m.addr === as) ? as : null);
    } catch {
      setOffline(true);
    } finally {
      setDemoReady(true);
    }
  }, [play]);
  useEffect(() => {
    restore().then((addr) => {
      setWallet(addr);
      setWalletReady(true);
    });
    void retry();
  }, [retry]);
  // While the server is out of reach, keep asking, so the page comes back by itself.
  useEffect(() => {
    if (!offline) return;
    const t = setInterval(retry, 5000);
    return () => clearInterval(t);
  }, [offline, retry]);

  const startDemo = useCallback<Session["startDemo"]>(
    async ({ from, fresh, onWait } = {}) => {
      const got = info?.pot
        ? { pot: info.pot, token: SHARED }
        : await startFamily(from ?? family, { fresh, onWait });
      play(got, got.pot === family?.pot ? as : null);
      return got.pot;
    },
    [info, family, as, play],
  );
  const actAs = useCallback((addr: string | null) => play(savedDemo().family, addr), [play]);
  const demo = useMemo(() => (info ? { ...info, pot: family?.pot ?? null } : null), [info, family]);
  const demoAs = demo?.pot ? as : null;

  const create = useCallback(async (name: string) => {
    const a = await createAccount(name);
    setWallet(a);
    return a;
  }, []);
  const doSignIn = useCallback(async () => {
    const a = await signIn();
    setWallet(a);
    return a;
  }, []);
  const doSignOut = useCallback(async () => {
    await signOut();
    setWallet(null);
  }, []);
  return (
    <Ctx.Provider
      value={{
        me: demoAs ?? wallet,
        wallet,
        demo,
        demoAs,
        family,
        actAs,
        startDemo,
        offline,
        retry,
        ready: walletReady && demoReady,
        create,
        signIn: doSignIn,
        signOut: doSignOut,
        adopt: setWallet,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export function useSession(): Session {
  const s = useContext(Ctx);
  if (!s) throw new Error("useSession outside SessionProvider");
  return s;
}
