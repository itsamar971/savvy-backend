import ytDlp from 'yt-dlp-exec';
import * as path from 'path';
import * as os from 'os';
import { MediaResolver, MediaResolveResult } from '../mediaResolver';

export const ytDlpResolver: MediaResolver = {
  async resolve(url: string): Promise<MediaResolveResult> {
    const timestamp = Date.now();
    const outputPath = path.join(os.tmpdir(), `reel_${timestamp}.mp4`);

    // 1. Get metadata
    const metadata: any = await ytDlp(url, {
      dumpSingleJson: true,
      noWarnings: true,
      quiet: true,
    });

    const caption = metadata.description || metadata.title;
    const creatorHandle = metadata.uploader_id || metadata.uploader || metadata.channel;

    // 2. Download the media
    await ytDlp(url, {
      output: outputPath,
      noWarnings: true,
      quiet: true,
    });

    return {
      mediaPath: outputPath,
      caption,
      creatorHandle,
    };
  },
};
