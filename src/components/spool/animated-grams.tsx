"use client";

import { grams } from "@/lib/format";
import { useTween } from "./use-tween";

/** A gram readout that counts to its new value when balances change. */
export function AnimatedGrams({ mg, from, dp, unit = true }: { mg: number; from?: number; dp?: number; unit?: boolean }) {
  const v = useTween(mg, { from, duration: 900 });
  return <>{grams(Math.round(v), { dp, unit })}</>;
}
