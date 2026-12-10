import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { reviewCommentSchema, reviewTokenSchema } from "./review";

/** Public: anyone with the secret review code can watch that one video and read its comments. */
export const getReview = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ token: reviewTokenSchema }).parse(d))
  .handler(async ({ data }) => {
    const { loadReview } = await import("./review.server");
    return loadReview(data.token);
  });

/** Public: adds a timestamped comment to an active review link. Reviewers get no editing access. */
export const postReviewComment = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => reviewCommentSchema.parse(d))
  .handler(async ({ data }) => {
    const { addComment } = await import("./review.server");
    return addComment(data);
  });
