<script lang="ts">
  /**
   * 待办页最下面的「自动点掉的」一栏：最近 14 天被后来的运行盖过、每天的待办清理核对过、或对话里点掉的运行。
   * 每条写来源、理由和原待办的内容，可以「撤回」：Mac 上清空已处理、回到待办，以后规则和定时核对都不再自动点掉它。
   * 数据来自共享的总览（旧版 hub 不传时按空处理），一条都没有时整栏不显示。理由和内容是模型写的，只按纯文本渲染。
   */
  import { formatFullTime, formatTime } from '../../lib/format';
  import { AUTO_RESOLVED_BY_TEXT, type IAutoResolvedItem } from './api';
  import { submitCommand } from './command.svelte';
  import FoldedDetail from './FoldedDetail.svelte';
  import { overviewState, refreshOverview } from './overview-store.svelte';

  /** 最近 14 天自动点掉的，hub 已按点掉的时间从新到旧排好 */
  const items = $derived(overviewState.value?.autoResolved ?? []);

  /** 正在撤回的条目（按 itemKey） */
  let reopening = $state<Record<string, boolean>>({});

  /** 没撤回成功的条目（按 itemKey）：原因 */
  let failures = $state<Record<string, string>>({});

  /** 条目在页面上的唯一键 */
  function itemKey(item: IAutoResolvedItem): string {
    return `${item.machineId}/${item.id}`;
  }

  /**
   * 撤回：发指令给 Mac，成功后刷新一次总览，这条就从这一栏回到待办；没成功就写明原因。
   * Mac 是先同步状态、再回报结果，所以成功后取到的总览已经是撤回后的。
   */
  async function reopen(item: IAutoResolvedItem): Promise<void> {
    const key = itemKey(item);
    reopening[key] = true;
    delete failures[key];
    const outcome = await submitCommand(
      item.machineId,
      { type: 'inbox.resolve', payload: { itemId: item.id, action: 'reopen' } },
      '撤回',
    );
    if (outcome.isOk) {
      await refreshOverview({ isFresh: true });
    } else {
      failures[key] = outcome.text;
    }
    delete reopening[key];
  }
</script>

{#if items.length > 0}
  <div class="block">
    <div class="section-header">
      <h2>自动点掉的</h2>
    </div>
    <p class="muted section-sub">最近 14 天，由规则、定时核对或对话点掉的；撤回后回到待办，以后不再自动点掉</p>
    <ul class="resolved-items">
      {#each items as item (itemKey(item))}
        {@const key = itemKey(item)}
        <li class="resolved-item card">
          <div class="inline-row">
            <span class="tag">{AUTO_RESOLVED_BY_TEXT[item.resolvedBy] ?? item.resolvedBy}</span>
            <span class="instance">{overviewState.instanceLabels[item.instanceId] ?? item.instanceId}</span>
            <a class="muted link nowrap" href="/agents/runs/{item.machineId}/{item.runId}">看这次运行</a>
            <time class="muted nowrap resolved-time" datetime={item.resolvedAt} title={formatFullTime(item.resolvedAt)}
              >{formatTime(item.resolvedAt)}</time
            >
          </div>
          <p class="resolved-title">{item.title}</p>
          {#if item.resolvedNote !== null}
            <p class="resolved-note"><span class="muted">理由：</span>{item.resolvedNote}</p>
          {/if}
          {#if item.detail !== null}
            <FoldedDetail text={item.detail} />
          {/if}
          {#if failures[key] !== undefined}
            <p class="error-banner">没撤回成功：{failures[key]}</p>
          {/if}
          <div class="btn-row">
            <button
              class="btn"
              type="button"
              title="回到待办，以后规则和定时核对都不再自动点掉这条"
              disabled={reopening[key] === true}
              onclick={() => void reopen(item)}>{reopening[key] === true ? '撤回中…' : '撤回'}</button
            >
          </div>
        </li>
      {/each}
    </ul>
  </div>
{/if}

<style>
  .block {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin-top: 8px;
  }

  .section-sub {
    margin-top: -8px;
    font-size: 13px;
  }

  .resolved-items {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .resolved-item {
    display: flex;
    flex-direction: column;
    gap: 7px;
    padding: 14px 16px 12px;
  }

  .instance {
    min-width: 0;
    font-size: 13px;
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  /* 第一行换行时「看这次运行」和时间不被挤成竖排；时间仍靠右 */
  .nowrap {
    flex-shrink: 0;
    white-space: nowrap;
  }

  .resolved-time {
    margin-left: auto;
    font-size: 12px;
  }

  .resolved-title {
    font-size: 15px;
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .resolved-note {
    font-size: 13px;
    white-space: pre-line;
    overflow-wrap: anywhere;
  }
</style>
