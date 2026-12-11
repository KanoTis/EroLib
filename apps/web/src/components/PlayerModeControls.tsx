import { useId, useState } from "react";
import { Button, IconButton, Menu, MenuItem } from "@mui/material";
import { Repeat, RepeatOne, Shuffle } from "@mui/icons-material";
import { usePlayerActions, usePlayerState } from "../player/PlayerContext";
import { PLAYBACK_RATES } from "../player/types";
import { actionIconButtonSx, actionPillButtonSx } from "./playerActionStyles";

/** Shuffle and repeat folded into one button that cycles through these four modes. */
type PlayMode = "off" | "all" | "one" | "shuffle";

const PLAY_MODES: Record<PlayMode, { label: string; Icon: typeof Repeat }> = {
  off: { label: "顺序播放", Icon: Repeat },
  all: { label: "列表循环", Icon: Repeat },
  one: { label: "单曲循环", Icon: RepeatOne },
  shuffle: { label: "随机播放", Icon: Shuffle },
};

/** The menu opens from inside the mobile sheet (z-index 1400), so it must sit above it. */
const MENU_Z_INDEX = 1500;

function formatRate(rate: number): string {
  return `${rate}x`;
}

/** Play mode and playback rate; rendered inline in the expanded player's action row. */
export function PlayerModeControls() {
  const { repeat, shuffle, rate } = usePlayerState();
  const { setRepeat, setShuffle, setRate } = usePlayerActions();
  const [rateAnchor, setRateAnchor] = useState<HTMLElement | null>(null);
  const rateMenuId = useId();

  const playMode: PlayMode = shuffle ? "shuffle" : repeat;
  const { label: playModeLabel, Icon: PlayModeIcon } = PLAY_MODES[playMode];

  // 顺序 -> 列表循环 -> 单曲循环 -> 随机（循环） -> 顺序
  const cyclePlayMode = () => {
    switch (playMode) {
      case "off":
        setRepeat("all");
        break;
      case "all":
        setRepeat("one");
        break;
      case "one":
        setShuffle(true);
        setRepeat("all");
        break;
      case "shuffle":
        setShuffle(false);
        setRepeat("off");
        break;
    }
  };

  return (
    <>
      <IconButton
        size="small"
        onClick={cyclePlayMode}
        title={`${playModeLabel}（点击切换）`}
        aria-label={`播放模式：${playModeLabel}，点击切换`}
        sx={{ ...actionIconButtonSx, color: playMode === "off" ? "text.secondary" : "primary.main" }}
      >
        <PlayModeIcon fontSize="small" />
      </IconButton>

      <Button
        size="small"
        onClick={(e) => setRateAnchor(e.currentTarget)}
        aria-label={`播放速度：${formatRate(rate)}`}
        aria-haspopup="menu"
        aria-expanded={rateAnchor ? "true" : undefined}
        aria-controls={rateAnchor ? rateMenuId : undefined}
        sx={{ ...actionPillButtonSx, fontSize: "0.8rem", color: rate !== 1 ? "primary.main" : "text.secondary" }}
      >
        {formatRate(rate)}
      </Button>
      <Menu
        id={rateMenuId}
        anchorEl={rateAnchor}
        open={Boolean(rateAnchor)}
        onClose={() => setRateAnchor(null)}
        anchorOrigin={{ vertical: "top", horizontal: "center" }}
        transformOrigin={{ vertical: "bottom", horizontal: "center" }}
        sx={{ zIndex: MENU_Z_INDEX }}
      >
        {PLAYBACK_RATES.map((r) => (
          <MenuItem
            key={r}
            role="menuitemradio"
            aria-checked={r === rate}
            selected={r === rate}
            onClick={() => {
              setRate(r);
              setRateAnchor(null);
            }}
            sx={{ minWidth: 96, fontVariantNumeric: "tabular-nums" }}
          >
            {formatRate(r)}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}
