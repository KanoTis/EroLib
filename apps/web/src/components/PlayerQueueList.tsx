import { useId, useLayoutEffect, useRef } from "react";
import { alpha, Box, List, ListItem, ListItemButton, Typography } from "@mui/material";
import { GraphicEq } from "@mui/icons-material";
import { usePlayerActions, usePlayerState } from "../player/PlayerContext";
import { usePlayerColors } from "../player/usePlayerColors";
import { CoverImage } from "./CoverImage";

/**
 * Scrollable queue shown inside the expanded player; keeps the current item in view.
 * Without `maxHeight` it takes whatever height its flex parent leaves, so it is the only scroller.
 */
export function PlayerQueueList({ maxHeight }: { maxHeight?: number | string }) {
  const { queue, queueIndex, shuffle, status } = usePlayerState();
  const { playAt } = usePlayerActions();
  const { accent } = usePlayerColors();
  const headingId = useId();
  const listRef = useRef<HTMLUListElement | null>(null);

  // Scroll only the list itself (scrollIntoView would also scroll the sheet/page).
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || queueIndex < 0) return;
    const item = list.querySelector<HTMLElement>(`[data-queue-index="${queueIndex}"]`);
    if (!item) return;
    const top = item.offsetTop - (list.clientHeight - item.offsetHeight) / 2;
    list.scrollTo({ top: Math.max(0, top), behavior: "instant" });
  }, [queueIndex]);

  return (
    // minHeight keeps the heading plus a few rows visible; below that the panel clips the queue.
    <Box sx={{ display: "flex", flexDirection: "column", minHeight: 140 }}>
      <Box
        sx={{
          display: "flex",
          alignItems: "baseline",
          gap: 1,
          px: 2,
          py: 1.25,
          borderTop: "1px solid",
          borderBottom: "1px solid",
          borderColor: "divider",
        }}
      >
        <Typography id={headingId} variant="subtitle2" sx={{ fontWeight: 700 }}>
          播放队列 · {queue.length}
        </Typography>
        {shuffle && (
          <Typography variant="caption" color="text.disabled">
            随机播放中
          </Typography>
        )}
      </Box>

      <List
        ref={listRef}
        dense
        disablePadding
        aria-labelledby={headingId}
        sx={(theme) => ({
          flex: "1 1 auto",
          minHeight: 0,
          maxHeight,
          overflowY: "auto",
          overscrollBehavior: "contain",
          // Custom scrollbar: slim rounded pill, no arrows, transparent track, brighter on hover.
          // Don't set scrollbar-width/-color alongside these: in Chrome 121+ they override the ::-webkit-scrollbar rules.
          "&::-webkit-scrollbar": { width: 10 },
          "&::-webkit-scrollbar-track": { background: "transparent" },
          "&::-webkit-scrollbar-button": { display: "none" },
          "&::-webkit-scrollbar-thumb": {
            borderRadius: 999,
            backgroundColor: alpha(theme.palette.text.primary, 0.3),
            // The transparent border + padding-box clip insets the visible pill from the edges.
            border: "2px solid transparent",
            backgroundClip: "padding-box",
          },
          "&:hover::-webkit-scrollbar-thumb": { backgroundColor: alpha(theme.palette.text.primary, 0.45) },
          "&::-webkit-scrollbar-thumb:hover": { backgroundColor: alpha(theme.palette.text.primary, 0.7) },
          // Firefox has no ::-webkit-scrollbar; use the standard properties there only.
          "@supports not selector(::-webkit-scrollbar)": {
            scrollbarWidth: "thin",
            scrollbarColor: `${alpha(theme.palette.text.primary, 0.4)} transparent`,
          },
        })}
      >
        {queue.map((t, i) => {
          const active = i === queueIndex;
          return (
            <ListItem key={`${t.id}-${i}`} disablePadding data-queue-index={i}>
              <ListItemButton
                onClick={() => playAt(i)}
                aria-current={active ? "true" : undefined}
                sx={{
                  display: "flex",
                  alignItems: "center",
                  gap: 1.5,
                  py: 0.75,
                  bgcolor: active ? accent : "transparent",
                  "&:hover": { bgcolor: active ? accent : undefined },
                }}
              >
                <Box sx={{ width: 36, height: 36, borderRadius: 1, overflow: "hidden", flexShrink: 0 }}>
                  <CoverImage
                    provider={t.provider}
                    workId={t.mediaId}
                    title={t.title}
                    authorName={t.subtitle}
                    coverPath={t.artworkUrl}
                    size={36}
                  />
                </Box>
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <Typography
                    noWrap
                    sx={{ fontSize: "0.85rem", fontWeight: active ? 700 : 500, color: active ? "#fff" : "text.primary" }}
                  >
                    {t.title}
                  </Typography>
                  {t.subtitle && (
                    <Typography
                      noWrap
                      sx={{ fontSize: "0.72rem", color: active ? "rgba(255,255,255,0.75)" : "text.disabled" }}
                    >
                      {t.subtitle}
                    </Typography>
                  )}
                </Box>
                {active && status === "playing" && (
                  <GraphicEq aria-hidden fontSize="small" sx={{ color: "#fff", flexShrink: 0 }} />
                )}
              </ListItemButton>
            </ListItem>
          );
        })}
      </List>
    </Box>
  );
}
