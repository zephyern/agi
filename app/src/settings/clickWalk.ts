import { createSwitchSetting } from "./switchSetting.ts";

/**
 * In a PC game, a click or tap on the picture walks the hero to that spot,
 * and one on the menu bar works the game's menu.
 */
export const CLICK_WALK_KEY = "monotio_agi.clickWalk";

let setting: ReturnType<typeof createSwitchSetting> | undefined;

/**
 * On for players; off in the browser suites (`vite --mode test`), whose clicks
 * on the picture only focus the game. Specs that walk by clicking turn it on.
 */
export function useClickWalk() {
  setting ??= createSwitchSetting(
    undefined,
    CLICK_WALK_KEY,
    import.meta.env?.MODE !== "test",
    globalThis,
  );
  return setting;
}

/** The free-play state in which a click on the picture of a PC game walks. */
export interface ClickWalkMoment {
  clickMove: string;
  pcClickWalkReady: boolean;
  modalOpen: boolean;
  inputEnabled: boolean;
  waitingForKey: boolean;
  textMode: boolean;
  keyPrompt: boolean;
}

/**
 * Whether a click or tap on the picture of a game without the original
 * click-to-walk walks the hero there (Settings → Advanced… → Click to walk).
 * Otherwise a tap is Enter and a mouse click only focuses the game.
 */
export function pcClickWalks(moment: ClickWalkMoment, enabled: boolean): boolean {
  return (
    enabled &&
    moment.clickMove === "none" &&
    moment.pcClickWalkReady &&
    !moment.modalOpen &&
    moment.inputEnabled &&
    !moment.waitingForKey &&
    !moment.textMode &&
    !moment.keyPrompt
  );
}

/** The play state a click on a PC game's menu bar or open menu depends on. */
export interface PcMenuClickMoment {
  presentation: string;
  modal: string | null;
  /** The text row of the status line while a click there may press Esc, or null. */
  menuBarRow: number | null;
  /** The game binds Esc to its menu (set.key(27,0,c) → menu.input) and has one. */
  escOpensMenu: boolean;
  prompt: boolean;
}

/**
 * What a click or tap at a screen pixel of a PC game does to its menu with
 * Click to walk on (README, "Click to walk"): on the status line it presses
 * Esc, which opens the menu wherever the game binds Esc to it, and on an
 * open menu it chooses a heading or item or closes the menu. Null leaves the
 * click to the play area.
 */
export function pcMenuClick(
  moment: PcMenuClickMoment,
  enabled: boolean,
  point: { x: number; y: number },
): "menuTap" | "pressEsc" | null {
  if (!enabled || moment.presentation !== "pc" || moment.prompt) return null;
  if (moment.modal === "menu") return "menuTap";
  if (moment.modal !== null || !moment.escOpensMenu || moment.menuBarRow === null) return null;
  return point.y >> 3 === moment.menuBarRow ? "pressEsc" : null;
}
