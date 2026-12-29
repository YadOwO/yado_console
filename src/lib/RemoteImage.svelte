<script lang="ts">
  /**
   * 要登录才能看的图片：带登录凭证取回来再显示，点开在新标签页看原图；取不到时能重试。
   *
   * 外框（大小、边框）由用的地方定。
   */
  import { untrack } from 'svelte';

  import { errorMessage } from './http';

  interface IProps {
    /** 图片 ID；变了才重新取 */
    id: string;
    load: (id: string) => Promise<Blob>;
    alt: string;
    title?: string;
  }

  const { id, load, alt, title }: IProps = $props();

  // 列表定时刷新会换掉整个对象，只认 ID，避免重复下载
  const imageId = $derived(id);
  let url = $state<string | null>(null);
  let loadError = $state<string | null>(null);
  /** 点重试时加一，重新取一次 */
  let attempt = $state(0);

  $effect(() => {
    void attempt;
    const target = imageId;
    let isStale = false;
    let created: string | null = null;
    loadError = null;
    untrack(() => load(target)).then(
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

{#if url !== null}
  <a href={url} target="_blank" rel="noopener" {title}><img src={url} {alt} /></a>
{:else if loadError !== null}
  <button class="btn" type="button" title={loadError} onclick={() => (attempt += 1)}>重试</button>
{:else}
  <span class="muted">加载中…</span>
{/if}
