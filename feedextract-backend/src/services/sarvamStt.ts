import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import ffmpeg from 'fluent-ffmpeg';
import { SarvamAIClient } from 'sarvamai';
import { requireEnv } from '../config/env';
import { AppError } from '../middleware/errorHandler';

// ---------------------------------------------------------------------------
// Sarvam Saaras v3 STT client
// ---------------------------------------------------------------------------

export interface SttResult {
  transcript: string;
}

const SARVAM_MODEL = 'saaras:v3';

export async function transcribe(mediaPath: string): Promise<SttResult> {
  const apiKey = requireEnv('sarvamApiKey');

  const audioPath = await extractAudioToWav(mediaPath);
  
  try {
    const result = await callSarvamApi(audioPath, apiKey);
    return result;
  } finally {
    // cleanup WAV file
    try {
      await fs.promises.unlink(audioPath);
    } catch {}
  }
}

export function extractAudioToWav(inputPath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const outputPath = path.join(os.tmpdir(), `audio_${Date.now()}.wav`);
    ffmpeg(inputPath)
      .outputOptions(['-vn', '-acodec pcm_s16le', '-ar 16000', '-ac 1'])
      .output(outputPath)
      .on('end', () => resolve(outputPath))
      .on('error', reject)
      .run();
  });
}

async function callSarvamApi(audioPath: string, apiKey: string): Promise<SttResult> {
  const client = new SarvamAIClient({
    apiSubscriptionKey: apiKey
  });

  const audioFile = fs.createReadStream(audioPath);

  try {
    // any cast because SDK typings might not match exact ReadStream depending on version
    const response: any = await client.speechToText.transcribe({
      file: audioFile as any, 
      model: SARVAM_MODEL,
      mode: "transcribe"
    });

    const transcript = response?.transcript?.trim() ?? '';

    if (!transcript) {
      throw new AppError(502, 'STT_EMPTY_TRANSCRIPT', 'Sarvam returned an empty transcript.');
    }

    return { transcript };
  } catch (error: any) {
    throw new AppError(502, 'STT_FAILED', error.message || 'Unknown STT error');
  }
}
