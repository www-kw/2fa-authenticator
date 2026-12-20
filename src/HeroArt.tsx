/** Small moving pictures for the top of a page. Decorative only. */

const SHIELD = "M0 -27 23 -18.500V1c0 15-9.200 25-23 31-13.800-6-23-16-23-31v-19.500Z";

function Shield({ x }: { x: number }) {
  return (
    <g transform={`translate(${x} 60)`}>
      <path className="shape" d={SHIELD} />
      <path className="line" d="M-5.500 -1v-4.500a5.500 5.500 0 0 1 11 0V-1" />
      <rect className="solid" x="-9" y="-1" width="18" height="14" rx="3.500" />
    </g>
  );
}

/** A file: a page with a folded corner and a padlock on it. */
function BackupFile({ x }: { x: number }) {
  return (
    <g transform={`translate(${x} 60)`}>
      <path className="shape" d="M-20 -30h26l14 14v42a4 4 0 0 1-4 4h-36a4 4 0 0 1-4-4v-52a4 4 0 0 1 4-4Z" />
      <path className="line" d="M6 -30v10a4 4 0 0 0 4 4h10" />
      <path className="line" d="M-4.500 4v-3.500a4.500 4.500 0 0 1 9 0V4" />
      <rect className="solid" x="-7.500" y="4" width="15" height="11.500" rx="3" />
    </g>
  );
}

function Flow() {
  return (
    <>
      <path className="flow" d="M97 60h40" />
      <path className="line" d="m136 53 8 7-8 7" />
    </>
  );
}

const Twinkles = ({ at }: { at: [number, number, number][] }) => (
  <>
    {at.map(([x, y, r]) => (
      <circle key={`${x} ${y}`} className="twinkle" cx={x} cy={y} r={r} />
    ))}
  </>
);

export function HeroArt({ kind }: { kind: "backup" | "restore" | "password" }) {
  return (
    <div className="card hero-art" aria-hidden="true">
      <svg viewBox="0 0 240 120" preserveAspectRatio="xMidYMid meet">
        {kind === "backup" && (
          <>
            <g className="floats">
              <Shield x={62} />
            </g>
            <Flow />
            <g className="floats late">
              <BackupFile x={178} />
            </g>
            <Twinkles at={[[120, 30, 2.500], [22, 34, 2], [218, 92, 2.500], [112, 96, 1.800]]} />
          </>
        )}
        {kind === "restore" && (
          <>
            <g className="floats">
              <BackupFile x={62} />
            </g>
            <Flow />
            <g className="floats late">
              <Shield x={178} />
            </g>
            <Twinkles at={[[120, 30, 2.500], [20, 90, 2], [220, 30, 2.500], [124, 94, 1.800]]} />
          </>
        )}
        {kind === "password" && (
          <>
            <circle className="faint" cx="120" cy="60" r="47" strokeDasharray="2 9" />
            {/* Two arrows chasing each other round the padlock: the old password out, the new one in. */}
            <g className="spins">
              <path className="line" d="M120 22a38 38 0 0 1 36.500 27.500" />
              <path className="line" d="m160 38-3 12-11.500-4" />
              <path className="line" d="M120 98a38 38 0 0 1-36.500-27.500" />
              <path className="line" d="m80 82 3-12 11.500 4" />
              {/* Keeps the group's box square, so it turns about its middle. */}
              <circle cx="120" cy="60" r="40" fill="none" />
            </g>
            <g className="floats">
              <path className="line" d="M111 57v-6.500a9 9 0 0 1 18 0V57" />
              <rect className="shape" x="104" y="57" width="32" height="25" rx="6" />
              <circle className="solid" cx="120" cy="67.500" r="3.200" />
              <path className="line" d="M120 69.500v5" />
            </g>
            <Twinkles at={[[36, 34, 2.500], [204, 88, 2.500], [198, 30, 2], [42, 90, 1.800]]} />
          </>
        )}
      </svg>
    </div>
  );
}
