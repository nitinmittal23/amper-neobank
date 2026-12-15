import { PrivyClient } from "@privy-io/node";

export const privyEnabled = () => Boolean(process.env.NEXT_PUBLIC_PRIVY_APP_ID && process.env.PRIVY_APP_SECRET);

let client: PrivyClient | undefined;

/** Server-side Privy client, authenticated with the app secret. */
export function privy() {
  client ??= new PrivyClient({
    appId: process.env.NEXT_PUBLIC_PRIVY_APP_ID!,
    appSecret: process.env.PRIVY_APP_SECRET!,
  });
  return client;
}
