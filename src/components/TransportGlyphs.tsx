type Props = { className?: string };

/** The play mark: a plain triangle with sharp corners, set a touch right of
 *  its box so it sits in the middle of a square button by weight. */
export function PlayGlyph({ className }: Props) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      <path d="M4 0L24 12L4 24Z" />
    </svg>
  );
}

/** The pause mark: two square-ended bars, at the play mark's size. */
export function PauseGlyph({ className }: Props) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      <path d="M3 1h6v22H3zM15 1h6v22h-6z" />
    </svg>
  );
}
