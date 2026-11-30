import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
// 起動ディレクトリによらず、同じモデルとネイティブライブラリを使う。
export const root = fileURLToPath(new URL('../../', import.meta.url));
export const paths = {
  binary: resolve(root, 'build/speech/speech'),
  library: resolve(root, process.platform === 'darwin' ? 'build/speech/libspeech.dylib' : 'build/speech/libspeech.so'),
  stt: resolve(root, 'models/Haas-616M-ja-v1.0-Q8_0.gguf'),
  tts: resolve(root, 'models/Irodori-TTS-866M-MF-v4.1-F16.gguf'),
  vad: resolve(root, 'models/silero-vad-309K-v6.2-F32.gguf'),
};
