import { pictureSizeProblem } from "@space/shared/coverPicture";

/** The picture a book file holds; throws for one no app should decode. */
export const withinCaps = (picture: Uint8Array | null): Uint8Array | null => {
  const problem = picture && pictureSizeProblem(picture);
  if (problem) throw new Error(problem);
  return picture;
};
