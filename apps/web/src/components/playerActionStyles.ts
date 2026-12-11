/** Shared shape for the expanded player's bottom action row: 36px circles, widened to pills when a label is shown. */
export const ACTION_SIZE = 36;

export const actionIconButtonSx = {
  width: ACTION_SIZE,
  height: ACTION_SIZE,
  p: 0,
  borderRadius: "50%",
} as const;

export const actionPillButtonSx = {
  minWidth: ACTION_SIZE,
  height: ACTION_SIZE,
  px: 1,
  gap: 0.5,
  borderRadius: `${ACTION_SIZE / 2}px`,
  fontVariantNumeric: "tabular-nums",
} as const;
