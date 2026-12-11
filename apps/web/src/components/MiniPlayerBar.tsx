import { PlayerBar } from "./PlayerBar";

/** Mobile collapsed player; same markup as the desktop bar. */
export function MiniPlayerBar({ onExpand }: { onExpand: () => void }) {
  return <PlayerBar variant="mobile" onExpand={onExpand} />;
}
