/**
 * 公告的视频和静态图：一次选好全部文件，按文件名认是哪种语言、哪种外观。
 *
 * 文件名是「语言-外观.扩展名」，如 zh-Hans-light.mp4、zh-Hans-light.png、en-dark.mp4。
 */
import type { ProductCode, ServerId } from '../../lib/config';
import { uploadMedia, type Appearance, type IClip, type IContent, type Language } from './api';

/** 一种语言、一种外观要传的两个文件 */
export interface IClipFiles {
  language: Language;
  appearance: Appearance;
  video?: File;
  image?: File;
}

/** 文件名规则 */
const NAME = /^(zh-Hans|zh-Hant|en)-(light|dark)\.(mp4|png|jpe?g)$/;

/** 视频和图片的大小上限（字节），和 yado_hub 一致 */
const MAX_BYTES = { video: 2 * 1024 * 1024, image: 500 * 1024 };

/** 语言从文件名里认，正则已限定取值 */
function parseLanguage(value: string | undefined): Language {
  return value === 'en' || value === 'zh-Hant' ? value : 'zh-Hans';
}

/** 把选的文件分好组，并说明哪里不对；problem 为 null 时可以发 */
export function groupClips(files: readonly File[]): { clips: IClipFiles[]; problem: string | null } {
  const groups = new Map<string, IClipFiles>();
  for (const file of files) {
    const match = NAME.exec(file.name);
    if (match === null) {
      return { clips: [], problem: `认不出「${file.name}」，文件名要像 zh-Hans-light.mp4` };
    }
    const kind = match[3] === 'mp4' ? 'video' : 'image';
    if (file.size > MAX_BYTES[kind]) {
      return { clips: [], problem: `「${file.name}」太大，视频最多 2 MB，图片最多 500 KB` };
    }
    const key = `${match[1]}-${match[2]}`;
    const group = groups.get(key) ?? { language: parseLanguage(match[1]), appearance: match[2] === 'dark' ? 'dark' : 'light' };
    group[kind] = file;
    groups.set(key, group);
  }
  const clips = [...groups.values()];
  for (const clip of clips) {
    const name = `${clip.language}-${clip.appearance}`;
    if (clip.video === undefined || clip.image === undefined) {
      return { clips, problem: `${name} 缺${clip.video === undefined ? '视频' : '静态图'}` };
    }
    if (clip.appearance === 'dark' && !groups.has(`${clip.language}-light`)) {
      return { clips, problem: `${name} 有深色，还缺浅色` };
    }
  }
  return { clips, problem: null };
}

/** 传到一台服务器，返回发布请求里的 media；没有文件时为 null */
export async function uploadClips(server: ServerId, product: ProductCode, clips: readonly IClipFiles[]): Promise<IContent['media']> {
  const uploaded = await Promise.all(
    clips.map(async ({ language, appearance, video, image }) => {
      if (video === undefined || image === undefined) {
        throw new Error('视频和静态图要成对');
      }
      const [videoUrl, imageUrl] = await Promise.all([uploadMedia(server, product, video), uploadMedia(server, product, image)]);
      const clip: IClip = { videoUrl, imageUrl };
      return { language, appearance, clip };
    }),
  );
  const media: NonNullable<IContent['media']> = {};
  for (const { language, clip } of uploaded.filter((item) => item.appearance === 'light')) {
    const dark = uploaded.find((item) => item.language === language && item.appearance === 'dark');
    media[language] = { light: clip, dark: dark?.clip ?? null };
  }
  return uploaded.length === 0 ? null : media;
}
