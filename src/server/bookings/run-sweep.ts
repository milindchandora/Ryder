import "server-only";
import { getSmsSender } from "@/server/integrations/sms";
import { sweep } from "./sweeper";
import { bookingDeps } from "./index";
import { reportError } from "@/lib/report-error";

let running = false;

/** One sweeper run with the real dependencies. Skips if a run is already going in this process. */
export async function runSweep() {
  if (running) return null;
  running = true;
  try {
    return await sweep(bookingDeps(), getSmsSender());
  } finally {
    running = false;
  }
}

/** Development: run the sweeper every 30 seconds inside the dev server (production uses /api/cron/tick). */
export function startDevSweeper() {
  const g = globalThis as unknown as { ryderSweeper?: NodeJS.Timeout };
  if (g.ryderSweeper) return;
  g.ryderSweeper = setInterval(() => {
    runSweep()
      .then((r) => {
        if (r && Object.values(r).some((n) => n > 0)) console.info("[sweeper]", JSON.stringify(r));
      })
      .catch((e) => reportError("Sweeper failed", e));
  }, 30_000);
}
