import { useEffect } from "react";
import { SwipeableDrawer } from "@mui/material";
import { usePlayerTrack } from "../player/PlayerContext";
import { usePlayerColors } from "../player/usePlayerColors";
import { PlayerExpandedContent } from "./PlayerExpandedContent";

/** Mobile expanded player: bottom sheet with a drag handle (asmr.one style), not a fullscreen dialog. */
export function MobilePlayerSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const track = usePlayerTrack();
  const { sheetBg } = usePlayerColors();

  // Stopped from elsewhere (e.g. lock-screen controls): don't leave an empty sheet open.
  useEffect(() => {
    if (open && !track) onClose();
  }, [open, track, onClose]);

  // MUI's disableScrollLock can no-op if some other Modal already registered
  // body with the app-wide `disableScrollLock: true` default. Lock directly
  // on both <html> and <body> so wheel/touch scroll cannot reach the page
  // behind the fullscreen sheet.
  useEffect(() => {
    if (!open) return;
    const prevBody = document.body.style.overflow;
    const prevHtml = document.documentElement.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevBody;
      document.documentElement.style.overflow = prevHtml;
    };
  }, [open]);

  return (
    // Swipe down to close (works from the handle or anywhere on the sheet while its content is scrolled to the top).
    // Opening is done by the mini bar, so the swipe-to-open edge area is off.
    <SwipeableDrawer
      anchor="bottom"
      open={open && track != null}
      onClose={onClose}
      onOpen={() => {}}
      disableSwipeToOpen
      sx={{ zIndex: 1400 }}
      slotProps={{
        paper: {
          "aria-label": "播放器",
          sx: {
            bgcolor: sheetBg,
            borderTopLeftRadius: 0,
            borderTopRightRadius: 0,
            height: "100dvh",
            overflowY: "auto",
            overscrollBehavior: "contain",
          },
        },
      }}
    >
      <PlayerExpandedContent onCollapse={onClose} variant="mobile" />
    </SwipeableDrawer>
  );
}
