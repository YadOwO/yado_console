<script lang="ts">
  /**
   * 测试截图：真实的付款截图和标准答案，按类型分开；几台服务器共用一批，由 Mac 同步。
   *
   * 类型就是截图上记的一个名字，可以自己加；加了没传截图的，刷新页面就没了。
   *
   * 传上来先由 Mac 认一遍，答案按它认的填好，看着对就点确认；确认过的才参加测试。
   */
  import { onMount } from 'svelte';

  import { describeAiError } from '../../lib/ai';
  import type { ServerId } from '../../lib/config';
  import { pollWhileVisible } from '../../lib/poll';
  import RemoteImage from '../../lib/RemoteImage.svelte';
  import { deleteSample, fetchSampleImage, fetchSamples, updateSample, uploadSample, type IOverview, type ISample, type ITruth } from './api';

  const { server, options }: { server: ServerId; options: IOverview['options'] } = $props();

  /** 有截图等 Mac 认时多久看一次 */
  const POLL_MS = 3000;

  /** 一直有的类型 */
  const DEFAULT_APPS = ['微信', '支付宝'];

  /** 每种状态写什么、用哪种颜色（app.css 的 .status-*） */
  const STATUS: Record<ISample['status'], [string, string]> = {
    reading: ['等 Mac 认', 'info'],
    unconfirmed: ['待确认', 'pending'],
    right: ['认对了', 'resolved'],
    partial: ['部分交给 AI', 'neutral'],
    wrong: ['没认准', 'danger'],
    exempt: ['没认准，不拦发布', 'neutral'],
  };

  let samples = $state<ISample[] | null>(null);
  /** 正在看的类型 */
  let app = $state('微信');
  /** 刚加的类型 */
  let addedApps = $state<string[]>([]);
  let errorText = $state<string | null>(null);
  let isBusy = $state(false);
  /** 点开的那张，和表单里的答案 */
  let openId = $state<string | null>(null);
  let name = $state('');
  let newApp = $state('');
  let truth = $state<ITruth>(answerOf(null));
  let fileInput = $state<HTMLInputElement>();

  const shown = $derived(samples?.filter((item) => item.app === app) ?? []);
  const apps = $derived([...new Set([...DEFAULT_APPS, ...(samples ?? []).map((item) => item.app), ...addedApps])]);

  /** 表单先填什么：确认过的用确认的，没确认的照 Mac 认的 */
  function answerOf(sample: ISample | null): ITruth {
    if (sample?.truth) {
      return { ...sample.truth };
    }
    const reading = sample?.reading ?? null;
    return {
      shouldRecord: reading?.isRead ?? true,
      amount: reading?.amount ?? null,
      type: reading?.type ?? null,
      merchant: reading?.merchant ?? null,
      paymentMethod: reading?.paymentMethod ?? null,
      account: reading?.accounts[0] ?? null,
      category: reading?.category ?? null,
      isExempt: false,
    };
  }

  async function reload(): Promise<void> {
    try {
      samples = await fetchSamples(server);
    } catch (error) {
      errorText = describeAiError(error, server);
    }
  }

  /** 做一件会改东西的事，做完重新列一遍 */
  async function run(task: () => Promise<unknown>): Promise<void> {
    isBusy = true;
    errorText = null;
    try {
      await task();
      openId = null;
    } catch (error) {
      errorText = describeAiError(error, server);
    }
    await reload();
    isBusy = false;
  }

  function toggle(sample: ISample): void {
    openId = openId === sample.id ? null : sample.id;
    name = sample.truth === null ? (sample.reading?.merchant ?? '') : sample.name;
    newApp = sample.app;
    truth = answerOf(sample);
  }

  function addApp(): void {
    const added = window.prompt('新类型叫什么？最多 12 个字')?.trim().slice(0, 12);
    if (added) {
      addedApps.push(added);
      app = added;
      openId = null;
    }
  }

  async function upload(event: Event & { currentTarget: HTMLInputElement }): Promise<void> {
    const input = event.currentTarget;
    const files = [...(input.files ?? [])];
    // 开始传时就定下传到哪，传的途中切换类型也不会归错
    const target = { server, app };
    await run(async () => {
      for (const file of files) {
        await uploadSample(target.server, target.app, file);
      }
    });
    // 清掉选择，下次选同一张也能触发
    input.value = '';
  }

  function save(event: SubmitEvent, sample: ISample): void {
    event.preventDefault();
    const { amount, merchant, paymentMethod } = truth;
    const answer = { ...truth, amount: amount?.trim() || null, merchant: merchant?.trim() || null, paymentMethod: paymentMethod?.trim() || null };
    void run(() => updateSample(server, sample.id, { app: newApp, name, truth: answer }));
  }

  function remove(sample: ISample): void {
    if (window.confirm('删掉这张？别的服务器上的也会删')) {
      void run(() => deleteSample(server, sample.id));
    }
  }

  onMount(() => {
    void reload();
    return pollWhileVisible(() => {
      // 正在填答案时不刷新，免得列表跳动
      if (openId === null && samples?.some((item) => item.status === 'reading')) {
        void reload();
      }
    }, POLL_MS);
  });
