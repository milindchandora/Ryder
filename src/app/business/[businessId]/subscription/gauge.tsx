/**
 * The subscription "fuel gauge" (chosen by the owner, 2026-12-12): days left as a half-circle meter.
 * Teal while covered, amber in grace, red in the last 3 days before the lock and when locked.
 */
export type GaugeTone = "ok" | "warn" | "danger";

const STROKE: Record<GaugeTone, string> = {
  ok: "stroke-brand",
  warn: "stroke-amber-500",
  danger: "stroke-red-600",
};
const ARC = Math.PI * 120; // length of the half circle drawn below

export function Gauge({ left, total, tone, label }: { left: number; total: number; tone: GaugeTone; label: string }) {
  const filled = Math.max(0, Math.min(1, total > 0 ? left / total : 0)) * ARC;
  return (
    <div className="relative mx-auto w-full max-w-[300px]">
      <svg viewBox="0 0 300 188" className="w-full" role="img" aria-label={`${left} ${label}`}>
        <path
          d="M 30 150 A 120 120 0 0 1 270 150"
          fill="none"
          strokeWidth="22"
          strokeLinecap="round"
          className="stroke-neutral-200"
        />
        {filled > 0 && (
          <path
            d="M 30 150 A 120 120 0 0 1 270 150"
            fill="none"
            strokeWidth="22"
            strokeLinecap="round"
            strokeDasharray={`${filled} ${ARC + 40}`}
            className={STROKE[tone]}
          />
        )}
        {/* Centred under the arc's two ends (x 30 and 270; the round caps reach y 161). */}
        <text x="30" y="182" fontSize="13" fontWeight="600" textAnchor="middle" className="fill-neutral-500">
          E
        </text>
        <text x="270" y="182" fontSize="13" fontWeight="600" textAnchor="middle" className="fill-neutral-500">
          F
        </text>
      </svg>
      <div className="absolute inset-x-0 bottom-6 flex flex-col items-center">
        <span className="text-5xl font-extrabold leading-none">{left}</span>
        <span className="mt-1 text-sm text-neutral-600">{label}</span>
      </div>
    </div>
  );
}

const MINI_ARC = Math.PI * 53;

/** The small gauge in the pay popup: days now vs. days after paying (owner's choice B, 2026-12-12). */
export function MiniGauge({ left, total, tone }: { left: number; total: number; tone: GaugeTone }) {
  const filled = Math.max(0, Math.min(1, total > 0 ? left / total : 0)) * MINI_ARC;
  return (
    <div className="relative w-[130px]">
      <svg viewBox="0 0 130 74" className="w-full" aria-hidden="true">
        <path d="M 12 66 A 53 53 0 0 1 118 66" fill="none" strokeWidth="12" strokeLinecap="round" className="stroke-neutral-200" />
        {filled > 0 && (
          <path
            d="M 12 66 A 53 53 0 0 1 118 66"
            fill="none"
            strokeWidth="12"
            strokeLinecap="round"
            strokeDasharray={`${filled} ${MINI_ARC + 20}`}
            className={STROKE[tone]}
          />
        )}
      </svg>
      <span className="absolute inset-x-0 bottom-0 text-center text-2xl font-extrabold leading-none">{left}</span>
    </div>
  );
}
