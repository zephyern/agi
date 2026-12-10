import { test } from "node:test";
import assert from "node:assert/strict";
import { createContainer } from "../src/container/container.ts";
import { assembleLogic } from "../src/logic/assembler.ts";
import { Engine, type EngineHost } from "../src/runtime/engine.ts";
import { TEXT_COLS, attr } from "../src/runtime/textSurface.ts";

/**
 * Player-visible rule (README, "Click to walk"; docs/fidelity.md
 * "Click-to-walk"): with Settings → Advanced… → Click to walk on, a click on
 * a PC game's status line presses Esc, which opens the menu where the game
 * binds Esc to it, and a click on the open menu picks a heading or an item,
 * or closes the menu when it lands off the bar and the pulldown. The host
 * sends menu clicks as `menu` `tap` events; these tests drive that event.
 *
 * Cell layout, hand-computed: headings from column 1, one space apart, so
 * File is columns 1–4, Empty (no items, disabled) 6–10 and Game 12–15. File's
 * pulldown is the box rows 1–4, columns 0–5, with Save on row 2 and Quit on
 * row 3 at columns 1–4. A cell is 8 × 8 screen pixels.
 */

const DICT = new Map<string, number>();
const BAR = attr(0, 15);
const SELECTED = attr(15, 0);
const spaces = (n: number): string => " ".repeat(n);

class Host implements EngineHost {
  keys: number[] = [];
  print(): void {}
  displayAt(): void {}
  statusLine(): void {}
  takeInputLine(): string | null {
    return null;
  }
  takeKeys(): number[] {
    return this.keys.splice(0);
  }
}

const MENU_GAME = `
  configure.screen(1, 22, 0);
  if (!isset(f200)) {
    set(f200);
    set.menu("File");
    set.menu.item("Save", 1);
    set.menu.item("Quit", 2);
    set.menu("Empty");
    set.menu("Game");
    set.menu.item("Look", 3);
    submit.menu();
    set.key(27, 0, 9);
    set(f14);
    status.line.on();
  }
  if (controller(9)) { menu.input(); }
  if (isset(f202)) { reset(f202); disable.item(2); }
  if (isset(f203)) { reset(f203); status.line.off(); }
  if (controller(1)) { assignn(v101, 1); }
  if (controller(2)) { assignn(v100, 7); }
  if (controller(3)) { assignn(v102, 3); }
  return;
`;

const NO_MENU_GAME = `
  configure.screen(1, 22, 0);
  if (!isset(f200)) { set(f200); set(f14); status.line.on(); }
  return;
`;

function boot(source = MENU_GAME): { engine: Engine; host: Host } {
  const container = createContainer();
  container.putResource("logic", 0, assembleLogic(source, { dictionary: DICT }).payload);
  const host = new Host();
  const engine = new Engine(container, host, DICT);
  engine.tick();
  return { engine, host };
}

function attrs(engine: Engine, r: number, from: number, to: number): number[] {
  const out: number[] = [];
  for (let c = from; c < to; c++) out.push(engine.textCells[(r * TEXT_COLS + c) * 2 + 1]!);
  return out;
}

/** The game's own Esc binding: the key maps to controller 9, whose logic calls menu.input. */
function pressEsc(engine: Engine, host: Host): void {
  host.keys.push(0x1b);
  engine.tick(); // Esc → controller 9 → menu.input requests the menu
  engine.tick(); // the input phase opens it
}

/** A tap in the middle of text cell (row, col). */
function tap(engine: Engine, row: number, col: number): boolean {
  return engine.nativeMenuEvent("tap", col * 8 + 3, row * 8 + 3);
}

test("the status line is the menu bar's click target while the game has a menu and nothing is open", () => {
  const { engine, host } = boot();
  assert.equal(engine.pcMenuBarRow, 0, "status row 0 takes the click");
  pressEsc(engine, host);
  assert.equal(engine.modalKind, "menu");
  assert.equal(engine.pcMenuBarRow, null, "the open menu takes clicks itself");
  host.keys.push(0x1b);
  engine.tick();
  assert.equal(engine.modalKind, null);
  assert.equal(engine.pcMenuBarRow, 0);
  engine.flags[203] = 1;
  engine.tick();
  assert.equal(engine.pcMenuBarRow, null, "no status line, no bar to click");
});