</script>

<div class="section-header">
  <div class="segmented" role="group" aria-label="类型">
    {#each apps as id (id)}
      <button type="button" aria-pressed={app === id} onclick={() => ((app = id), (openId = null))}>
        {id} {samples?.filter((item) => item.app === id).length}
      </button>
    {/each}
    <button type="button" onclick={addApp}>＋ 类型</button>
  </div>
  <button class="btn btn-primary" type="button" disabled={isBusy} onclick={() => fileInput?.click()}>{isBusy ? '请稍等…' : '传截图'}</button>
  <input bind:this={fileInput} type="file" accept="image/png,image/jpeg" multiple hidden onchange={(event) => void upload(event)} />
</div>
<p class="muted">金额、付款方式、账户要手机认准，别的可以交给 AI。只放真实截图，dev 和线上共用</p>

{#if errorText !== null}<p class="error-banner">{errorText}</p>{/if}

{#if samples === null}
  {#if errorText === null}<p class="empty">加载中…</p>{/if}
{:else if shown.length === 0}
  <p class="empty">还没有截图</p>
{:else}
  <ul class="list">
    {#each shown as sample (sample.id)}
      <li>
        <button class="sample" type="button" aria-expanded={openId === sample.id} disabled={sample.status === 'reading'} onclick={() => toggle(sample)}>
          <strong>{sample.name}</strong>
          <span class="status status-{STATUS[sample.status][1]}">{STATUS[sample.status][0]}</span>
          <span class="muted">{sample.details.join(' · ')}</span>
        </button>
        {#if openId === sample.id}
          <form class="answer" onsubmit={(event) => save(event, sample)}>
            <div class="shot"><RemoteImage id={sample.id} load={(id) => fetchSampleImage(server, id)} alt={sample.name} /></div>
            <div class="form">
              <label class="form-row"><span>名字</span><input required maxlength="60" bind:value={name} /></label>
              <label class="form-row">
                <span>类型</span>
                <select bind:value={newApp}>{#each apps as id (id)}<option>{id}</option>{/each}</select>
              </label>
              <label class="form-row">
                <span>该怎么办</span>
                <select bind:value={truth.shouldRecord}>
                  <option value={true}>记成一笔收支</option>
                  <option value={false}>不能直接记（提现、还款、退款等）</option>
                </select>
              </label>
              {#if truth.shouldRecord}
                <label class="form-row"><span>金额</span><input inputmode="decimal" pattern="\d+(\.\d\d?)?" bind:value={truth.amount} /></label>
                <label class="form-row">
                  <span>收支</span>
                  <select bind:value={truth.type} onchange={() => (truth.category = null)}>
                    <option value={null}>看不出</option>
                    <option value="expense">支出</option>
                    <option value="income">收入</option>
                  </select>
                </label>
                <label class="form-row"><span>付款方式</span><input maxlength="60" placeholder="页面上的原文，连尾号；没写就空着" bind:value={truth.paymentMethod} /></label>
                <label class="form-row"><span>商家</span><input maxlength="60" placeholder="看不出就空着" bind:value={truth.merchant} /></label>
                {#each [{ label: '账户', key: 'account', list: options.accounts }, { label: '分类', key: 'category', list: options[truth.type ?? 'expense'] }] as const as row (row.key)}
                  <label class="form-row">
                    <span>{row.label}</span>
                    <select bind:value={truth[row.key]}>
                      <option value={null}>看不出</option>
                      {#each row.list as option (option.key)}<option value={option.key}>{option.label}</option>{/each}
                    </select>
                  </label>
                {/each}
              {/if}
              <label class="check"><input type="checkbox" bind:checked={truth.isExempt} />改规则认不准，等 App 更新，先不拦发布</label>
              <div class="btn-row">
                <button class="btn danger" type="button" disabled={isBusy} onclick={() => remove(sample)}>删掉</button>
                <button class="btn btn-primary" disabled={isBusy}>{sample.truth === null ? '确认' : '保存'}</button>
              </div>
            </div>
          </form>
        {/if}
      </li>
    {/each}
  </ul>
{/if}

<style>
  /* 类型多了换行 */
  .segmented {
    flex-wrap: wrap;
  }

  .sample {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 12px 16px;
    border: 0;
    background: none;
    text-align: left;
    cursor: pointer;
  }

  .answer {
    display: grid;
    grid-template-columns: 200px minmax(0, 1fr);
    padding-left: 16px;
  }

  .shot :global(img) {
    width: 100%;
    border: 1px solid var(--line);
    border-radius: var(--radius);
  }

  @media (max-width: 720px) {
    .answer {
      grid-template-columns: minmax(0, 1fr);
      padding: 0 16px;
    }
  }
</style>
