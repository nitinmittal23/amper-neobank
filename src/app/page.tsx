import { connection } from "next/server";
import { Suspense } from "react";
import { Dashboard } from "./dashboard";

async function DashboardWithFlags() {
  await connection(); // read env at request time, not build time
  return <Dashboard sandbox={process.env.SANDBOX_ENABLED === "true"} />;
}

export default function Home() {
  return (
    <Suspense>
      <DashboardWithFlags />
    </Suspense>
  );
}
