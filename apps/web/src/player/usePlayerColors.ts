import { useMemo } from "react";
import { useThemeMode } from "../ThemeContext";
import { ASMR } from "../theme";

/**
 * The single place the player UI reads the theme mode. Components take these
 * tokens instead of branching on light/dark themselves, so a later theming
 * refactor only has to touch this file.
 */
export function usePlayerColors() {
  const { mode } = useThemeMode();
  return useMemo(() => {
    const isLight = mode === "light";
    return {
      isLight,
      accent: ASMR.playerAccent,
      barBg: isLight ? ASMR.playerBarLight : ASMR.playerBarDark,
      barBorder: isLight ? "rgba(0,0,0,0.12)" : "rgba(255,255,255,0.08)",
      progressTrack: isLight ? "rgba(0,0,0,0.06)" : "rgba(255,255,255,0.08)",
      seekRail: isLight ? "rgba(0,0,0,0.1)" : "rgba(255,255,255,0.12)",
      seekBuffered: isLight ? "rgba(0,0,0,0.28)" : "rgba(255,255,255,0.3)",
      panelBg: isLight ? "rgba(255,255,255,0.98)" : ASMR.drawerDark,
      sheetBg: isLight ? "#ffffff" : ASMR.drawerDark,
      panelShadow: isLight ? "0 8px 32px rgba(0,0,0,0.12)" : "0 8px 32px rgba(0,0,0,0.45)",
      coverShadow: isLight ? "0 12px 32px rgba(0,0,0,0.18)" : "0 12px 40px rgba(0,0,0,0.45)",
      artOpacity: isLight ? 0.35 : 0.55,
      artScrimOpacity: isLight ? 0.72 : 0.66,
    } as const;
  }, [mode]);
}

export type PlayerColors = ReturnType<typeof usePlayerColors>;
