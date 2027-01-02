/**
 * The drawn-signature pad's grid: strokes of points on a 600x200 pad, at most 4,000 points. Kept apart from the Zod
 * schemas so the browser's pad can import it without bringing Zod along (Zod probes `new Function`, which the content
 * policy reports as `eval`). Import it in client code as `@rswim/contracts/signature-pad`.
 */
export const SIGNATURE_PAD = { width: 600, height: 200, maxPoints: 4000 } as const;
