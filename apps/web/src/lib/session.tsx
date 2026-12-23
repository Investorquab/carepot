import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from "react";
import { type DemoInfo, fetchDemo, payeeBook, saveDemo, savedDemo } from "./demo";
import { createAccount, restore, setDemoActor, signIn, signOut } from "./wallet";

interface Session {
  /** Who the app acts as: the demo member chosen in this tab, else the signed-in wallet. */
  me: string | null;
  /** The passkey wallet on this device, if any. */
  wallet: string | null;
  /** The demo family, once loaded, and the member chosen in this tab. */
  demo: DemoInfo | null;
  demoAs: string | null;
  actAs(addr: string | null): void;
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
  const [me, setMe] = useState<string | null>(null);
  const [walletReady, setWalletReady] = useState(false);
  const [demoReady, setDemoReady] = useState(false);
  const ready = walletReady && demoReady;
  const [demo, setDemo] = useState<DemoInfo | null>(null);
  const [demoAs, setDemoAs] = useState<string | null>(() => savedDemo()?.as ?? null);
  const [offline, setOffline] = useState(false);
  const retry = useCallback(async () => {
    try {
      const d = await fetchDemo();
      setOffline(false);
      setDemo(d);
      if (d) for (const p of d.payees) payeeBook.set(p.addr, p.name);
      const saved = savedDemo();
      if (!d || !saved || saved.pot !== d.pot || !d.members.some((m) => m.addr === saved.as)) {
        saveDemo(null);
        setDemoAs(null);
      }
    } catch {
      setOffline(true);
    } finally {
      setDemoReady(true);
    }
  }, []);
  useEffect(() => {
    restore().then((addr) => {
      setMe(addr);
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
  // Keep the wallet module's demo actor in step (send() reads it).
  useEffect(() => {
    setDemoActor(demo && demoAs ? { pot: demo.pot, as: demoAs } : null);
  }, [demo, demoAs]);
  const actAs = useCallback(
    (addr: string | null) => {
      if (!demo) return;
      saveDemo(addr ? { pot: demo.pot, as: addr } : null);
      setDemoActor(addr ? { pot: demo.pot, as: addr } : null);
      setDemoAs(addr);
    },
    [demo],
  );
  const acting = demo && demoAs ? demoAs : me;
  const create = useCallback(async (name: string) => {
    const a = await createAccount(name);
    setMe(a);
    return a;
  }, []);
  const doSignIn = useCallback(async () => {
    const a = await signIn();
    setMe(a);
    return a;
  }, []);
  const doSignOut = useCallback(async () => {
    await signOut();
    setMe(null);
  }, []);
  return (
    <Ctx.Provider
      value={{
        me: acting,
        wallet: me,
        demo,
        demoAs: demo ? demoAs : null,
        actAs,
        offline,
        retry,
        ready,
        create,
        signIn: doSignIn,
        signOut: doSignOut,
        adopt: setMe,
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
