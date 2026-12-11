import { useState, type CSSProperties } from "react";
import { Box, ButtonBase, Slider, Typography } from "@mui/material";
import { usePlayerActions, usePlayerProgress } from "../player/PlayerContext";
import { usePlayerColors } from "../player/usePlayerColors";
import { formatDuration } from "./LibraryMeta";

const timeSx = { minWidth: 42, textAlign: "center", fontVariantNumeric: "tabular-nums" } as const;

/**
 * Seek bar with the buffered range drawn into the rail. Dragging only updates
 * local state; the seek is committed on release (pointer or keyboard). This is
 * one of the few components that re-renders on progress ticks.
 */
export function PlayerSeekBar({ size = "small" }: { size?: "small" | "medium" }) {
  const { currentTime, duration, bufferedEnd } = usePlayerProgress();
  const { seek } = usePlayerActions();
  const { seekRail, seekBuffered } = usePlayerColors();
  const [scrub, setScrub] = useState<number | null>(null);
  const [showRemaining, setShowRemaining] = useState(false);

  const canSeek = duration > 0;
  const value = canSeek ? Math.min(scrub ?? currentTime, duration) : 0;
  const bufferedPct = canSeek ? Math.min(100, Math.max(0, (bufferedEnd / duration) * 100)) : 0;
  const total = canSeek ? formatDuration(duration, "0:00") : "—:—";
  const remaining = canSeek ? `-${formatDuration(Math.max(0, duration - value), "0:00")}` : "—:—";

  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 1, width: "100%" }}>
      <Typography variant="caption" color="text.disabled" sx={timeSx}>
        {formatDuration(value, "0:00")}
      </Typography>

      <Slider
        size={size}
        min={0}
        max={canSeek ? duration : 1}
        step={1}
        value={value}
        disabled={!canSeek}
        onChange={(_, v) => setScrub(v as number)}
        onChangeCommitted={(_, v) => {
          // seek() updates the progress store synchronously, so clearing the
          // scrub value afterwards does not snap the thumb back.
          seek(v as number);
          setScrub(null);
        }}
        aria-label="播放进度"
        getAriaValueText={(v) => (canSeek ? `${formatDuration(v, "0:00")}，共 ${total}` : "无法定位")}
        // Only the custom property changes per tick; the sx below stays static.
        style={{ "--player-buffered": `${bufferedPct}%` } as CSSProperties}
        sx={{
          flex: 1,
          "& .MuiSlider-rail": {
            opacity: 1,
            background: `linear-gradient(to right, ${seekBuffered} var(--player-buffered), ${seekRail} var(--player-buffered))`,
          },
        }}
      />

      <ButtonBase
        onClick={() => setShowRemaining((v) => !v)}
        disabled={!canSeek}
        aria-label={showRemaining ? `剩余 ${remaining.slice(1)}，切换为总时长` : `总时长 ${total}，切换为剩余时间`}
        sx={{
          ...timeSx,
          borderRadius: 1,
          "&.Mui-focusVisible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 2 },
        }}
      >
        <Typography component="span" variant="caption" color="text.disabled" sx={{ fontVariantNumeric: "tabular-nums" }}>
          {showRemaining ? remaining : total}
        </Typography>
      </ButtonBase>
    </Box>
  );
}
