import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToString } from "react-dom/server";
import { Router } from "wouter";
import { SessionProvider } from "./lib/session";
import { Landing } from "./pages/Landing";

/** The first page as text, for index.html (see vite.config.ts). */
export const firstPage = () =>
  renderToString(
    <QueryClientProvider client={new QueryClient()}>
      <SessionProvider>
        <Router ssrPath="/">
          <Landing />
        </Router>
      </SessionProvider>
    </QueryClientProvider>,
  );
