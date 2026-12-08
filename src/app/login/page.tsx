import { Suspense } from "react";
import { LoginForm } from "./login-form";

export const metadata = { title: "Log in · RYDER" };

export default function LoginPage() {
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 px-6 py-12">
      <div>
        <h1 className="text-2xl font-semibold">Log in to RYDER</h1>
        <p className="mt-1 text-sm text-neutral-600">We&apos;ll send a one-time code to your phone.</p>
      </div>
      <Suspense fallback={<p className="text-sm text-neutral-500">Loading…</p>}>
        <LoginForm />
      </Suspense>
    </main>
  );
}
