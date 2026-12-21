// Pixel paper-plane logomark, drawn on a 12x12 grid.
const PLANE = [
  "..........##",
  "........####",
  "......###.##",
  "....###..#.#",
  "..###...#..#",
  "####...#...#",
  "..###.#....#",
  "....##....#.",
  ".....#...#..",
  ".....#..#...",
  ".....#.#....",
  ".....##.....",
];

export function Logomark({ size = 24, className }: { size?: number; className?: string }) {
  const cells: React.ReactNode[] = [];
  PLANE.forEach((row, y) =>
    [...row].forEach((c, x) => {
      if (c === "#") cells.push(<rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" />);
    }),
  );
  return (
    <svg
      viewBox="0 0 12 12"
      width={size}
      height={size}
      shapeRendering="crispEdges"
      fill="currentColor"
      aria-hidden
      className={className}
    >
      {cells}
    </svg>
  );
}

export function Logo({ size = 26, className }: { size?: number; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className ?? ""}`}>
      <Logomark size={size} />
      <span className="display text-[26px] font-medium leading-none" style={{ fontSize: size * 1.05 }}>
        outto
      </span>
    </span>
  );
}
