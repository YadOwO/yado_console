<script lang="ts">
  /**
   * 怎么退订：芽豆账本订阅详情页里，每个扣费渠道的几步做法和一句提醒。
   *
   * 内容和用户在哪没有关系，所以一次发到每套服务器；以默认那套（广州）的为准来改，另一套不一样时写出来，发布后就一样了。
   * 按钮（打开支付宝、打开官网等）在 App 里，这里改不了。
   */
  import { onMount } from 'svelte';

  import { describeAiError } from '../../lib/ai';
  import { DEFAULT_SERVER, SERVERS, serverName, type ServerId } from '../../lib/config';
  import { formatTime } from '../../lib/format';
  import { isUnauthorized } from '../../lib/http';
  import SignInPrompt from '../../lib/SignInPrompt.svelte';
  import AppContentPage from '../app-content/AppContentPage.svelte';
  import {
    CHANNELS,
    findBlanks,
    findUntranslated,
    isSame,
    LANGUAGES,
    MAX_STEPS,
    MAX_TEXT_LENGTH,
    requestGuides,
    type Channel,
    type Guides,
    type IGuidesState,
    type LocalizedText,
  } from './api';

  /** 每套服务器现在用的；没查到的没有这一项 */
  let states = $state.raw<Partial<Record<ServerId, IGuidesState>>>({});
  /** 正在改的；发布前只在这一页里 */
  let draft = $state<Guides | null>(null);
  let channel = $state<Channel>('alipay');
  /** 要先登录的那套 */
  let signInServer = $state<ServerId | null>(null);
  let isBusy = $state(false);
  /** 正在发布；单独重试没查到的服务器时不算 */
  let isPublishing = $state(false);
  let errors = $state<string[]>([]);
  let noticeText = $state<string | null>(null);

  const current = $derived(states[DEFAULT_SERVER] ?? null);
  const guide = $derived(draft === null ? null : draft[channel]);
  const blanks = $derived(draft === null ? [] : findBlanks(draft));
  const untranslated = $derived(draft === null || current === null ? [] : findUntranslated(current.guides, draft));
  const isEdited = $derived(draft !== null && current !== null && !isSame(draft, current.guides));
  /** 和正在改的不一样、发布会改到的服务器；还没查到现在内容的不算，不能盖掉没看过的内容 */
  const targets = $derived(
    SERVERS.filter(({ id }) => draft !== null && states[id] !== undefined && !isSame(states[id]?.guides, draft)),
  );
  /** 还没查到现在内容的服务器；不往这里发，免得盖掉没看过的内容 */
  const missing = $derived(SERVERS.filter(({ id }) => states[id] === undefined));
  /** 没改过，但另一套和默认那套不一样 */
  const isOutOfSync = $derived(!isEdited && targets.length > 0);

  /** 对每套服务器做一遍，各记各的结果；有一套没成功不影响另一套 */
  async function runAll(servers: readonly ServerId[], guides?: Guides): Promise<ServerId[]> {
    isBusy = true;
    errors = [];
    noticeText = null;
    const failed: ServerId[] = [];
    await Promise.all(
      servers.map(async (id) => {
        try {
          const next = await requestGuides(id, guides);
          states = { ...states, [id]: next };
        } catch (error) {
          failed.push(id);
          if (!isUnauthorized(error)) {
            errors.push(`${serverName(id)}：${describeAiError(error, id)}`);
          } else if (draft === null) {
            signInServer = id;
          } else {
            // 换成登录提示会丢掉正在改的内容，只报错
            errors.push(`${serverName(id)}：登录已失效。先把改的内容复制出来，再刷新页面重新登录`);
          }
        }
      }),
    );
    isBusy = false;
    return failed;
  }

  async function load(): Promise<void> {
    signInServer = null;
    await runAll(SERVERS.map(({ id }) => id));
    draft = current === null ? null : structuredClone(current.guides);
  }

  async function publish(): Promise<void> {
    if (draft === null) return;
    // 头尾的空格 yado_ai 会去掉，先去掉再比，免得发布完还显示改过
    const guides = trimmed($state.snapshot(draft));
    draft = guides;
    const servers = targets.map(({ id }) => id);
    isPublishing = true;
    const failed = await runAll(servers, guides);
    isPublishing = false;
    const done = servers.filter((id) => !failed.includes(id));
    if (done.length > 0) {
      noticeText = `已发布到${done.map(serverName).join('、')}，用户下次打开 App 就能看到`;
    }
  }

  /** 去掉每一句头尾的空格 */
  function trimmed(guides: Guides): Guides {
    const text = (value: LocalizedText): LocalizedText => ({
      'zh-Hans': value['zh-Hans'].trim(),
      'zh-Hant': value['zh-Hant'].trim(),
      en: value.en.trim(),
    });
    for (const { id } of CHANNELS) {
      guides[id] = { steps: guides[id].steps.map(text), note: text(guides[id].note) };
    }
    return guides;
  }

  /** 换成另一份接着改：放弃修改，或填回上一版 */
  function fill(guides: Guides): void {
    draft = structuredClone(guides);
    noticeText = null;
  }

  onMount(() => {
    void load();
  });
