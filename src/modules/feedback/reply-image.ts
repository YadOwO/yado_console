/**
 * 回复用户时附的图片：在浏览器里先压缩成 JPEG 再上传，和 App 端的做法一致。
 *
 * 重新编码后不带拍摄地点等附加信息；透明的地方补成白底。
 */

/** 一条回复最多几张，与后端一致 */
export const IMAGES_MAX_COUNT = 4;

/** 选的文件最大多少（压缩前） */
const MAX_FILE_BYTES = 50 * 1024 * 1024;

/** 压缩后短边最长多少像素：截图上的小字还看得清 */
const MAX_SHORT_SIDE_PX = 1080;

/** 压缩后的长边上限：再长浏览器可能画不出来 */
const MAX_LONG_SIDE_PX = 16_000;

/** 压缩后最大多少；后端上限是 1 MiB，留一点余量 */
const MAX_UPLOAD_BYTES = 1000 * 1024;

/** 依次尝试的 JPEG 质量，前一档放得下就不再降 */
const QUALITIES = [0.85, 0.7, 0.55];

/** 质量降到底还放不下时，每次把边长缩到多少 */
const SHRINK_RATIO = 0.75;

/** 一张等着发出去的图片 */
export interface IReplyImage {
  /** 图片 ID；重试时沿用，后端据此去重 */
  id: string;
  /** 压缩好的 JPEG */
  file: File;
  /** 预览用的 blob: 地址，不用时要释放 */
  previewUrl: string;
  /** 已经传到后端，重试时不用再传 */
  isUploaded: boolean;
}

/** 按给定大小把图画到白底上 */
function draw(source: ImageBitmap, scale: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(Math.round(source.width * scale), 1);
  canvas.height = Math.max(Math.round(source.height * scale), 1);
  const context = canvas.getContext('2d');
  if (context === null) {
    throw new Error('浏览器画不了图');
  }
  context.imageSmoothingQuality = 'high';
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** 把画布导出成 JPEG */
function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob === null ? reject(new Error('图片压缩失败')) : resolve(blob)),
      'image/jpeg',
      quality,
    );
  });
}

/** 压缩到放得下为止：先降质量，再缩边长 */
async function compress(source: ImageBitmap): Promise<Blob> {
  const shortSide = Math.min(source.width, source.height);
  const longSide = Math.max(source.width, source.height);
  let scale = Math.min(1, MAX_SHORT_SIDE_PX / shortSide, MAX_LONG_SIDE_PX / longSide);
  for (;;) {
    const canvas = draw(source, scale);
    for (const quality of QUALITIES) {
      const blob = await toJpeg(canvas, quality);
      if (blob.size <= MAX_UPLOAD_BYTES) {
        return blob;
      }
    }
    scale *= SHRINK_RATIO;
  }
}

/**
 * 把选的文件整理成能上传的图片。
 *
 * @param file 选的、粘贴的或拖进来的文件
 * @throws Error 文件太大，或不是浏览器能打开的图片
 */
export async function prepareReplyImage(file: File): Promise<IReplyImage> {
  if (file.size > MAX_FILE_BYTES) {
    throw new Error('图片不能超过 50 MB');
  }
  let source: ImageBitmap;
  try {
    source = await createImageBitmap(file);
  } catch {
    throw new Error(`「${file.name}」不是能打开的图片`);
  }
  try {
    const blob = await compress(source);
    const jpeg = new File([blob], 'image.jpg', { type: 'image/jpeg' });
    return { id: crypto.randomUUID(), file: jpeg, previewUrl: URL.createObjectURL(jpeg), isUploaded: false };
  } finally {
    source.close();
  }
}
