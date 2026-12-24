// Outto wordmark: a wide pill "o" followed by "utto" in bold.

/** The pill "o" on its own, sized to the x-height of the text around it. */
export function Logomark({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <svg
      viewBox="0 0 2.1 1"
      aria-hidden
      className={className}
      style={{ height: "0.53em", width: `${0.53 * 2.1}em`, marginRight: "0.07em", overflow: "visible", ...style }}
    >
      <rect x="0.135" y="0.135" width="1.83" height="0.73" rx="0.365" fill="none" stroke="currentColor" strokeWidth="0.27" />
    </svg>
  );
}

export function Logo({ size = 26, className }: { size?: number; className?: string }) {
  return (
    <span
      role="img"
      aria-label="Outto"
      className={`inline-flex items-baseline leading-none ${className ?? ""}`}
      style={{ fontFamily: "var(--font-display)", fontWeight: 700, letterSpacing: 0, fontSize: size * 1.05 }}
    >
      <Logomark />
      <span aria-hidden>utto</span>
    </span>
  );
}
