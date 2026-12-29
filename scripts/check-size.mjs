/**
 * 构建后检查产物体积，超出预算即失败，防止管理端越做越重。
 *
 * 按 gzip 后的大小计算，与浏览器实际下载量一致。管理端不拆包，assets 里的 JS / CSS 就是首屏全部代码。
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

/**
 * 体积预算（字节，gzip 后）。
 * JS 2026-11-09 经维护者同意从 60 KB 放宽到 80 KB：加完「采纳并开工」只剩 3 字节，再做小功能就会超。
 * 每个小功能大约 0.2～1 KB；80 KB 够做几十个，但不小心引进一个大库（常见 10～50 KB）时仍会拦住。
 * JS 2026-12-17 经维护者同意放宽到 90 KB：订阅图标加侧栏角标、自动派 agent 开关、「没找到」里用户说不对的名字后到 80.6 KB。
 * JS 2026-12-23 经维护者同意放宽到 100 KB：加「公告」页（发布、预览、谁看了）。
 * JS 2026-12-26 经维护者同意放宽到 110 KB：AI 模型页能改截图记账每次扣几点后到 100.3 KB。
 * JS 2026-12-29 经维护者同意放宽到 120 KB：加「截图识别」页、AI 模型能点选后只剩 48 字节。
 * CSS 2026-12-29 经维护者同意从 8 KB 放宽到 10 KB：公告详情加弹窗预览后刚好用满。
 */
const BUDGET = { js: 120 * 1024, css: 10 * 1024 };

/** 构建产物目录 */
const ASSETS_DIR = 'dist/assets';

const totals = { js: 0, css: 0 };
for (const name of readdirSync(ASSETS_DIR).sort()) {
  const kind = name.endsWith('.js') ? 'js' : name.endsWith('.css') ? 'css' : null;
  if (kind === null) {
    continue;
  }
  const size = gzipSync(readFileSync(join(ASSETS_DIR, name)), { level: 9 }).length;
  totals[kind] += size;
  console.log(`  ${name.padEnd(32)} ${(size / 1024).toFixed(1).padStart(6)} KB gzip`);
}

let isOverBudget = false;
for (const kind of /** @type {const} */ (['js', 'css'])) {
  const line = `${kind.toUpperCase()} 合计 ${(totals[kind] / 1024).toFixed(1)} KB / 预算 ${BUDGET[kind] / 1024} KB`;
  if (totals[kind] > BUDGET[kind]) {
    isOverBudget = true;
    console.error(`✗ ${line}`);
  } else {
    console.log(`✓ ${line}`);
  }
}

if (isOverBudget) {
  console.error('产物超出体积预算：先确认新增依赖是否必要，确需放宽时修改 scripts/check-size.mjs 并说明原因。');
  process.exit(1);
}
