import { describe, expect, it } from "vitest";
import { clampMoment, formatTimestamp, reviewCommentSchema, reviewTokenSchema } from "./review";

const token = "a".repeat(48);
describe("review links", () => {
  it("accepts only 48-character hex codes", () => {
    expect(reviewTokenSchema.safeParse(token).success).toBe(true);
    expect(reviewTokenSchema.safeParse("abc").success).toBe(false);
    expect(reviewTokenSchema.safeParse("Z".repeat(48)).success).toBe(false);
  });
  it("requires a name and comment within limits", () => {
    expect(reviewCommentSchema.safeParse({ token, name: " ", at: 1, body: "Hi" }).success).toBe(false);
    expect(reviewCommentSchema.safeParse({ token, name: "Ana", at: 1, body: "x".repeat(1001) }).success).toBe(false);
    expect(reviewCommentSchema.safeParse({ token, name: "Ana", at: -1, body: "Hi" }).success).toBe(false);
    expect(reviewCommentSchema.parse({ token, name: " Ana ", at: 3, body: " Louder " })).toMatchObject({ name: "Ana", body: "Louder" });
  });
  it("formats and clamps moments", () => {
    expect(formatTimestamp(75.4)).toBe("1:15");
    expect(formatTimestamp(3725)).toBe("1:02:05");
    expect(clampMoment(12.345, 10)).toBe(10);
    expect(clampMoment(-2, 10)).toBe(0);
    expect(clampMoment(4.567, 10)).toBe(4.57);
  });
});
