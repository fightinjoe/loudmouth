// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { wireContentGestures } from "../panes/content-pane-gestures";

let rootEl;
let handleEl;
let reorderHandleEl;
let gestures;
let ui;
const row = (key, tray) => `<div class="card-row-wrapper" data-entry-key="${key}">${tray ? '<div class="card-row-tray"><button class="card-star"></button></div>' : ""}<div class="card-row">${key}</div></div>`;
beforeEach(() => {
  rootEl = document.createElement("div");
  rootEl.innerHTML = `<div class="card-stack" data-reorder-region="thingsToSay:group-1">${row("one", true)}${row("two", true)}</div>`
    + `<div class="card-stack" data-reorder-region="thingsToSay:group-2">${row("three", false)}${row("four", false)}</div>`;
  handleEl = document.createElement("div");
  reorderHandleEl = document.createElement("div");
  document.body.append(rootEl, handleEl, reorderHandleEl);
  ui = { get: () => ({ exposed: "foreground" }), transition: vi.fn() };
});
afterEach(() => {
  gestures?.dispose();
  vi.restoreAllMocks();
  rootEl.remove();
  handleEl.remove();
  reorderHandleEl.remove();
});

function touch(element, type, x, y) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const point = { item: () => ({ clientX: x, clientY: y }) };
  Object.defineProperties(event, { touches: { value: point }, changedTouches: { value: point } });
  element.dispatchEvent(event);
}

const wrapper = (key) => rootEl.querySelector(`.card-row-wrapper[data-entry-key="${key}"]`);

/** Stacks every row 40px tall; the drag ghost reports the top it was moved to. */
function layOutRows() {
  const rows = [...rootEl.querySelectorAll(".card-row-wrapper")];
  rows.forEach((element, index) => {
    element.getBoundingClientRect = () => ({ top: index * 40, bottom: index * 40 + 40, height: 40, left: 0, right: 200, width: 200 });
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function () {
    const top = this.classList.contains("card-row-reorder-ghost") ? parseFloat(this.style.top) : 0;
    return { top, bottom: top + 40, height: 40, left: 0, right: 200, width: 200 };
  });
  return rows;
}

it("cancels a live reorder, restoring its placeholder without persisting", () => {
  gestures = wireContentGestures({ rootEl, handleEl, reorderHandleEl, ui, isEdit: () => true });
  const rows = layOutRows();
  touch(reorderHandleEl, "touchstart", 5, 10);
  touch(reorderHandleEl, "touchmove", 5, 100);
  expect(document.querySelector(".card-row-reorder-ghost")).not.toBeNull();
  expect(rows[0].classList.contains("card-row-reorder-placeholder")).toBe(true);
  expect(rows[0].previousElementSibling).toBe(rows[1]);
  gestures.dispose();
  expect(document.querySelector(".card-row-reorder-ghost")).toBeNull();
  expect(rootEl.querySelector(".card-row-reorder-placeholder")).toBeNull();
  expect(rootEl.querySelector(".card-stack--reordering")).toBeNull();
  expect(rootEl.querySelector("[data-dragging]")).toBeNull();
  expect([...rootEl.querySelectorAll(".card-row-wrapper")]).toEqual(rows);
  expect(ui.transition).not.toHaveBeenCalled();
});

it("commits a drag as the new order of the touched row's own section only", () => {
  gestures = wireContentGestures({ rootEl, handleEl, reorderHandleEl, ui, isEdit: () => true });
  layOutRows();
  touch(reorderHandleEl, "touchstart", 5, 90);
  touch(reorderHandleEl, "touchmove", 5, 140);
  touch(reorderHandleEl, "touchend", 5, 140);
  expect(ui.transition).toHaveBeenCalledTimes(1);
  expect(ui.transition).toHaveBeenCalledWith("content/reorder", { pageOrder: ["four", "three"] });
  expect([...rootEl.querySelectorAll(".card-row-wrapper")].map((element) => element.dataset.entryKey))
    .toEqual(["one", "two", "four", "three"]);
  expect(document.querySelector(".card-row-reorder-ghost")).toBeNull();
});

it("ignores reorder drags outside edit mode", () => {
  gestures = wireContentGestures({ rootEl, handleEl, reorderHandleEl, ui, isEdit: () => false });
  layOutRows();
  touch(reorderHandleEl, "touchstart", 5, 10);
  touch(reorderHandleEl, "touchmove", 5, 100);
  touch(reorderHandleEl, "touchend", 5, 100);
  expect(document.querySelector(".card-row-reorder-ghost")).toBeNull();
  expect(ui.transition).not.toHaveBeenCalled();
});

it("reveals the star tray on a left swipe only for rows that have one, one row at a time", () => {
  gestures = wireContentGestures({ rootEl, handleEl, reorderHandleEl, ui, isEdit: () => false });
  const swipe = (key, dx, dy = 2) => {
    const target = wrapper(key).querySelector(".card-row");
    touch(target, "touchstart", 150, 10);
    touch(target, "touchmove", 150 + dx, 10 + dy);
    touch(target, "touchend", 150 + dx, 10 + dy);
  };
  const swiped = () => [...rootEl.querySelectorAll(".card-row-wrapper--swiped")].map((element) => element.dataset.entryKey);

  swipe("one", -20);
  expect(swiped()).toEqual([]);
  swipe("one", -60);
  expect(swiped()).toEqual(["one"]);
  swipe("three", -60);
  expect(swiped()).toEqual(["one"]);
  swipe("two", -5, 60);
  expect(swiped()).toEqual(["one"]);
  swipe("two", -60);
  expect(swiped()).toEqual(["two"]);
  gestures.resetReveal();
  expect(swiped()).toEqual([]);
});

it("clears a live shell drag, row drag and open tray on dispose", () => {
  gestures = wireContentGestures({ rootEl, handleEl, reorderHandleEl, ui, isEdit: () => false });
  const two = wrapper("two").querySelector(".card-row");
  touch(two, "touchstart", 150, 10);
  touch(two, "touchmove", 90, 10);
  touch(two, "touchend", 90, 10);
  const one = wrapper("one").querySelector(".card-row");
  touch(one, "touchstart", 150, 10);
  touch(one, "touchmove", 120, 10);
  expect(one.hasAttribute("data-dragging")).toBe(true);
  expect(one.style.transform).toBe("translateX(-30px)");
  touch(handleEl, "touchstart", 0, 0);
  touch(handleEl, "touchmove", 50, 0);
  expect(rootEl.hasAttribute("data-dragging")).toBe(true);

  gestures.dispose();
  expect(wrapper("two").classList.contains("card-row-wrapper--swiped")).toBe(false);
  expect(one.hasAttribute("data-dragging")).toBe(false);
  expect(one.style.transform).toBe("");
  expect(rootEl.hasAttribute("data-dragging")).toBe(false);
  expect(rootEl.style.transform).toBe("");
  expect(ui.transition).not.toHaveBeenCalled();
});