</script>

{#snippet sentence(label: string, text: LocalizedText, onRemove?: () => void)}
  <div class="sentence">
    <div class="section-header">
      <h3>{label}</h3>
      {#if onRemove !== undefined}<button class="btn" type="button" disabled={isBusy} onclick={onRemove}>删掉</button>{/if}
    </div>
    <div class="languages">
      {#each LANGUAGES as language (language.id)}
        <label>
          <span class="muted">{language.name}</span>
          <textarea maxlength={MAX_TEXT_LENGTH} lang={language.id} disabled={isBusy} bind:value={text[language.id]}></textarea>
        </label>
      {/each}
    </div>
  </div>
{/snippet}

<AppContentPage active="cancelGuides" sub="芽豆账本订阅详情页里「怎么退订」的步骤，广州、美国一起发。按钮在 App 里，这里改不了">
  {#if signInServer !== null}
    <SignInPrompt server={signInServer} />
  {:else if draft !== null && guide !== null && current !== null}
    <div class="filters">
      <div class="segmented scrolls" role="group" aria-label="扣费渠道">
        {#each CHANNELS as { id, name } (id)}
          <button type="button" aria-pressed={channel === id} onclick={() => (channel = id)}>
            {name}{#if !isSame(draft[id], current.guides[id])}<span class="dot" title="改过还没发布"></span>{/if}
          </button>
        {/each}
      </div>
    </div>

    <section class="card form">
      {#each guide.steps as step, index (index)}
        {@render sentence(`第 ${index + 1} 步`, step, guide.steps.length > 1 ? () => guide.steps.splice(index, 1) : undefined)}
      {/each}
      {#if guide.steps.length < MAX_STEPS}
        <div>
          <button class="btn" type="button" disabled={isBusy} onclick={() => guide.steps.push({ 'zh-Hans': '', 'zh-Hant': '', en: '' })}>加一步</button>
        </div>
      {/if}
      {@render sentence('提醒', guide.note)}

      {#if blanks.length > 0}<p class="muted">还没填：{blanks.join('；')}</p>{/if}
      {#if untranslated.length > 0}<p class="muted">这几处没跟着改，确认一下：{untranslated.join('；')}</p>{/if}
      {#if isOutOfSync}<p class="muted">{targets.map(({ name }) => name).join('、')}现在和{serverName(DEFAULT_SERVER)}的不一样，发布后就一样了</p>{/if}
      {#if missing.length > 0 && !isBusy}
        <div class="inline-row">
          <span class="muted">没查到{missing.map(({ name }) => name).join('、')}现在的内容，这次不会发到那里</span>
          <button class="btn" type="button" onclick={() => void runAll(missing.map(({ id }) => id))}>重试</button>
        </div>
      {/if}
      <div class="form-actions">
        <span class="muted when">{current.updatedAt === null ? '还没改过，用的是 App 原来的' : `${formatTime(current.updatedAt)} 改过`}</span>
        {#if isEdited}
          <button class="btn" type="button" disabled={isBusy} onclick={() => fill(current.guides)}>不改了</button>
        {:else if current.previous !== null}
          <button class="btn" type="button" disabled={isBusy} onclick={() => current.previous !== null && fill(current.previous)}>填回上一版</button>
        {/if}
        <button class="btn btn-primary" type="button" disabled={isBusy || targets.length === 0 || blanks.length > 0} onclick={() => void publish()}>
          {isPublishing ? '发布中…' : '发布'}
        </button>
      </div>
    </section>
  {:else if errors.length > 0}
    <div class="btn-row"><button class="btn" type="button" disabled={isBusy} onclick={() => void load()}>重试</button></div>
  {:else}
    <p class="empty">加载中…</p>
  {/if}
  {#if noticeText !== null && (!isEdited || errors.length > 0)}<p class="ok-banner">{noticeText}</p>{/if}
  {#each errors as errorText (errorText)}<p class="error-banner">{errorText}</p>{/each}
</AppContentPage>

<style>
  /* 改过还没发布的渠道 */
  .dot {
    display: inline-block;
    width: 6px;
    height: 6px;
    margin-left: 5px;
    border-radius: 50%;
    background: var(--pending);
    vertical-align: 2px;
  }

  .sentence {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .languages {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 10px;
  }

  .languages label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 13px;
  }

  .when {
    margin-right: auto;
    align-self: center;
  }

  @media (max-width: 720px) {
    .languages {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
