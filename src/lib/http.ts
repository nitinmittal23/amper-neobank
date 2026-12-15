import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { InsufficientFundsError, LedgerError } from "./ledger";
import { UnauthorizedError } from "./privy";

export function json(data: unknown, status = 200) {
  const body = JSON.stringify(data, (_, v) => (typeof v === "bigint" ? v.toString() : v));
  return new NextResponse(body, { status, headers: { "content-type": "application/json" } });
}

export async function handle(fn: () => Promise<unknown>) {
  try {
    return json(await fn());
  } catch (err) {
    if (err instanceof UnauthorizedError) return json({ error: err.message }, 401);
    if (err instanceof ZodError) return json({ error: "Invalid request", issues: err.issues }, 400);
    if (err instanceof InsufficientFundsError) return json({ error: "Insufficient funds" }, 422);
    if (err instanceof LedgerError || err instanceof Error) return json({ error: err.message }, 400);
    return json({ error: "Unexpected error" }, 500);
  }
}
