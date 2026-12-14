// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bindCreationTextArea, renderCreationTextArea } from "../components/creation-text-area";

const css = readFileSync(resolve(import.meta.dirname, "../styles/textbook-creation.css"), "utf8");

let dispose;
afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.replaceChildren();
});

function mount(value = "") {
  document.body.innerHTML = `<section class="creation-lookup" data-has-value="false">
    <button type="button" data-action="creation/clear">Clear</button>
    <div class="creation-term">${renderCreationTextArea(value)}</div>
  </section>`;
  const root = document.querySelector(".creation-lookup");
  const callbacks = {
    onInput: vi.fn(),
    onClear: vi.fn(),
    onSubmit: vi.fn(),
  };
  dispose = bindCreationTextArea(root, { value, ...callbacks });
  return {
    root,
    input: root.querySelector(".creation-input-field"),
    submit: root.querySelector('[data-action="creation/submit-topic"]'),
    clear: root.querySelector('[data-action="creation/clear"]'),
    ...callbacks,
  };
}

describe("creation text area", () => {
  it("clears inline height when empty, auto-sizes from scrollHeight when filled, and never collapses to 0px", () => {
    const { root, input, submit, clear, onInput, onClear } = mount("");
    expect(root.dataset.hasValue).toBe("false");
    expect(submit.disabled).toBe(true);
    expect(input.style.height).toBe("");

    // Simulate unmeasured DOM (scrollHeight === 0): stays auto instead of 0px.
    input.value = "g";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(root.dataset.hasValue).toBe("true");
    expect(submit.disabled).toBe(false);
    expect(input.style.height).toBe("auto");
    expect(onInput).toHaveBeenCalledWith("g");

    // Simulate laid-out browser height (1 line = 48px line-height + 8px vertical padding).
    Object.defineProperty(input, "scrollHeight", { configurable: true, get: () => 56 });
    input.value = "going jogging";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(input.style.height).toBe("56px");

    clear.click();
    expect(input.value).toBe("");
    expect(root.dataset.hasValue).toBe("false");
    expect(submit.disabled).toBe(true);
    expect(input.style.height).toBe("");
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it("submits on Enter without Shift and preserves newlines on Shift+Enter", () => {
    const { input, onSubmit } = mount("buying groceries");
    const shiftEnter = new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, cancelable: true });
    input.dispatchEvent(shiftEnter);
    expect(shiftEnter.defaultPrevented).toBe(false);
    expect(onSubmit).not.toHaveBeenCalled();

    const enter = new KeyboardEvent("keydown", { key: "Enter", cancelable: true });
    input.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(onSubmit).toHaveBeenCalledWith("buying groceries");
  });

  it("gives the seed textarea generous entry line-height and bottom padding so descenders do not clip", () => {
    const sharedRule = css.match(/\.creation-input-field,\s*\.creation-term-text\s*\{[^}]+\}/)?.[0] ?? "";
    const fieldRule = css.match(/\.creation-input-field\s*\{[^}]+\}/)?.[0] ?? "";
    const emptyRule = css.match(/\.creation-lookup\[data-has-value="false"\]\s*\.creation-input-field\s*\{[^}]+\}/)?.[0] ?? "";
    expect(sharedRule).toContain("line-height: var(--line-height-entry);");
    expect(fieldRule).toContain("box-sizing: border-box;");
    expect(fieldRule).toMatch(/padding:\s*2px 0 6px;/);
    expect(emptyRule).toContain("min-height: 104px;");
  });
});
