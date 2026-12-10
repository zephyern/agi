/**
 * The worker's side of pointer access to a PC game's text menu (README,
 * "Click to walk"; docs/fidelity.md "Click-to-walk"): frames publish the
 * status row a click may press Esc on, a tap on the open menu reaches the
 * engine as a `menu` `tap` event recorded once per change, and a history
 * replay reproduces the chosen item. Fake ports and a real Engine.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { OperationRecorder } from "../../src/agent/recordedReplay.ts";
import { collectSegments, gameContainer, replayHistorySegment } from "./worker-ctx.ts";
import { createWorkerContext, type WorkerContext } from "../src/worker/context.ts";
import { createEngineHost } from "../src/worker/host.ts";
import { onWorkerMessage } from "../src/worker/dispatch.ts";
import type {
  WorkerControl,
  WorkerInbound,
  WorkerPresentation,
} from "../src/worker/workerProtocol.ts";

// File is columns 1–4 with Save (row 2) and Quit (row 3) at columns 1–4;
// Speed is columns 6–10 with Normal on row 2 under it. A cell is 8 × 8 pixels.
const MENU_LOGIC = `
  if (!isset(f200)) {
    set(f200);
    configure.screen(1, 22, 0);
    load.pic(v250); overlay.pic(v250); show.pic();
    set.menu("File");
    set.menu.item("Save", 3);
    set.menu.item("Quit", 5);
    set.menu("Speed");
    set.menu.item("Normal", 24);
    submit.menu();
    set.key(27, 0, 9);
    set(f14);
    status.line.on();
  }
  if (controller(9)) { menu.input(); }
  if (controller(5)) { assignn(v100, 5); }
  if (controller(24)) { assignn(v100, 24); }
  return;
`;

function session() {
  const container = gameContainer([MENU_LOGIC], (c) =>
    c.putResource("picture", 0, Uint8Array.of(0xff)),
  );
  const control: WorkerControl[] = [];
  const presentation: WorkerPresentation[] = [];
  let now = 0;
  const ctx: WorkerContext = createWorkerContext({
    control: (message) => control.push(message),
    presentation: (message) => presentation.push(message),
    now: () => now,
  });
  ctx.host = createEngineHost(ctx);
  const send = (msg: WorkerInbound): void => onWorkerMessage(ctx, msg);
  send({ type: "boot", profile: "2.936", files: Object.fromEntries(container.files), words: [] });
  ctx.fns.stopTimers();
  const tick = (n = 1): void => {
    for (let i = 0; i < n; i++) {
      now += 1000 / 60;
      ctx.fns.hostTick();
    }
  };
  tick(8);
  const engine = () => ctx.run.engine!;
  const frame = () => {
    const last = presentation.filter((m) => m.type === "frame").at(-1);
    assert.ok(last && last.type === "frame");
    return last;
  };
  const menuCauses = () =>
    ctx.history.open.events.flatMap((e) =>
      e.cause.kind === "menu" ? [[e.cause.op, e.cause.x, e.cause.y]] : [],
    );
  return { ctx, control, send, tick, engine, frame, menuCauses };
}

test("frames publish the status row while a click there may press Esc for the menu", () => {
  const s = session();
  assert.equal(s.frame().pcMenuBarRow, 0);
  assert.equal(s.frame().menuAvailable, false, "the Amiga strip stays off on a PC game");
  s.send({ type: "key", code: 0x1b }); // what the host sends for a status-line click
  s.tick(2);
  assert.equal(s.frame().modal, "menu");
  assert.equal(s.frame().pcMenuBarRow, null, "the open menu takes clicks itself");
});

test("taps on the open PC menu drive the engine, record once per change and replay from history", () => {
  const s = session();
  s.ctx.run.recording.recording = {
    tape: new OperationRecorder(),
    events: [],
    printed: [],
    tainted: null,
  };
  s.send({ type: "key", code: 0x1b });
  s.tick(2);
  assert.equal(s.engine().modalKind, "menu");
  s.send({ type: "menu", op: "tap", x: 19, y: 3 }); // File: already open, no change
  s.send({ type: "menu", op: "tap", x: 59, y: 3 }); // Speed
  s.send({ type: "menu", op: "tap", x: 11, y: 19 }); // under Speed, Quit's spot is off the box
  assert.equal(s.engine().modalKind, null, "a tap off the pulldown closed the menu");
  s.tick(2);
  assert.equal(s.engine().vars[100], 0, "closing chose nothing");

  s.send({ type: "key", code: 0x1b });
  s.tick(2);
  // The menu reopens on the heading it closed on, Speed, like the original.
  s.send({ type: "menu", op: "tap", x: 19, y: 3 }); // File
  s.send({ type: "menu", op: "tap", x: 11, y: 27 }); // Quit
  assert.equal(s.engine().modalKind, null);
  s.tick(2);
  assert.equal(s.engine().vars[100], 5, "Quit's controller reached the logic");
  assert.deepEqual(
    s.menuCauses(),
    [
      ["tap", 59, 3],
      ["tap", 11, 19],
      ["tap", 19, 3],
      ["tap", 11, 27],
    ],
    "the tap that changed nothing is not recorded",
  );
  assert.deepEqual(
    s.ctx.run.recording.recording.tape.operations.filter((op) => op[0] === "menu"),
    [
      ["menu", ["tap", 59, 3, 0]],
      ["menu", ["tap", 11, 19, 0]],
      ["menu", ["tap", 19, 3, 0]],
      ["menu", ["tap", 11, 27, 0]],
    ],
  );
  s.send({ type: "pause", paused: true });
  const [segment] = collectSegments(s.control);
  assert.ok(segment);
  const outcome = replayHistorySegment(segment);
  assert.equal(outcome.error, null);
  assert.equal(outcome.diverged, null, "every sync mark held");
  assert.equal(outcome.ctx.run.engine!.vars[100], 5, "the replayed tap chose Quit");
});
