// Stands in for bin/embedder.ts in embedder.test.ts: answers words with their length, says what it
// was started with, and misbehaves when asked to.
const start = JSON.parse(process.argv[2]);
if (start.gpu) process.send({ gpuRefused: "no adapter" });
process.on("message", (ask) => {
  const words = ask.words ?? `pictures:${ask.which.length}`;
  if (words === "crash") process.exit(7);
  if (words === "hang") return;
  if (words === "fail") return process.send({ id: ask.id, error: "the model gave no vectors" });
  if (words === "secrets") {
    const told = Object.keys(process.env).filter((k) => /^UROBOROS_|^DATABASE_URL$/.test(k));
    return process.send({ id: ask.id, vectors: [Float32Array.from([told.length])] });
  }
  process.send({ id: ask.id, vectors: [Float32Array.from([words.length, process.pid])] });
});
process.on("disconnect", () => process.exit(0));
