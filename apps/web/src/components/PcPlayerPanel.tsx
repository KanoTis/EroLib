import { useState } from "react";
import { Paper, Slide } from "@mui/material";
import { usePlayerTrack } from "../player/PlayerContext";
import { usePlayerColors } from "../player/usePlayerColors";
import { usePrefersReducedMotion } from "../player/reducedMotion";
import { PlayerBar } from "./PlayerBar";
import { PlayerExpandedContent } from "./PlayerExpandedContent";

/** Desktop player: collapsed bottom bar, or a floating panel at the bottom right (asmr.one style). */
export function PcPlayerPanel() {
  const track = usePlayerTrack();
  const colors = usePlayerColors();
  const reduceMotion = usePrefersReducedMotion();
  const [collapsed, setCollapsed] = useState(true);

  if (!track) return null;

  const collapse = () => setCollapsed(true);

  return (
    <>
      {collapsed && <PlayerBar variant="desktop" onExpand={() => setCollapsed(false)} />}
      {/* Slides in/out from the bottom, like the mobile sheet. */}
      <Slide
        in={!collapsed}
        direction="up"
        mountOnEnter
        unmountOnExit
        timeout={reduceMotion ? 0 : { enter: 225, exit: 195 }}
      >
        <Paper
          elevation={0}
          role="region"
          aria-label="播放器"
          onKeyDown={(e) => {
            // Menus inside the panel handle (and stop) their own Escape.
            if (e.key === "Escape" && !e.defaultPrevented) {
              e.stopPropagation();
              collapse();
            }
          }}
          sx={{
            position: "fixed",
            display: "flex",
            flexDirection: "column",
            bottom: 24,
            right: 24,
            zIndex: 1300,
            width: 300,
            maxWidth: "calc(100vw - 48px)",
            // Below the 50px app bar with a 24px gap at both ends.
            maxHeight: "calc(100dvh - 98px)",
            // Only the queue list scrolls; the controls above it never do.
            overflow: "hidden",
            bgcolor: colors.panelBg,
            border: "1px solid",
            borderColor: "divider",
            borderRadius: "4px",
            boxShadow: colors.panelShadow,
          }}
        >
          <PlayerExpandedContent onCollapse={collapse} variant="desktop" />
        </Paper>
      </Slide>
    </>
  );
}
