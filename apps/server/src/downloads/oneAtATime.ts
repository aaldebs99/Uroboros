import { ApiError } from "../api/errors.ts";

/**
 * Starts a download over with `start`; 409 while another of its owner's is getting the same video,
 * with their cookies or without (`downloads_one_active_video`).
 */
export async function startOnce<T>(start: () => Promise<T>): Promise<T> {
  try {
    return await start();
  } catch (err) {
    if ((err as { code?: string }).code !== "23505") throw err;
    throw new ApiError("conflict", "this video is already being downloaded");
  }
}