test("a game without a submitted menu has no menu bar to click", () => {
  const { engine } = boot(NO_MENU_GAME);
  assert.equal(engine.pcMenuBarRow, null);
});

test("Esc pressed for a status-line click opens nothing while the game's f14 gate is clear", () => {
  const { engine, host } = boot();
  engine.flags[14] = 0;
  assert.equal(engine.pcMenuBarRow, 0, "the host still offers the click");
  pressEsc(engine, host);
  assert.equal(engine.modalKind, null, "the game's gate decides");
});

test("a tap on a heading switches to it; the open heading, a disabled heading and the gaps do nothing", () => {
  const { engine, host } = boot();
  pressEsc(engine, host);
  assert.equal(tap(engine, 0, 2), false, "File is already open");
  assert.equal(tap(engine, 0, 8), false, "Empty has no items and is disabled");
  assert.equal(tap(engine, 0, 5), false, "the space between headings");
  assert.deepEqual(attrs(engine, 0, 1, 5), Array(4).fill(SELECTED));

  assert.equal(tap(engine, 0, 13), true);
  assert.equal(engine.modalKind, "menu");
  assert.deepEqual(attrs(engine, 0, 12, 16), Array(4).fill(SELECTED), "Game highlighted");
  assert.deepEqual(attrs(engine, 0, 1, 5), Array(4).fill(BAR));
  assert.equal(engine.textRow(2), spaces(11) + "#Look#" + spaces(23), "Game's pulldown");
});

test("a tap on an enabled item selects it exactly as Enter does", () => {
  const { engine, host } = boot();
  pressEsc(engine, host);
  assert.equal(tap(engine, 3, 2), true, "Quit");
  assert.equal(engine.modalKind, null);
  assert.equal(engine.textRow(1), spaces(40), "pulldown restored");
  assert.equal(engine.textRow(0), " Score:0 of 0  " + spaces(15) + "Sound:on  ", "status redrawn");
  engine.tick(); // the input phase delivers controller 2
  assert.equal(engine.vars[100], 7);
  assert.equal(engine.vars[101], 0, "only the tapped item fires");

  pressEsc(engine, host);
  assert.deepEqual(attrs(engine, 3, 1, 5), Array(4).fill(SELECTED), "Quit is remembered");
});

test("a tap on an item of another heading selects it after switching", () => {
  const { engine, host } = boot();
  pressEsc(engine, host);
  assert.equal(tap(engine, 0, 12), true);
  assert.equal(tap(engine, 2, 13), true, "Look");
  engine.tick();
  assert.equal(engine.vars[102], 3);
});

test("a tap on a disabled item or the pulldown border keeps the menu open with nothing chosen", () => {
  const { engine, host } = boot();
  engine.flags[202] = 1; // disable.item(2): Quit
  engine.tick();
  pressEsc(engine, host);
  assert.equal(tap(engine, 3, 2), false, "disabled Quit");
  assert.equal(tap(engine, 1, 2), false, "top border");
  assert.equal(tap(engine, 2, 0), false, "left border");
  assert.equal(tap(engine, 4, 5), false, "bottom-right corner");
  assert.equal(engine.modalKind, "menu");
  engine.tick();
  assert.equal(engine.vars[100], 0, "no mapped event");
});

test("a tap off the bar and the pulldown closes the menu as Esc does", () => {
  const { engine, host } = boot();
  pressEsc(engine, host);
  assert.equal(tap(engine, 10, 20), true);
  assert.equal(engine.modalKind, null);
  assert.equal(engine.textRow(1), spaces(40));
  engine.tick();
  assert.deepEqual([engine.vars[100], engine.vars[101], engine.vars[102]], [0, 0, 0]);
  pressEsc(engine, host);
  assert.equal(tap(engine, 3, 6), true, "just right of the pulldown");
  assert.equal(engine.modalKind, null);
});

test("a menu tap with no menu open changes nothing, so the worker records nothing", () => {
  const { engine } = boot();
  assert.equal(tap(engine, 0, 2), false);
  assert.equal(tap(engine, 10, 10), false);
  assert.equal(engine.modalKind, null);
});
