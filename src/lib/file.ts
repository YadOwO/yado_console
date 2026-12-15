/**
 * 读用户选的本地文件，用浏览器内置的 FileReader。
 */

/**
 * 把选的文件读成 data: 地址（data:<类型>;base64,<内容>）。
 *
 * @param file 选的文件
 * @throws Error 读不了这个文件
 */
export function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('读不了这个文件'));
    reader.readAsDataURL(file);
  });
}
