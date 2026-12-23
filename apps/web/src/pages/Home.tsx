import { Redirect } from "wouter";
import { useSession } from "../lib/session";
import { useMyPots } from "./recent";

/** Where the app opens from the Home Screen: the family's pot, once there is one. */
export function Home() {
  const { ready, demo } = useSession();
  const { pots, loading } = useMyPots();
  if (!ready || loading) return null;
  const pot = pots[0]?.id;
  return <Redirect to={pot ? `/pot/${pot}` : demo?.pot ? "/demo" : "/me"} replace />;
}
