import koffi from 'koffi';
import { paths } from './paths';
export type Region = { start: number; end: number };
export interface Detector { push(pcm: Buffer): { active: number | null; regions: Region[] }; close(): void }
export class SileroVad implements Detector {
  private lib = koffi.load(paths.library);
  private f = {
    version: this.lib.func('int speech_api_version_major()'),
    error: this.lib.func('const char *speech_last_error()'),
    params: this.lib.func('int speech_load_params_new(_Out_ void **params)'),
    device: this.lib.func('int speech_load_params_set_device(void *params, const char *device)'),
    threads: this.lib.func('int speech_load_params_set_threads(void *params, int threads)'),
    freeParams: this.lib.func('void speech_load_params_free(void *params)'),
    model: this.lib.func('int speech_model_load(const char *path, void *params, _Out_ void **model)'),
    freeModel: this.lib.func('void speech_model_free(void *model)'),
    request: this.lib.func('int speech_request_new(void *model, _Out_ void **request)'),
    freeRequest: this.lib.func('void speech_request_free(void *request)'),
    option: this.lib.func('int speech_option_from_name(const char *name, _Out_ int *option)'),
    setInt: this.lib.func('int speech_request_set_int(void *request, int option, int64_t value)'),
    setFloat: this.lib.func('int speech_request_set_float(void *request, int option, double value)'),
    start: this.lib.func('int speech_detection_start(void *request, int rate, _Out_ void **detection)'),
    push: this.lib.func('int speech_detection_push(void *detection, const float *samples, size_t count)'),
    speaking: this.lib.func('int speech_detection_speaking(void *detection, _Out_ double *start, _Out_ int *kept)'),
    count: this.lib.func('size_t speech_detection_region_count(void *detection)'),
    region: this.lib.func('int speech_detection_region(void *detection, size_t index, _Out_ double *start, _Out_ double *end)'),
    freeDetection: this.lib.func('void speech_detection_free(void *detection)'),
  };
  private model: unknown = null;
  private request: unknown = null;
  private detection: unknown = null;
  private given = 0;
  // 文中の短い間で切りにくくする無音待ち。280 msは合成音声で比較した値。
  constructor(minSilenceMs = 280) {
    if (this.f.version() !== 4) throw new Error('libspeech C API 4 required');
    const p = [null]; const m = [null]; const r = [null]; const d = [null];
    try {
      this.check(this.f.params(p));
      this.check(this.f.device(p[0], 'cpu'));
      this.check(this.f.threads(p[0], 1));
      this.check(this.f.model(paths.vad, p[0], m)); this.model = m[0];
      this.check(this.f.request(this.model, r)); this.request = r[0];
      const option = [0];
      this.check(this.f.option('min_silence_duration_ms', option));
      this.check(this.f.setInt(this.request, option[0], minSilenceMs));
      this.check(this.f.option('max_speech_duration_s', option));
      this.check(this.f.setFloat(this.request, option[0], 15));
      this.check(this.f.start(this.request, 16000, d)); this.detection = d[0];
    } catch (error) { this.close(); throw error; }
    finally { this.f.freeParams(p[0]); }
  }
  private check(status: number) { if (status < 0) throw new Error(String(this.f.error())); }
  push(pcm: Buffer) {
    // 受信PCM16を、VADが受け取る-1〜1の浮動小数点に正規化する。
    const samples = new Float32Array(pcm.length / 2);
    for (let i = 0; i < samples.length; i++) samples[i] = pcm.readInt16LE(i * 2) / 32768;
    this.check(this.f.push(this.detection, samples, samples.length));
    const start = [0]; const end = [0]; const kept = [0];
    const speaking: number = this.f.speaking(this.detection, start, kept);
    this.check(speaking);
    const active = speaking ? start[0] : null;
    const regions: Region[] = [];
    while (this.given < Number(this.f.count(this.detection))) {
      this.check(this.f.region(this.detection, this.given++, start, end));
      regions.push({ start: start[0], end: end[0] });
    }
    return { active, regions };
  }
  close() {
    this.f.freeDetection(this.detection); this.f.freeRequest(this.request); this.f.freeModel(this.model);
    this.detection = this.request = this.model = null;
  }
}
