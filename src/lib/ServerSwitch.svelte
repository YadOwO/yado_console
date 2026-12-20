<script lang="ts">
  /**
   * 美国 / 广州服务器切换按钮；只配了一套服务器时不显示。
   */
  import type { Snippet } from 'svelte';

  import { HAS_SERVER_SWITCH, SERVERS, type ServerId } from './config';

  interface IProps {
    /** 当前服务器 */
    server: ServerId;
    /** 点了某套服务器 */
    onSelect: (id: ServerId) => void;
    /** 按钮名字后面的角标，可选 */
    badge?: Snippet<[ServerId]>;
  }

  const { server, onSelect, badge }: IProps = $props();
</script>

{#if HAS_SERVER_SWITCH}
  <div class="segmented" role="group" aria-label="服务器">
    {#each SERVERS as option (option.id)}
      <button type="button" aria-pressed={server === option.id} onclick={() => onSelect(option.id)}>
        {option.name}{@render badge?.(option.id)}
      </button>
    {/each}
  </div>
{/if}
