/**
 * 上传图标前在浏览器里把图片整理好：画成 256px 的方形 PNG，服务端只收方形、边长 120 到 1024、不超过 256 KB 的 PNG/JPEG。
 *
 * 不是方形的（横长的 logo）按原比例缩进去、四周补白，不裁掉字；PNG 超过大小时改成白底 JPEG。
 */

/** 画出来的边长 */
const ICON_PX = 256;

/** 源图最短边至少多少：再小放大了会糊 */
const MIN_SOURCE_PX = 120;

/** 选的文件最大多少（整理前） */
const MAX_FILE_BYTES = 10 * 1024 * 1024;

/** 服务端收的 base64 最长多少个字符（256 KB 的 4/3） */
const MAX_BASE64_LENGTH = Math.ceil((256 * 1024) / 3) * 4;

/** 读成 data: 地址 */
function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('读不了这个文件'));
    reader.readAsDataURL(file);
  });
}

/** 加载成图片 */
function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('不是能打开的图片'));
    image.src = src;
  });
}

/** 新建一块方形画布 */
function squareCanvas(): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = ICON_PX;
  canvas.height = ICON_PX;
  const context = canvas.getContext('2d');
  if (context === null) {
    throw new Error('浏览器画不了图');
  }
  context.imageSmoothingQuality = 'high';
  return { canvas, context };
}

/**
 * 把选的图片整理成能上传的图标。
 *
 * @param file 选的图片
 * @returns 256px 方形图片的 data: 地址
 * @throws Error 文件太大、打不开或太小
 */
export async function toIconDataUrl(file: File): Promise<string> {
  if (file.size > MAX_FILE_BYTES) {
    throw new Error('图片文件太大，换一张 10 MB 以内的');
  }
  const image = await loadImage(await readAsDataUrl(file));
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  if (Math.min(width, height) < MIN_SOURCE_PX) {
    throw new Error(`图片太小（${width}×${height}），至少 ${MIN_SOURCE_PX}×${MIN_SOURCE_PX}`);
  }
  const { canvas, context } = squareCanvas();
  const isSquare = Math.abs(width - height) <= Math.max(1, Math.floor(Math.min(width, height) * 0.02));
  if (!isSquare) {
    context.fillStyle = '#FFFFFF';
    context.fillRect(0, 0, ICON_PX, ICON_PX);
  }
  const scale = ICON_PX / Math.max(width, height);
  const drawWidth = width * scale;
  const drawHeight = height * scale;
  context.drawImage(image, (ICON_PX - drawWidth) / 2, (ICON_PX - drawHeight) / 2, drawWidth, drawHeight);
  const png = canvas.toDataURL('image/png');
  if (png.length - 'data:image/png;base64,'.length <= MAX_BASE64_LENGTH) {
    return png;
  }
  // 照片一样的图 PNG 太大：铺白底改成 JPEG
  const flattened = squareCanvas();
  flattened.context.fillStyle = '#FFFFFF';
  flattened.context.fillRect(0, 0, ICON_PX, ICON_PX);
  flattened.context.drawImage(canvas, 0, 0);
  return flattened.canvas.toDataURL('image/jpeg', 0.9);
}
