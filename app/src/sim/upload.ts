// 3D 파일(보기 전용본) 올리기: gzip 압축 → 750KB 조각 → 조각마다 base64 로 POST …/viewer/part → 마지막에 POST …/viewer 로 한 커밋.
// 큰 파일을 한 번에 보내면 무료 요금제 서버 CPU 한도로 503 이 나서 바꿈(2026-12-08). 형식은 shared/simloader.ts
// (2026-12-30) 올리는 것은 변환기가 만든 꾸러미(pack, 바이트). title = 로더 첫 화면 제목
import { request, type ApiResult } from '../api';
import { MAX_PARTS, PART_BYTES } from '../../shared/simloader';
import { SIM_MAX } from '../../shared/sim';

export async function gzipText(data: string | Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function toB64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface ViewerSaved {
  path: string;
  size: number;
  raw: number;
  parts: number;
}

/** progress(단계 문구) 로 진행 상황을 알린다. 실패하면 단계·이유가 든 한국어 문구 */
export async function uploadViewer(lang: string, slug: string, pack: Uint8Array, title: string, progress: (t: string) => void): Promise<ApiResult<ViewerSaved>> {
  const raw = pack.length;
  if (raw > SIM_MAX) return { ok: false, status: 413, error: `[압축 단계] 3D 파일이 25MB 를 넘습니다(${(raw / 1048576).toFixed(1)}MB).` };
  if (typeof CompressionStream === 'undefined') return { ok: false, status: 0, error: '[압축 단계] 이 브라우저는 압축 기능(CompressionStream)을 지원하지 않습니다. 최신 크롬·엣지로 열어 주세요.' };
  progress('압축 중…');
  let gz: Uint8Array;
  try {
    gz = await gzipText(pack);
  } catch (e) {
    return { ok: false, status: 0, error: `[압축 단계] 압축하지 못했습니다: ${e instanceof Error ? e.message : e}` };
  }
  const n = Math.ceil(gz.length / PART_BYTES);
  if (n > MAX_PARTS) return { ok: false, status: 413, error: `[압축 단계] 압축본이 너무 큽니다(${(gz.length / 1048576).toFixed(1)}MB).` };
  const parts: { sha: string; size: number }[] = [];
  for (let i = 0; i < n; i++) {
    const body = new Blob([toB64(gz.subarray(i * PART_BYTES, (i + 1) * PART_BYTES))], { type: 'text/plain' });
    let r: ApiResult<{ sha: string; size: number }> | null = null;
    for (let t = 0; t < 4; t++) {
      progress(`올리는 중… 조각 ${i + 1}/${n}${t ? ` (다시 시도 ${t})` : ''}`);
      r = await request<{ sha: string; size: number }>('POST', `/api/sim/${lang}/${slug}/viewer/part?i=${i}`, body);
      if (r.ok || (r.status !== 0 && r.status < 500)) break;
      await wait(1500 * (t + 1));
    }
    if (!r?.ok || !r.data) return { ok: false, status: r?.status ?? 0, error: `[조각 올리기 단계] 조각 ${i + 1}/${n} 을 올리지 못했습니다: ${r?.error ?? '응답 없음'}` };
    parts.push({ sha: r.data.sha, size: r.data.size });
  }
  progress('저장소에 저장 중…');
  let r: ApiResult<ViewerSaved> | null = null;
  for (let t = 0; t < 3; t++) {
    r = await request<ViewerSaved>('POST', `/api/sim/${lang}/${slug}/viewer`, { parts, size: gz.length, raw, title });
    if (r.ok || (r.status !== 0 && r.status < 500)) break;
    await wait(2000 * (t + 1));
  }
  if (r && !r.ok) r.error = `[저장 단계] ${r.error?.replace(/^\[저장\]\s*/, '') ?? '저장하지 못했습니다.'}`;
  return r!;
}
