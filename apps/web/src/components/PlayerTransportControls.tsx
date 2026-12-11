import { Box, CircularProgress, IconButton } from "@mui/material";
import { Forward30, Pause, PlayArrow, Replay5, SkipNext, SkipPrevious } from "@mui/icons-material";
import { usePlayerActions, usePlayerState } from "../player/PlayerContext";
import { usePrefersReducedMotion } from "../player/reducedMotion";
import { SKIP_BACK_SECONDS, SKIP_FORWARD_SECONDS } from "../player/types";

export function PlayerTransportControls({ size = "md" }: { size?: "md" | "lg" }) {
  const { status, hasNext, hasPrevious } = usePlayerState();
  const { toggle, previous, next, seekBy } = usePlayerActions();
  const reduceMotion = usePrefersReducedMotion();

  const isLarge = size === "lg";
  const playIconSize = isLarge ? 52 : 34;
  const ringSize = playIconSize + 18;
  const sideIconSize = isLarge ? "medium" : "small";
  const loading = status === "loading";
  const isPlaying = status === "playing" || loading;

  return (
    <Box sx={{ display: "flex", alignItems: "center", justifyContent: "center", gap: isLarge ? 1.5 : 0.5 }}>
      <IconButton onClick={previous} disabled={!hasPrevious} size={sideIconSize} aria-label="上一曲" aria-keyshortcuts="P">
        <SkipPrevious fontSize={sideIconSize} />
      </IconButton>

      <IconButton
        onClick={() => seekBy(-SKIP_BACK_SECONDS)}
        size={sideIconSize}
        aria-label={`快退 ${SKIP_BACK_SECONDS} 秒`}
        aria-keyshortcuts="J ArrowLeft"
      >
        <Replay5 fontSize={sideIconSize} />
      </IconButton>

      <Box sx={{ position: "relative", display: "inline-flex", mx: isLarge ? 1 : 0.5 }}>
        <IconButton
          onClick={toggle}
          sx={{ color: "text.primary" }}
          aria-label={isPlaying ? "暂停" : "播放"}
          aria-keyshortcuts="Space K"
          aria-busy={loading || undefined}
        >
          {isPlaying ? <Pause sx={{ fontSize: playIconSize }} /> : <PlayArrow sx={{ fontSize: playIconSize }} />}
        </IconButton>
        {loading && (
          <CircularProgress
            aria-label="缓冲中"
            size={ringSize}
            thickness={2}
            // Reduced motion: a static ring instead of the spinning one.
            {...(reduceMotion ? { variant: "determinate" as const, value: 100 } : {})}
            sx={{
              position: "absolute",
              top: "50%",
              left: "50%",
              mt: `${-ringSize / 2}px`,
              ml: `${-ringSize / 2}px`,
              pointerEvents: "none",
              opacity: reduceMotion ? 0.5 : 0.8,
            }}
          />
        )}
      </Box>

      <IconButton
        onClick={() => seekBy(SKIP_FORWARD_SECONDS)}
        size={sideIconSize}
        aria-label={`快进 ${SKIP_FORWARD_SECONDS} 秒`}
        aria-keyshortcuts="L ArrowRight"
      >
        <Forward30 fontSize={sideIconSize} />
      </IconButton>

      <IconButton onClick={next} disabled={!hasNext} size={sideIconSize} aria-label="下一曲" aria-keyshortcuts="N">
        <SkipNext fontSize={sideIconSize} />
      </IconButton>
    </Box>
  );
}
