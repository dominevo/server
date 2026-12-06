import { describe, expect, it } from "vitest";
import { descendantsOf, parsePsTable } from "../builder-process.js";

describe("process tree", () => {
  const table = parsePsTable(
    " 1 0\n 10 1\n 11 10\n 12 11\n 13 10\n 99 1\n garbage\n",
  );

  it("parses pid and ppid rows and skips noise", () => {
    expect(table.get(11)).toBe(10);
    expect(table.size).toBe(6);
  });

  it("lists every descendant of the builder, deepest first, and nothing else", () => {
    const order = descendantsOf(10, table);
    expect([...order].sort((a, b) => a - b)).toEqual([11, 12, 13]);
    expect(order.indexOf(12)).toBeLessThan(order.indexOf(11));
    expect(order).not.toContain(99);
    expect(order).not.toContain(10);
  });
});
