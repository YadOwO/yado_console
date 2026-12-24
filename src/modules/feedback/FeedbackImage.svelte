<script lang="ts">
  /**
   * 反馈里的一张图片：带登录凭证取回来再显示，点开在新标签页看原图。
   *
   * 尺寸后端先给了，占好位置，图片取回来时对话不会跳动。
   */
  import type { ServerId } from '../../lib/config';
  import { errorMessage } from '../../lib/http';
  import { fetchImage, type IFeedbackImage } from './api';

  const { server, image }: { server: ServerId; image: IFeedbackImage } = $props();

  let url = $state<string | null>(null);
  let loadError = $state<string | null>(null);
  /** 点重试时加一，重新取一次 */
  let attempt = $state(0);

  // 后台每 15 秒刷新会换掉 image 对象，只认 ID，避免重复下载
  const imageId = $derived(image.id);
  const isExpired = $derived(image.isExpired);

  $effect(() => {
    void attempt;
    if (isExpired) {
      return;
    }
    let isStale = false;
    let created: string | null = null;
    loadError = null;
    fetchImage(server, imageId).then(
      (blob) => {
        if (!isStale) {
          created = URL.createObjectURL(blob);
          url = created;
        }
      },
      (error: unknown) => {
        if (!isStale) {
          loadError = errorMessage(error);
        }
      },
    );
    return () => {
      isStale = true;
      url = null;
      if (created !== null) {
        URL.revokeObjectURL(created);
      }
    };
  });
</script>

<div class="image" style:aspect-ratio="{image.width} / {image.height}">
  {#if isExpired}
    <span class="muted">图片已过期</span>
  {:else if url !== null}
    <a href={url} target="_blank" rel="noopener" title="看原图（{image.width} × {image.height}）">
      <img src={url} alt="用户发来的图片" />
    </a>
  {:else if loadError !== null}
    <button class="btn" type="button" title={loadError} onclick={() => (attempt += 1)}>重试</button>
  {:else}
    <span class="muted">加载中…</span>
  {/if}
</div>

<style>
  .image {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 180px;
    min-height: 60px;
    max-height: 320px;
    overflow: hidden;
    border: 1px solid var(--line);
    border-radius: 14px;
    background: var(--surface-sunken);
    font-size: 12px;
  }

  a {
    align-self: flex-start;
    width: 100%;
  }

  img {
    display: block;
    width: 100%;
  }
</style>
