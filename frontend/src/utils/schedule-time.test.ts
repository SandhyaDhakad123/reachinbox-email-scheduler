import { describe, expect, it } from "vitest";
import { toLocalDateTimeInput } from "./format";
import { getTomorrowSchedule } from "./schedule-time";

describe("getTomorrowSchedule", () => {
  it("uses the next local calendar day and the requested local hour", () => {
    const selected = new Date(2031, 0, 31, 9, 37, 45);
    const result = new Date(
      getTomorrowSchedule(toLocalDateTimeInput(selected), 10),
    );

    expect(result.getFullYear()).toBe(2031);
    expect(result.getMonth()).toBe(1);
    expect(result.getDate()).toBe(1);
    expect(result.getHours()).toBe(10);
    expect(result.getMinutes()).toBe(0);
  });
});
