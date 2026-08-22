import * as fs from 'fs';
import * as path from 'path';
import axios from 'axios';
import FormData from 'form-data';
import { requireEnv } from '../config/env';
import { AppError } from '../middleware/errorHandler';

// ---------------------------------------------------------------------------
// Sarvam Saaras v3 STT client
// ---------------------------------------------------------------------------

/**
 * Normalized STT result — always a plain { transcript: string } regardless of
 * what Sarvam's actual response shape looks like. This shields the rest of the
 * pipeline from Sarvam API changes.
 */
export interface SttResult {
  transcript: string;
}

/**
 * Raw response shape from Sarvam Saaras v3 API.
 * Based on public Sarvam documentation as of 2025.
 * The API may include additional fields — we only extract what we need.
 *
 * NOTE: If Sarvam changes their response schema, update ONLY this interface
 * and the normalization logic in transcribe(). The rest of the pipeline is insulated.
 */
interface SarvamApiResponse {
  transcript?: string;
  // Sarvam may return language-specific or chunk-level transcripts
  // We take the top-level transcript for Phase 1
}

// Sarvam Saaras v3 API endpoint
const SARVAM_STT_ENDPOINT = 'https://api.sarvam.ai/speech-to-text';
const SARVAM_MODEL = 'saaras:v3';
// Note: Sarvam Saaras v3 requires WAV/FLAC input. The pipeline extracts WAV
// audio from the downloaded video via ffmpeg before calling this endpoint.

/**
 * Transcribes an audio/video file using Sarvam Saaras v3.
 *
 * Audio extraction:
 *   If the input file is a video (MP4, MKV, etc.), this function first
 *   extracts a WAV audio track using ffmpeg (via fluent-ffmpeg).
 *   The extracted WAV is written to /tmp and cleaned up after the API call.
 *
 *   REQUIREMENT: ffmpeg must be available in the runtime environment.
 *   - Local dev: install ffmpeg via `brew install ffmpeg` or `apt install ffmpeg`
 *   - Cloud Functions: bundle a static ffmpeg binary (see README "ffmpeg on Cloud Functions")
 *
 * @param mediaPath - Absolute path to the downloaded media file
 * @returns Normalized SttResult with plain transcript string
 *
 * @throws NotConfiguredError if SARVAM_API_KEY is not set
 * @throws AppError with code STT_FAILED on API errors
 */
export async function transcribe(mediaPath: string): Promise<SttResult> {
  // requireEnv acts as the activation gate — throws ConfigurationError if key is not set.
  // Set SARVAM_API_KEY in .env to enable this service (no further code changes needed).
  const apiKey = requireEnv('sarvamApiKey');

  // Extract WAV audio from the media file using ffmpeg, then call Sarvam API
  // TODO: Uncomment the extractAudioToWav call once ffmpeg is available in your runtime.
  // See README section "Sarvam AI Setup" for ffmpeg-static setup instructions.
  //
  // const audioPath = await extractAudioToWav(mediaPath);
  // const result = await callSarvamApi(audioPath, apiKey);
  // await cleanupFile(audioPath);
  // return result;

  // For now, pass mediaPath directly (assumes caller provides a WAV file).
  // Replace with the above block when ffmpeg is configured.
  return callSarvamApi(mediaPath, apiKey);
}

// ---------------------------------------------------------------------------
// ffmpeg audio extraction stub
// Uncomment and implement when SARVAM_API_KEY is wired in
// ---------------------------------------------------------------------------

/**
 * Extracts audio from a video file and writes a WAV file to /tmp.
 * Returns the path to the extracted WAV file.
 *
 * STUB — implement using fluent-ffmpeg when ready:
 *
 *   import ffmpeg from 'fluent-ffmpeg';
 *   export function extractAudioToWav(inputPath: string): Promise<string> {
 *     return new Promise((resolve, reject) => {
 *       const outputPath = path.join(os.tmpdir(), `audio_${Date.now()}.wav`);
 *       ffmpeg(inputPath)
 *         .outputOptions(['-vn', '-acodec pcm_s16le', '-ar 16000', '-ac 1'])
 *         .output(outputPath)
 *         .on('end', () => resolve(outputPath))
 *         .on('error', reject)
 *         .run();
 *     });
 *   }
 *
 * ffmpeg options explained:
 *   -vn           : no video (audio-only)
 *   -acodec pcm_s16le : WAV format (required by Sarvam)
 *   -ar 16000     : 16kHz sample rate (Sarvam recommended)
 *   -ac 1         : mono (reduces file size, Sarvam supports mono)
 */

// ---------------------------------------------------------------------------
// Internal helper: call the actual Sarvam STT API
// (to be moved out of the stub comment when implemented)
// ---------------------------------------------------------------------------

/**
 * Makes the HTTP call to Sarvam and normalizes the response.
 * Separated from transcribe() so it can be unit-tested independently.
 */
async function callSarvamApi(audioPath: string, apiKey: string): Promise<SttResult> {
  const fileBuffer = await fs.promises.readFile(audioPath);
  const filename = path.basename(audioPath);

  const form = new FormData();
  form.append('file', fileBuffer, { filename, contentType: 'audio/wav' });
  form.append('model', SARVAM_MODEL);
  // Optional: specify language hint for better Hinglish accuracy
  // form.append('language_code', 'hi-IN');

  const response = await axios.post<SarvamApiResponse>(SARVAM_STT_ENDPOINT, form, {
    headers: {
      'api-subscription-key': apiKey,
      ...form.getHeaders(),
    },
    timeout: 120_000, // 2-minute timeout for long videos
  });

  const raw = response.data;
  const transcript = raw.transcript?.trim() ?? '';

  if (!transcript) {
    throw new AppError(502, 'STT_EMPTY_TRANSCRIPT', 'Sarvam returned an empty transcript.');
  }

  return { transcript };
}
