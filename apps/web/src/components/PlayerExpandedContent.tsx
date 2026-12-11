import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Box, Button, ButtonBase, Collapse, Divider, IconButton, Typography, useTheme } from "@mui/material";
import { Link as LinkIcon, QueueMusic, Refresh, Stop } from "@mui/icons-material";
import { usePlayerActions, usePlayerState } from "../player/PlayerContext";
import { usePrefersReducedMotion } from "../player/reducedMotion";
import { usePlayerColors } from "../player/usePlayerColors";
import { CoverImage } from "./CoverImage";
import { MarqueeText } from "./MarqueeText";
import { PlayerModeControls } from "./PlayerModeControls";
import { PlayerQueueList } from "./PlayerQueueList";
import { PlayerSeekBar } from "./PlayerSeekBar";
import { PlayerTransportControls } from "./PlayerTransportControls";
import { PlayerVolumeControl } from "./PlayerVolumeControl";
import { actionIconButtonSx } from "./playerActionStyles";

const handlePillSx = { width: 36, height: 4, borderRadius: 999, bgcolor: "text.disabled", opacity: 0.4 } as const;

/**
 * Shared body for the expanded player: the desktop floating panel and the
 * mobile bottom sheet both render this inside different chrome.
 */
export function PlayerExpandedContent({
  onCollapse,
  variant = "desktop",
}: {
  onCollapse: () => void;
  variant?: "desktop" | "mobile";
}) {
  const { track, status, error } = usePlayerState();
  const { stop, retry } = usePlayerActions();
  const colors = usePlayerColors();
  const navigate = useNavigate();
  const [view, setView] = useState<"now" | "queue">("now");
  const [queueRoom, setQueueRoom] = useState<number | undefined>(undefined);
  const theme = useTheme();
  const reduceMotion = usePrefersReducedMotion();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const handleRef = useRef<HTMLButtonElement | null>(null);
  const controlsRef = useRef<HTMLDivElement | null>(null);

  const isLarge = variant === "mobile";
  const showQueue = view === "queue";
  const motionMs = reduceMotion ? 0 : 225;

  // Desktop: the most height the queue can take inside the floating panel (its max-height minus everything else).
  // Collapse animates to the queue's measured height, so that height must already be capped. Otherwise a long
  // queue would hit the panel's cap a few frames in and the animation would read as a jump.
  const measureQueueRoom = (queueOpen: boolean) => {
    const panel = rootRef.current?.parentElement;
    const handle = handleRef.current;
    const controls = controlsRef.current;
    if (!panel || !handle || !controls) return undefined;
    // Mobile: the sheet is a fixed 100dvh (minus the root's safe-area padding); desktop: the panel's max-height.
    const max = isLarge ? panel.clientHeight : parseFloat(getComputedStyle(panel).maxHeight);
    if (!Number.isFinite(max)) return undefined;
    const root = getComputedStyle(rootRef.current!);
    const rootPad = isLarge ? parseFloat(root.paddingTop) + parseFloat(root.paddingBottom) : 0;
    const borders = panel.offsetHeight - panel.clientHeight + rootPad;
    // The controls' bottom padding shrinks once the queue is open; account for it before it happens.
    const padNow = parseFloat(getComputedStyle(controls).paddingBottom);
    const padQueue = parseFloat(theme.spacing(1.5));
    const controlsH = queueOpen ? controls.offsetHeight : controls.offsetHeight - padNow + padQueue;
    // floor: a sub-pixel overshoot would make the sheet itself scroll.
    return Math.max(0, Math.floor(max - borders - handle.offsetHeight - controlsH));
  };

  // The panel's max-height follows the viewport, so keep the cap in step while the queue is open.
  useEffect(() => {
    if (!showQueue) return;
    const onResize = () => setQueueRoom(measureQueueRoom(true));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [showQueue, isLarge]);

  if (!track) return null;

  const artworkUrl = track.artworkUrl || null;

  const toggleQueue = () => {
    if (!showQueue) setQueueRoom(measureQueueRoom(false));
    setView(showQueue ? "now" : "queue");
  };

  return (
    <Box
      ref={rootRef}
      sx={{
        display: "flex",
        flexDirection: "column",
        position: "relative",
        overflow: "clip",
        // Nested flex containers default to min-height:auto (= content height), which would stop the queue from shrinking.
        ...(!isLarge && { minHeight: 0 }),
        // Mobile sheet: fill the whole sheet (no empty band under the controls) and own the safe-area padding.
        ...(isLarge && {
          flex: "1 0 auto",
          pt: "max(env(safe-area-inset-top, 0px), 8px)",
          pb: "env(safe-area-inset-bottom, 0px)",
        }),
      }}
    >
      {artworkUrl && (
        <Box
          aria-hidden
          sx={{
            position: "absolute",
            inset: -60,
            zIndex: 0,
            backgroundImage: `url(${JSON.stringify(artworkUrl)})`,
            backgroundSize: "cover",
            backgroundPosition: "center",
            filter: "blur(60px) saturate(1.5)",
            transform: "scale(1.1)",
            opacity: colors.artOpacity,
          }}
        />
      )}
      <Box
        aria-hidden
        sx={{
          position: "absolute",
          inset: 0,
          zIndex: 0,
          bgcolor: "background.paper",
          opacity: artworkUrl ? colors.artScrimOpacity : 1,
        }}
      />

      {/* The drag handle is the collapse control. */}
      <ButtonBase
        ref={handleRef}
        onClick={onCollapse}
        aria-label="收起播放器"
        sx={{ width: "100%", py: isLarge ? 1.25 : 1, position: "relative", zIndex: 1 }}
      >
        <Box aria-hidden sx={handlePillSx} />
      </ButtonBase>

      <Box
        sx={{
          display: "flex",
          flexDirection: "column",
          minHeight: 0,
          width: "100%",
          maxWidth: isLarge ? 420 : undefined,
          mx: "auto",
          my: isLarge ? "auto" : 0,
          position: "relative",
          zIndex: 1,
        }}
      >
        <Collapse in={!showQueue} timeout={motionMs} sx={{ flexShrink: 0 }}>
          <Box sx={{ px: isLarge ? 4 : 3, pt: isLarge ? 2 : 0.5 }}>
            <Box
              sx={{
                borderRadius: "4px",
                overflow: "hidden",
                boxShadow: colors.coverShadow,
                // ponytail: 480px ~ everything except the cover; an error banner adds height and the sheet then scrolls.
                ...(isLarge && { width: "min(100%, max(120px, calc(100dvh - 480px)))", mx: "auto" }),
              }}
            >
              <CoverImage
                provider={track.provider}
                workId={track.mediaId}
                title={track.title}
                authorName={track.subtitle}
                coverPath={track.artworkUrl}
                size="card"
                bordered={false}
              />
            </Box>
          </Box>
        </Collapse>

        <Box
          ref={controlsRef}
          sx={{
            display: "flex",
            flexDirection: "column",
            flexShrink: 0,
            gap: isLarge ? 2.5 : 1.5,
            px: isLarge ? 3 : 2.5,
            pt: isLarge ? 2.5 : 2,
            pb: showQueue ? 1.5 : isLarge ? 3 : 2.5,
            transition: theme.transitions.create("padding-bottom", { duration: motionMs }),
          }}
        >
          <Box sx={{ textAlign: "center" }}>
            {track.kind === "live" && (
              <Typography
                component="span"
                sx={{
                  fontSize: "0.7rem",
                  fontWeight: 600,
                  px: 0.6,
                  py: 0.15,
                  mb: 0.5,
                  display: "inline-block",
                  borderRadius: 999,
                  bgcolor: "rgba(234,179,8,0.16)",
                  color: "#eab308",
                }}
              >
                直播
              </Typography>
            )}
            <MarqueeText sx={{ fontWeight: 700, fontSize: isLarge ? "1.05rem" : "0.95rem" }}>
              {track.title}
            </MarqueeText>
            {track.subtitle && (
              <Typography noWrap variant="body2" color="text.disabled">
                {track.subtitle}
              </Typography>
            )}
            {status === "error" && (
              <Box role="alert" sx={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 1, mt: 1 }}>
                <Typography variant="caption" color="error">
                  {error ?? "无法播放"}
                </Typography>
                <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap", justifyContent: "center" }}>
                  <Button size="small" variant="outlined" color="error" startIcon={<Refresh />} onClick={retry}>
                    重试
                  </Button>
                </Box>
              </Box>
            )}
          </Box>

          <PlayerSeekBar key={track.id} size={isLarge ? "medium" : "small"} />

          <PlayerTransportControls size={isLarge ? "lg" : "md"} />

          <Box sx={{ display: "flex", justifyContent: "center" }}>
            <PlayerVolumeControl width={isLarge ? 160 : 120} />
          </Box>

          <Divider sx={{ opacity: 0.6 }} />

          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              columnGap: 0.5,
              rowGap: 0.5,
            }}
          >
            <PlayerModeControls />
            <IconButton
              size="small"
              onClick={toggleQueue}
              aria-pressed={showQueue}
              aria-label="播放队列"
              sx={{ ...actionIconButtonSx, color: showQueue ? "primary.main" : "text.secondary" }}
            >
              <QueueMusic fontSize="small" />
            </IconButton>
            <IconButton
              size="small"
              onClick={() => {
                stop();
                onCollapse();
              }}
              aria-label="停止播放"
              sx={{ ...actionIconButtonSx, color: "text.secondary" }}
            >
              <Stop fontSize="small" />
            </IconButton>
            {track.kind === "vod" && (
              <IconButton
                size="small"
                onClick={() => {
                  navigate(`/works/${track.provider}/${track.mediaId}`);
                  // The mobile sheet covers the page; get out of the way.
                  if (isLarge) onCollapse();
                }}
                aria-label="打开作品详情"
                sx={{ ...actionIconButtonSx, color: "text.secondary" }}
              >
                <LinkIcon fontSize="small" />
              </IconButton>
            )}
          </Box>
        </Box>

        <Collapse
          in={showQueue}
          timeout={motionMs}
          mountOnEnter
          unmountOnExit
          sx={{
            flexShrink: 0,
            // Collapse measures its wrapper, so cap the wrapper and keep the chain a flex column:
            // the list inside then shrinks to the cap and is the only thing that scrolls.
            "& .MuiCollapse-wrapper": { flexDirection: "column", maxHeight: queueRoom },
            "& .MuiCollapse-wrapperInner": { display: "flex", flexDirection: "column", flex: "1 1 auto", minHeight: 0 },
          }}
        >
          <PlayerQueueList />
        </Collapse>
      </Box>
    </Box>
  );
}
