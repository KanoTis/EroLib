import type { MouseEvent } from "react";
import { Box, IconButton, Paper, Typography } from "@mui/material";
import { Close, KeyboardArrowUp, Pause, PlayArrow, SkipNext, SkipPrevious } from "@mui/icons-material";
import { usePlayerActions, usePlayerProgressSelector, usePlayerState } from "../player/PlayerContext";
import { usePlayerColors } from "../player/usePlayerColors";
import { CoverImage } from "./CoverImage";
import { formatDuration } from "./LibraryMeta";

/** Match Layout COLLAPSED_WIDTH: the desktop bar sits beside the rail. */
const RAIL_WIDTH = 56;

/** Thin progress line; re-renders only when the ratio changes by 0.1%. */
function PlayerBarProgress({ height, trackColor }: { height: number; trackColor: string }) {
  const ratio = usePlayerProgressSelector((p) =>
    p.duration > 0 ? Math.min(1, Math.round((p.currentTime / p.duration) * 1000) / 1000) : 0,
  );
  return (
    <Box aria-hidden sx={{ height, bgcolor: trackColor, overflow: "hidden" }}>
      <Box
        style={{ transform: `scaleX(${ratio})` }}
        sx={{
          height: "100%",
          bgcolor: "primary.main",
          transformOrigin: "left center",
          "@media (prefers-reduced-motion: no-preference)": { transition: "transform 250ms linear" },
        }}
      />
    </Box>
  );
}

/** Elapsed / total; re-renders once per second of playback. */
function PlayerBarTime() {
  const current = usePlayerProgressSelector((p) => Math.floor(p.currentTime));
  const duration = usePlayerProgressSelector((p) => Math.floor(p.duration));
  return (
    <Typography
      variant="caption"
      color="text.disabled"
      sx={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", mx: 1, flexShrink: 0 }}
    >
      {formatDuration(current, "0:00")} / {duration > 0 ? formatDuration(duration, "0:00") : "—:—"}
    </Typography>
  );
}

/** Collapsed player bar shared by desktop (beside the rail) and mobile (full width). */
export function PlayerBar({
  variant,
  onExpand,
}: {
  variant: "desktop" | "mobile";
  onExpand: () => void;
}) {
  const { track, status, error, hasNext, hasPrevious } = usePlayerState();
  const { toggle, next, previous, stop } = usePlayerActions();
  const colors = usePlayerColors();

  if (!track) return null;

  const isDesktop = variant === "desktop";
  const isPlaying = status === "playing" || status === "loading";
  const coverSize = isDesktop ? 44 : 40;
  // Mobile hides prev/next on the narrowest screens; the expanded sheet has them.
  const sideButtonSx = isDesktop ? undefined : { display: { xs: "none", sm: "inline-flex" } };
  const withoutExpand = (fn: () => void) => (e: MouseEvent) => {
    e.stopPropagation();
    fn();
  };

  return (
    <Paper
      elevation={0}
      role="region"
      aria-label="播放器"
      sx={{
        position: "fixed",
        bottom: 0,
        left: isDesktop ? { xs: 0, md: RAIL_WIDTH } : 0,
        right: 0,
        zIndex: 1200,
        bgcolor: colors.barBg,
        borderTop: "1px solid",
        borderColor: colors.barBorder,
        borderRadius: 0,
        pb: isDesktop ? 0 : "env(safe-area-inset-bottom, 0px)",
      }}
    >
      <PlayerBarProgress height={isDesktop ? 2 : 3} trackColor={colors.progressTrack} />

      <Box
        onClick={onExpand}
        sx={{ display: "flex", alignItems: "center", px: 1.5, py: 0.75, cursor: "pointer", minHeight: 60, gap: 0.5 }}
      >
        <Box
          sx={{
            width: coverSize,
            height: coverSize,
            borderRadius: 1,
            flexShrink: 0,
            overflow: "hidden",
            border: "1px solid",
            borderColor: "divider",
            mr: isDesktop ? 0.5 : 1,
          }}
        >
          <CoverImage
            provider={track.provider}
            workId={track.mediaId}
            title={track.title}
            authorName={track.subtitle}
            coverPath={track.artworkUrl}
            size={coverSize}
          />
        </Box>

        <Box sx={{ flex: 1, minWidth: 0, mr: isDesktop ? 0 : 1, display: "flex", flexDirection: "column" }}>
          <Typography noWrap sx={{ fontWeight: 600, fontSize: isDesktop ? "0.875rem" : "0.85rem" }}>
            {track.title}
          </Typography>
          {status === "error" ? (
            <Typography variant="caption" color="error" noWrap>
              {error ?? "无法播放"}
            </Typography>
          ) : (
            track.subtitle && (
              <Typography variant="caption" color="text.disabled" noWrap>
                {track.subtitle}
              </Typography>
            )
          )}
        </Box>

        {isDesktop && <PlayerBarTime />}

        <IconButton
          onClick={withoutExpand(previous)}
          disabled={!hasPrevious}
          size={isDesktop ? "medium" : "small"}
          aria-label="上一曲"
          sx={sideButtonSx}
        >
          <SkipPrevious fontSize="small" />
        </IconButton>

        <IconButton onClick={withoutExpand(toggle)} color="primary" aria-label={isPlaying ? "暂停" : "播放"}>
          {isPlaying ? <Pause /> : <PlayArrow />}
        </IconButton>

        <IconButton
          onClick={withoutExpand(next)}
          disabled={!hasNext}
          size={isDesktop ? "medium" : "small"}
          aria-label="下一曲"
          sx={sideButtonSx}
        >
          <SkipNext fontSize="small" />
        </IconButton>

        <IconButton size="small" onClick={withoutExpand(onExpand)} aria-label="展开播放器">
          <KeyboardArrowUp />
        </IconButton>

        {isDesktop && (
          <IconButton size="small" onClick={withoutExpand(stop)} aria-label="关闭播放器">
            <Close fontSize="small" />
          </IconButton>
        )}
      </Box>
    </Paper>
  );
}
