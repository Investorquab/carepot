import { Buffer } from "buffer";

// The passkey kit and the pot's generated client expect Node's Buffer in the browser.
(globalThis as unknown as { Buffer: typeof Buffer }).Buffer ??= Buffer;
