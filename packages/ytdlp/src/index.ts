/**
 * @uroboros/ytdlp: the typed wrapper the workers use to run yt-dlp, ffprobe and the transcoder's
 * ffmpeg. Only workers import it (the api takes the pure flags allowlist and error kinds); the api
 * never spawns any of them.
 */
export type { SignIn, SiteLoginSecret, YtDlpOptions } from "./args.ts";
export { sweepRunCookies } from "./cookies.ts";
export {
  download,
  DEFAULT_OUTPUT_TEMPLATE,
  type DownloadedFile,
  type DownloadOptions,
  type DownloadResult,
} from "./download.ts";
export {
  cooldownHintMs,
  notFromStart,
  YTDLP_ERROR_KINDS,
  YtDlpError,
  type YtDlpErrorKind,
} from "./errors.ts";
export { ALLOWED_FLAGS, normalizeExtraArgs, RETIRED_FLAGS, withoutRetiredFlags } from "./flags.ts";
export { ffprobe, MediaInfo, MediaStream, type FfprobeOptions } from "./ffprobe.ts";
export { frameAt, grabFrame, type FrameOptions } from "./frame.ts";
export {
  AUDIO_PREROLL_SECONDS,
  sessionArgs,
  type EncodeSettings,
  type Pipeline,
  type RunPlan,
} from "./ffmpegArgs.ts";
export {
  chaptersMetadata,
  exportArgs,
  exportFilterGraph,
  progressSeconds,
  type ExportPlan,
} from "./exportArgs.ts";
export {
  audioEncoderFor,
  audioExportArgs,
  audioMuxerFor,
  coverFits,
  type AudioExportPlan,
} from "./exportAudioArgs.ts";
export { previewArgs, previewCopyArgs, type PreviewCopy, type PreviewPlan } from "./previewArgs.ts";
export {
  scrubSheetFile,
  gridPixelsArgs,
  scrubSheetsArgs,
  scrubStillFiles,
  scrubStillsArgs,
  type ScrubPlan,
} from "./scrubArgs.ts";
export { checkEncoder, type EncoderCheck, type EncoderCheckOptions } from "./encoderCheck.ts";
export { probeKeyframes, type KeyframeOptions } from "./keyframes.ts";
export { pull, type PullEnd, type PullOptions } from "./pull.ts";
export { streamReplay, type StreamReplay } from "./replay.ts";
export {
  pullFfmpegArgs,
  pullYtdlpArgs,
  type PullPlan,
  type StreamQuality,
  type StreamVideoCodec,
} from "./pullArgs.ts";
export {
  meaningfulLine,
  spawnStream,
  type StreamExit,
  type StreamOptions,
  type StreamProcess,
} from "./streamProcess.ts";
export {
  Chapter,
  Format,
  PlaylistEntry,
  PlaylistInfo,
  SponsorSegment,
  SubtitleTrack,
  Thumbnail,
  VideoInfo,
  parseInfo,
  type ProbeResult,
} from "./info.ts";
export { probe, type ProbeOptions } from "./probe.ts";
export { fetchInfoFile, type InfoFile, type InfoFileOptions } from "./infoFile.ts";
export {
  pickSubtitles,
  picksExpired,
  type SubtitleChoice,
  type SubtitlePick,
} from "./subtitlePicks.ts";
export {
  fetchSubtitleTracks,
  type FetchedTrack,
  type SubtitleTracks,
  type SubtitleTracksOptions,
} from "./subtitleTracks.ts";
export type { PickedSize, ProgressEvent, ProgressPhase, ProgressState } from "./progress.ts";
export { redactLine } from "./redact.ts";
