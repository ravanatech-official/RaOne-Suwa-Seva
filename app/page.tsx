"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

// Static export cannot use a server redirect for the root route, so send
// visitors to the dashboard client-side (AuthGate then routes to /login/
// when unauthenticated).
export default function Home() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/dashboard/");
  }, [router]);

  return (
    <main>
      <p>
        Redirecting to <a href="/dashboard/">the dashboard</a>…
      </p>
    </main>
  );
}
