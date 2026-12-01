/** A response body, unless it runs past `max` bytes: then it stops reading and gives null. */
export async function readCapped(
  body: ReadableStream<Uint8Array>,
  max: number,
): Promise<Buffer | null> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.byteLength;
    if (size > max) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
