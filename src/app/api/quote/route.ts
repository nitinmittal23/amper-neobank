import { z } from "zod";
import { handle } from "@/lib/http";
import { CURRENCY_CODES, fromMinor, RATE_SCALE, toMinor } from "@/lib/money";
import { getProviders } from "@/providers";

const query = z.object({ from: z.enum(CURRENCY_CODES), to: z.enum(CURRENCY_CODES), amount: z.string() });

/** Indicative quote for the convert screen. The real quote is taken again on confirm. */
export async function GET(req: Request) {
  return handle(async () => {
    const { from, to, amount } = query.parse(Object.fromEntries(new URL(req.url).searchParams));
    const quote = await getProviders().ramp.getQuote({ from, to, amount: toMinor(amount, from) });
    return {
      from,
      to,
      amountIn: fromMinor(quote.amountIn, from),
      amountOut: fromMinor(quote.amountOut, to),
      rate: (Number(quote.rateE8) / Number(RATE_SCALE)).toFixed(6),
    };
  });
}
