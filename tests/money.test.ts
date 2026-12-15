import { describe, expect, it } from "vitest";
import { convertMinor, fromMinor, toMinor } from "@/lib/money";

describe("money", () => {
  it("round-trips decimal strings", () => {
    expect(toMinor("12.34", "USD")).toBe(1234n);
    expect(toMinor("1", "USDC")).toBe(1_000_000n);
    expect(fromMinor(1234n, "USD")).toBe("12.34");
    expect(fromMinor(1_500_000n, "USDC")).toBe("1.500000");
  });

  it("rejects too many decimals", () => {
    expect(() => toMinor("1.001", "USD")).toThrow();
  });

  it("converts across different decimal places", () => {
    // 10.00 USD -> USDC at 1.0
    expect(convertMinor(1000n, "USD", "USDC", 100_000_000n)).toBe(10_000_000n);
    // 10 USDC -> AED at 3.6725
    expect(convertMinor(10_000_000n, "USDC", "AED", 367_250_000n)).toBe(3672n);
  });
});
