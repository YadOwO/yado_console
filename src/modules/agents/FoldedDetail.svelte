<script lang="ts">
  /**
   * 待办的说明（主审的理由、运行停下的原因、原待办的内容）：灰底纯文本，保留换行；
   * 太长（超过 6 行或 400 字）时默认收起，只露出前几行，点「展开全文」看全部。
   * 待办卡片和「自动点掉的」一栏共用。内容是模型写的，只按纯文本渲染。
   */

  /** 说明超过这么多行就默认收起，只露出前几行 */
  const DETAIL_FOLD_LINES = 6;

  /** 说明超过这么多字（长行在页面上会折成好几行）也默认收起 */
  const DETAIL_FOLD_CHARS = 400;

  let {
    text,
  }: {
    /** 说明全文 */
    text: string;
  } = $props();

  /** 说明是不是长到要收起：行数或字数超过上限 */
  const isFoldable = $derived(text.split('\n').length > DETAIL_FOLD_LINES || text.length > DETAIL_FOLD_CHARS);

  /** 是否已经展开了全文 */
  let isExpanded = $state(false);

  const isFolded = $derived(isFoldable && !isExpanded);
</script>

<p class="detail" class:folded={isFolded}>{text}</p>
{#if isFoldable}
  <button class="detail-toggle muted link" type="button" onclick={() => (isExpanded = isFolded)}>{isFolded ? '展开全文' : '收起'}</button>
{/if}

<style>
  .detail {
    padding: 8px 10px;
    /* 一次实现完成后的说明有好几行（派 agent 过一遍的结果、重点关注） */
    white-space: pre-line;
    border-radius: 8px;
    background: var(--surface-sunken);
    color: var(--muted);
    overflow-wrap: anywhere;
  }

  /* 长说明收起时只露出前 6 行，和 DETAIL_FOLD_LINES 一致 */
  .detail.folded {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 6;
    line-clamp: 6;
  }

  .detail-toggle {
    width: fit-content;
    padding: 0;
    border: none;
    background: none;
    font-size: 13px;
    cursor: pointer;
  }
</style>
