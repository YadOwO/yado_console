<script lang="ts">
  /**
   * 反馈里的一张图片，点开在新标签页看原图。
   *
   * 尺寸后端先给了，占好位置，图片取回来时对话不会跳动。
   */
  import type { ServerId } from '../../lib/config';
  import RemoteImage from '../../lib/RemoteImage.svelte';
  import { fetchImage, type IFeedbackImage } from './api';

  const { server, image }: { server: ServerId; image: IFeedbackImage } = $props();
</script>

<div class="image" style:aspect-ratio="{image.width} / {image.height}">
  {#if image.isExpired}
    <span class="muted">图片已过期</span>
  {:else}
    <RemoteImage
      id={image.id}
      load={(id) => fetchImage(server, id)}
      alt="反馈图片"
      title="看原图（{image.width} × {image.height}）"
    />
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

  .image :global(a) {
    align-self: flex-start;
    width: 100%;
  }

  .image :global(img) {
    display: block;
    width: 100%;
  }
</style>
