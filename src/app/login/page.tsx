import { Suspense } from "react";
import { SiteHeader } from "@/components/site-header";
import { CARD } from "@/components/styles";
import { LoginForm } from "./login-form";

export const metadata = { title: "Log in · RYDER" };

export default function LoginPage() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center px-4 py-10 sm:px-6">
        <div className={`${CARD} space-y-6 p-6`}>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Log in to RYDER</h1>
            <p className="mt-1 text-sm text-neutral-600">We&apos;ll send a one-time code to your phone. No password needed.</p>
          </div>
          <Suspense fallback={<p className="text-sm text-neutral-500">Loading…</p>}>
            <LoginForm />
          </Suspense>
        </div>
      </main>
    </>
  );
}
