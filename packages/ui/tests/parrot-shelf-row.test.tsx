// @vitest-environment jsdom
// @req PAR-HOME-01[parrot,parrot-web-player]
// A Home shelf too wide for the window scrolls sideways and drags with the mouse; the drag must not open the tile it
// started on, while a plain click and a keyboard press still do.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ParrotShelfRow } from "../src/parrot/screens";

const log = (msg: string, data?: unknown) => console.info(`[parrot-shelf-row.test] ${msg}`, data === undefined ? "" : JSON.stringify(data));

afterEach(cleanup);

// jsdom leaves pageX at 0 whatever the event was made with; the drag reads pageX.
const mouse = (type: "mouseDown" | "mouseMove", target: Element, pageX: number) => {
  const event = new MouseEvent(type.toLowerCase(), { bubbles: true, cancelable: true, button: 0 });
  Object.defineProperty(event, "pageX", { value: pageX });
  fireEvent(target, event);
};

const renderRow = (onOpen: (id: string) => void) =>
  render(
    <ParrotShelfRow testId="shelf">
      {["a", "b", "c"].map((id) => (
        <button key={id} type="button" data-testid={`tile-${id}`} onClick={() => onOpen(id)}>
          {id}
        </button>
      ))}
    </ParrotShelfRow>
  );

describe("[parrot] Home shelf row", () => {
  it("scrolls sideways instead of cutting its last tile off", () => {
    renderRow(() => undefined);
    const row = screen.getByTestId("shelf");
    log("classes", row.className);
    expect(row.className).toContain("overflow-x-auto");
    expect(row.className).toContain("grid-flow-col");
  });

  it("drags sideways from a tile, and the click ending the drag opens nothing", () => {
    const onOpen = vi.fn();
    renderRow(onOpen);
    const row = screen.getByTestId("shelf");
    row.scrollLeft = 100;
    const tile = screen.getByTestId("tile-b");
    mouse("mouseDown", tile, 200);
    mouse("mouseMove", row, 170);
    log("after drag", { scrollLeft: row.scrollLeft, dragging: row.dataset.dragging });
    expect(row.scrollLeft).toBe(160);
    expect(row.dataset.dragging).toBe("true");
    fireEvent.mouseUp(row);
    fireEvent.click(tile, { detail: 1 });
    expect(onOpen).not.toHaveBeenCalled();
    expect(row.dataset.dragging).toBeUndefined();
  });

  it("a press that barely moves is a click and opens the tile; so does the keyboard after a drag", () => {
    const onOpen = vi.fn();
    renderRow(onOpen);
    const row = screen.getByTestId("shelf");
    const tile = screen.getByTestId("tile-a");
    mouse("mouseDown", tile, 50);
    mouse("mouseMove", row, 53);
    fireEvent.mouseUp(row);
    fireEvent.click(tile, { detail: 1 });
    expect(onOpen).toHaveBeenCalledWith("a");

    mouse("mouseDown", tile, 50);
    mouse("mouseMove", row, 90);
    fireEvent.mouseUp(row);
    fireEvent.click(tile, { detail: 0 });
    log("opened", onOpen.mock.calls);
    expect(onOpen).toHaveBeenCalledTimes(2);
  });
});
