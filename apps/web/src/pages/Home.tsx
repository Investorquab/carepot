import { Redirect } from "wouter";
import { useSession } from "../lib/session";
import { recentPots } from "./recent";

/** Where the app opens from the Home Screen: the family's pot, once there is one. */
export function Home() {
  const { ready, wallet, demo } = useSession();
  if (!ready) return null;
  const pot = wallet ? recentPots()[0]?.id : null;
  return <Redirect to={pot ? `/pot/${pot}` : demo?.pot ? "/demo" : "/me"} replace />;
}
