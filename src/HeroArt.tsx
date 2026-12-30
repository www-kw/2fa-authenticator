/**
 * Small line drawings for the top of a page, each with one quiet movement that
 * says what the page does. Decorative only. Their parts are styled and moved by
 * the stylesheet: see ".hero-art" there.
 */

const MIDDLE = 57;

/** The vault's dial, as on the lock screen: a rim, marks that turn a notch, a knob, and a pointer. */
function Dial({ x, late, fills }: { x: number; late?: boolean; fills?: boolean }) {
  return (
    <g transform={`translate(${x} ${MIDDLE})`}>
      <circle className="rule" r="25" />
      <g className={late ? "notches late" : "notches"}>
        {Array.from({ length: 12 }, (_, i) => (
          <path key={i} className="rule" d="M0 -20.500v4.500" transform={`rotate(${i * 30})`} />
        ))}
      </g>
      <circle className="rule knob" r="8.500" />
      <path className="pointer" d="M-3.500 -33h7L0 -28Z" />
      {/* A line that runs once round the rim, starting from the top. */}
      {fills && <circle className="rule sweep" r="25" pathLength={1} transform="rotate(-90)" />}
    </g>
  );
}

/** A file. With `written`, its lines are written one after another. */
function Page({ x, written }: { x: number; written?: boolean }) {
  return (
    <g transform={`translate(${x} ${MIDDLE})`} className={written ? "written" : undefined}>
      <path className="rule" d="M-14 -24h21l11 11v33a4 4 0 0 1-4 4h-28a4 4 0 0 1-4-4v-40a4 4 0 0 1 4-4Z" />
      <path className="rule" d="M7 -24v7a4 4 0 0 0 4 4h7" />
      {[-4, 3, 10, 17].map((y, i) => (
        <path key={y} className="rule text" pathLength={1} d={`M-10 ${y}h${i === 3 ? 12 : 20}`} />
      ))}
    </g>
  );
}

/** A line from one thing to the other, with a short stroke that runs along it. */
function Link({ from, to }: { from: number; to: number }) {
  const d = `M${from} ${MIDDLE}H${to}`;
  return (
    <>
      <path className="rule faint" d={d} />
      <path className="rule runner" pathLength={1} d={d} />
    </>
  );
}

export function HeroArt({ kind }: { kind: "backup" | "restore" | "password" }) {
  return (
    <div className="hero-art" aria-hidden="true">
      <svg viewBox="0 0 240 114" preserveAspectRatio="xMidYMid meet">
        {/* The dial turns a notch, something runs across, and the file is written. */}
        {kind === "backup" && (
          <>
            <Dial x={77} />
            <Link from={113} to={141} />
            <Page x={169} written />
          </>
        )}
        {/* Something runs from the file, the rim of the dial fills, and the dial turns a notch. */}
        {kind === "restore" && (
          <>
            <Page x={71} />
            <Link from={99} to={127} />
            <Dial x={163} late fills />
          </>
        )}
        {/* The dots of a password are taken away and put back new, one after another. */}
        {kind === "password" && (
          <>
            <Dial x={62} />
            <rect className="rule field" x="104" y="40" width="102" height="34" rx="9" />
            {Array.from({ length: 6 }, (_, i) => (
              <circle key={i} className="dot" cx={121 + i * 13.6} cy={MIDDLE} r="3.200" />
            ))}
          </>
        )}
      </svg>
    </div>
  );
}
