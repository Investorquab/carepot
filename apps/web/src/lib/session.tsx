import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from "react";
import { createAccount, restore, signIn, signOut } from "./wallet";

interface Session {
  /** The signed-in wallet address on this device, null when signed out. */
  me: string | null;
  ready: boolean;
  create(name: string): Promise<string>;
  signIn(): Promise<string>;
  signOut(): Promise<void>;
}

const Ctx = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    restore().then((addr) => {
      setMe(addr);
      setReady(true);
    });
  }, []);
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
    <Ctx.Provider value={{ me, ready, create, signIn: doSignIn, signOut: doSignOut }}>
      {children}
    </Ctx.Provider>
  );
}

export function useSession(): Session {
  const s = useContext(Ctx);
  if (!s) throw new Error("useSession outside SessionProvider");
  return s;
}
