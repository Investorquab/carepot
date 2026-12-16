import { Buffer } from "buffer";
import { config } from "./config";

/**
 * Receipt photos. The phone shrinks the photo to a JPEG, the server keeps it,
 * and the pot records its sha256 with the payment. Anyone viewing it can
 * re-hash it and compare, so a receipt can't be swapped later.
 */
const MAX_SIDE = 1600;

export interface PreparedReceipt {
  bytes: Uint8Array;
  hash: string;
  preview: string;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Shrinks any image the phone gives us to a JPEG of at most 1600 px a side. */
export async function prepareReceipt(file: File): Promise<PreparedReceipt> {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This phone can't prepare the photo.");
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  let blob: Blob | null = null;
  for (const q of [0.8, 0.6, 0.45]) {
    blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", q));
    if (blob && blob.size <= 1_400_000) break;
  }
  if (!blob || blob.size > 1_400_000) throw new Error("That photo is too large. Try another.");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return { bytes, hash: await sha256Hex(bytes), preview: URL.createObjectURL(blob) };
}

export async function uploadReceipt(pot: string, r: PreparedReceipt): Promise<string> {
  const res = await fetch(`${config.apiUrl}/pots/${pot}/receipts`, {
    method: "POST",
    headers: { "content-type": "image/jpeg" },
    body: r.bytes as BodyInit,
  });
  const j = (await res.json().catch(() => ({}))) as { hash?: string; error?: string };
  if (!res.ok || j.hash !== r.hash) throw new Error(j.error ?? "The receipt didn't upload. Try again.");
  return j.hash;
}

export const receiptUrl = (pot: string, hash: string) => `${config.apiUrl}/pots/${pot}/receipts/${hash}`;
export const receiptBytes = (hash: string) => Buffer.from(hash, "hex");

/** Fetches a receipt and checks it against the hash the pot recorded. */
export async function checkReceipt(pot: string, hash: string): Promise<"match" | "mismatch" | "missing"> {
  const res = await fetch(receiptUrl(pot, hash));
  if (!res.ok) return "missing";
  const got = await sha256Hex(new Uint8Array(await res.arrayBuffer()));
  return got === hash ? "match" : "mismatch";
}
