// Phones that ring, for the runs. The service worker, the notifications and
// what a tap opens are the real ones, in Chrome. The one thing stood in for is
// the push service between the server and the phone (Google's, Apple's or
// Mozilla's): ours takes the server's encrypted messages, reads them with the
// phone's keys, and hands them to its browser.
import type { Page } from "playwright-core";
import { pushService } from "../../api/test/push-service.js";

/** What the runs use inside the service worker, whose types can't be loaded together with a page's. */
interface WorkerScope {
  registration: ServiceWorkerRegistration;
  clients: { openWindow(url: string): Promise<null> };
  dispatchEvent(e: Event): boolean;
}
declare const NotificationEvent: new (type: string, o: { notification: Notification }) => Event;

type Shown = { title: string; body: string; silent: boolean | null; requireInteraction: boolean };

/** Chrome's smaller headless mode has no notifications; `stage` takes this as its browser options. */
export const WITH_NOTIFICATIONS = { channel: "chromium" };

export async function pushServiceForPhones() {
  const hands = new Map<string, (message: unknown) => Promise<unknown>>();
  const service = await pushService((m) => hands.get(m.to)?.(m.message));

  /** Makes `page`'s phone one that can ring, whose owner says yes when the browser asks. Call it before opening the app. */
  async function canRing(page: Page, name: string, app: string) {
    const ctx = page.context();
    await ctx.grantPermissions(["notifications"], { origin: app });
    // tsx marks functions with a helper that a page doesn't have.
    await ctx.addInitScript("globalThis.__name ??= (f) => f");
    await ctx.addInitScript((phone) => {
      const sub = {
        endpoint: phone.endpoint,
        options: { applicationServerKey: null },
        toJSON: () => phone,
        unsubscribe: async () => true,
      } as unknown as PushSubscription;
      PushManager.prototype.subscribe = async (o) => {
        const key = new Uint8Array(o?.applicationServerKey as ArrayBuffer);
        localStorage.setItem("asked-with", JSON.stringify([...key]));
        return sub;
      };
      PushManager.prototype.getSubscription = async () => (localStorage.getItem("asked-with") ? sub : null);
    }, service.phone(name));
    // A blank tab keeps the browser running when every Carepot tab is closed.
    const cdp = await ctx.newCDPSession(await ctx.newPage());
    let registrationId = "";
    cdp.on("ServiceWorker.workerRegistrationUpdated", (e) => {
      registrationId =
        e.registrations.find((r) => r.scopeURL.startsWith(app))?.registrationId ?? registrationId;
    });
    await cdp.send("ServiceWorker.enable");
    hands.set(name, (message) =>
      cdp.send("ServiceWorker.deliverPushMessage", {
        origin: app,
        registrationId,
        data: JSON.stringify(message),
      }),
    );

    const worker = () => ctx.serviceWorkers()[0] ?? ctx.waitForEvent("serviceworker");
    const shown = async (): Promise<Shown[]> =>
      (await worker()).evaluate(async () => {
        const w = self as unknown as WorkerScope;
        return (await w.registration.getNotifications()).map(
          ({ title, body, silent, requireInteraction }) => ({
            title,
            body,
            silent,
            requireInteraction,
          }),
        );
      });
    return {
      page,
      ctx,
      shown,
      /** Taps "Ring this phone" in the app, open at `at`. */
      async turnOn(at: Page) {
        const card = at.getByTestId("ring");
        await card.getByRole("button", { name: "Ring this phone" }).click({ timeout: 60_000 });
        await card.getByRole("button", { name: "Stop" }).waitFor({ timeout: 30_000 });
      },
      /** Waits until a notification says this. */
      async rings(what: RegExp): Promise<Shown> {
        for (let i = 0; i < 90; i++) {
          const n = (await shown()).find((x) => what.test(x.title));
          if (n) return n;
          await new Promise((r) => setTimeout(r, 1000));
        }
        const title = `(nothing in 90 seconds; shown: ${JSON.stringify(await shown())})`;
        return { title, body: "", silent: null, requireInteraction: false };
      },
      /** Taps it. Browsers open a window only for a real finger, so the page it asks for is opened here. */
      async tap(what: RegExp): Promise<Page> {
        const url = await (await worker()).evaluate(async (title) => {
          const w = self as unknown as WorkerScope;
          const asked = new Promise<string>((r) => {
            w.clients.openWindow = async (u) => {
              r(String(u));
              return null;
            };
          });
          const notification = (await w.registration.getNotifications()).find((n) =>
            new RegExp(title).test(n.title),
          );
          if (!notification) throw new Error("nothing to tap");
          w.dispatchEvent(new NotificationEvent("notificationclick", { notification }));
          return asked;
        }, what.source);
        const opened = await ctx.newPage();
        await opened.goto(url);
        return opened;
      },
    };
  }
  return { ...service, canRing };
}
