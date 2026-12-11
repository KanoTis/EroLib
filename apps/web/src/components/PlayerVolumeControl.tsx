import { useState } from "react";
import { Box, IconButton, Slider } from "@mui/material";
import { VolumeDown, VolumeOff, VolumeUp } from "@mui/icons-material";
import { usePlayerActions, usePlayerState } from "../player/PlayerContext";

export function PlayerVolumeControl({
  width = 100,
  size = "small",
}: {
  width?: number;
  size?: "small" | "medium";
}) {
  const { volume, muted } = usePlayerState();
  const { setVolume, toggleMute } = usePlayerActions();
  // Drag updates local state only; the volume is committed (and persisted) on release.
  const [scrub, setScrub] = useState<number | null>(null);
  const effective = scrub ?? (muted ? 0 : volume);
  const silent = muted || volume === 0;
  const MuteIcon = effective === 0 ? VolumeOff : effective < 0.5 ? VolumeDown : VolumeUp;

  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
      <IconButton size={size} onClick={toggleMute} aria-label={silent ? "取消静音" : "静音"} aria-keyshortcuts="M">
        <MuteIcon fontSize={size} />
      </IconButton>

      <Slider
        size={size}
        min={0}
        max={1}
        step={0.05}
        value={effective}
        onChange={(_, v) => setScrub(v as number)}
        onChangeCommitted={(_, v) => {
          setVolume(v as number);
          setScrub(null);
        }}
        getAriaValueText={(v) => `${Math.round(v * 100)}%`}
        sx={{ width }}
        aria-label="音量"
      />

      <IconButton size={size} onClick={() => setVolume(1)} aria-label="最大音量" sx={{ opacity: 0.7 }}>
        <VolumeUp fontSize={size} />
      </IconButton>
    </Box>
  );
}
