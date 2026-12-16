import { toUnits } from "@carepot/core";
import type { DemoCall, DemoInfo } from "./demo.js";

/**
 * Keeps the demo family usable between visitors: there is always a held bill
 * to approve, the pot never runs dry, and Mama buys food once a day, so the
 * feed shows real activity over time. Every step is a real testnet transaction
 * sent the same way as a visitor's demo action.
 */

export const KEEPER_PAYEES = { clinic: "Ring Road Clinic", market: "Bodija market stall" };
const LOW_POT = toUnits("60");
const TOP_UP = toUnits("25");
const SIBLING_LOW = toUnits("30");
export const FOOD = [
  ["Tomatoes, pepper and onions", "4"],
  ["Rice and beans", "6"],
  ["Bread, eggs and milk", "3.5"],
  ["Garri and dried fish", "5"],
  ["Yam and palm oil", "5.5"],
  ["Fruit and vegetables", "3"],
  ["Chicken for Sunday", "6"],
] as const;
/** The carer's daily visit, logged with the food run. */
const CARE = [
  ["Morning visit, checked her blood pressure", 90],
  ["Cooked and cleaned", 120],
  ["Sat with her through the afternoon", 180],
  ["Walked with her to the end of the street", 45],
] as const;

export interface KeeperState {
  /** The pot's balance. */
  balance: bigint;
  /** Bills waiting for the family, oldest first. */
  held: { id: bigint; requester: string }[];
  /** What Mama can still spend today. */
  parentDayLeft: bigint;
  /** Each sibling's own USDC. */
  siblings: { addr: string; usdc: bigint }[];
  /** UTC day, as YYYY-MM-DD, and the last day the food run happened. */
  day: string;
  lastRoutine: string | null;
  /** sha256 (hex) of the made-up receipt for each FOOD item, when the server has them. */
  foodReceipts?: (string | undefined)[];
}

export interface KeeperPlan {
  calls: DemoCall[];
  /** Siblings whose own USDC is low, to top up on the testnet DEX first. */
  refill: string[];
  routine: boolean;
}

export function planKeeper(s: KeeperState, demo: DemoInfo): KeeperPlan {
  const calls: DemoCall[] = [];
  const parent = demo.members.find((m) => m.role === 1);
  const clinic = demo.payees.find((p) => p.name === KEEPER_PAYEES.clinic);
  const market = demo.payees.find((p) => p.name === KEEPER_PAYEES.market);
  const refill = s.siblings.filter((x) => x.usdc < SIBLING_LOW).map((x) => x.addr);
  let balance = s.balance;

  if (balance < LOW_POT) {
    // The sibling with the most of their own money adds to the pot.
    const giver = [...s.siblings].sort((a, b) => (b.usdc > a.usdc ? 1 : -1))[0];
    if (giver && giver.usdc >= TOP_UP) {
      calls.push({ method: "contribute", signer: giver.addr, amount: TOP_UP });
      balance += TOP_UP;
    }
  }

  let dayLeft = s.parentDayLeft;
  let routine = false;
  if (s.lastRoutine !== s.day && parent && market) {
    const dayNo = Math.floor(Date.parse(`${s.day}T00:00:00Z`) / 86_400_000);
    const [note, amount] = FOOD[dayNo % FOOD.length] as readonly [string, string];
    const receipt = s.foodReceipts?.[dayNo % FOOD.length];
    const units = toUnits(amount);
    if (units <= dayLeft && units <= balance) {
      calls.push({
        method: "pay",
        signer: parent.addr,
        to: market.addr,
        amount: units,
        category: "food",
        note,
        ...(receipt ? { receipt } : {}),
      });
      balance -= units;
      dayLeft -= units;
      routine = true;
    }
    const carer = demo.members.find((m) => m.role === 2);
    if (routine && carer) {
      const [careNote, minutes] = CARE[dayNo % CARE.length] as readonly [string, number];
      calls.push({ method: "log_care", signer: carer.addr, kind: "visit", minutes, note: careNote });
    }
  }

  // Visitors raise held bills and may leave them; the requester withdraws the
  // oldest so the family's list stays short.
  const MAX_HELD = 3;
  for (const b of s.held.slice(0, Math.max(0, s.held.length - MAX_HELD)))
    calls.push({ method: "cancel", signer: b.requester, billId: b.id });

  if (s.held.length === 0 && parent && clinic) {
    // Over Mama's day limit, so the pot holds it for a sibling to approve.
    let amount = dayLeft + toUnits("10");
    if (amount > toUnits("50")) amount = toUnits("50");
    if (amount > dayLeft && amount <= balance)
      calls.push({
        method: "pay",
        signer: parent.addr,
        to: clinic.addr,
        amount,
        category: "hospital",
        note: "Clinic check-up and blood test",
      });
  }
  return { calls, refill, routine };
}
