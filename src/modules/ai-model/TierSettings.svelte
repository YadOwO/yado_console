<script lang="ts">
  /**
   * AI 模型：各 App 的 AI 每一档（普通、精准……）用哪个模型、怎么调，每档一段 JSON，美国、广州都能改。
   *
   * 默认打开广州，地址栏 ?server=us 看美国；广州要用广州的管理员账号另外登录一次。
   * 改完先测试（文字、图片各调一次模型），通过后 10 分钟内可以发布这一份；发布过的可以退回上一版。
   * 测试用的内容各档共用，在这页上改了一直有效（按服务器分开记）。
   *
   * 最上面是「暂停 AI」：美国、广州各一行（不跟上面的切换走），出事时先在这里暂停，不依赖下面各档设置能不能加载出来。
   */
  import { onMount, untrack } from 'svelte';

  import { describeAiError } from '../../lib/ai';
  import { isAuthenticated, signIn } from '../../lib/auth';
  import { COPY_FEEDBACK_MS, copyText } from '../../lib/clipboard';
  import { IS_DEV_ENV, isServerId, parseServer, SERVERS, serverName, type ServerId } from '../../lib/config';
  import { readAsDataUrl } from '../../lib/file';
  import { errorMessage, isUnauthorized } from '../../lib/http';
  import { navigate, queryParam } from '../../lib/router.svelte';
  import ServerSwitch from '../../lib/ServerSwitch.svelte';
  import {
    fetchTierSettings,
    PROBE_IMAGE_MAX_BYTES,
    PROBE_IMAGE_TYPES,
    PROBE_TEXT_MAX,
    type IProbe,
    type ITier,
    type ITierSettings,
  } from './api';
  import PauseSwitch from './PauseSwitch.svelte';
  import TierCard from './TierCard.svelte';

  /** 页面地址 */
  const PAGE_PATH = '/ai-model';

  /** 不写 ?server= 时看哪套：这一页主要给广州用，默认广州 */
  const DEFAULT_SERVER: ServerId = isServerId('cn') ? 'cn' : 'us';

  /** 复杂算账测试预设：带满减、不参与项与三人 AA，正确答案 82 元，方便对比思考开关的准确度与耗时 */
  const COMPLEX_PROBE_TEXT =
    '昨晚和两位朋友吃火锅，菜品 258 元用了满 200 减 30 的券，另点 18 元饮料不参与满减，三人 AA，帮我记一下我自己花的那份';

  /** 各地区用的模型服务 */
  const PROVIDER_LABEL: Record<ITierSettings['region'], string> = {
    mainland: '阿里云百炼的通义千问；DeepSeek 档走 DeepSeek 官网',
    global: 'OpenRouter',
  };

  const server = $derived(parseServer(queryParam('server'), DEFAULT_SERVER));

  let settings = $state<ITierSettings | null>(null);
  let isLoading = $state(true);
  /** 点「刷新」后在后台查，页面内容和编辑框都留着 */
  let isRefreshing = $state(false);
  let errorText = $state<string | null>(null);
  /** 没登录这套服务器，或登录时还没申请 yado_ai 的权限：显示登录按钮 */
  let needsSignIn = $state(false);
  /** 每次加载时递增；切换服务器、发布或退回后丢弃旧请求的结果 */
  let loadVersion = 0;

  /** 各服务器测试用的内容：第一次打开这台时取默认值，之后在页面上改的一直留着 */
  const probes = $state<Partial<Record<ServerId, IProbe>>>({});
  /** 换测试图片时的问题，如格式不对、太大 */
  let imageError = $state<string | null>(null);
  let fileInput = $state<HTMLInputElement>();

  /** 发布、退回后的一句提示，显示在那一档的卡片上 */
  let notice = $state<{ tier: string; text: string } | null>(null);

  /** 能用的模型列表的筛选 */
  let modelFilter = $state('');
  /** 刚复制的模型 ID 和结果 */
  let copied = $state<{ id: string; isOk: boolean } | null>(null);
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;

  const probe = $derived(probes[server]);
  /** 测试内容哪里没填好；为 null 时可以测试 */
  const probeProblem = $derived.by(() => {
    if (probe === undefined) {
      return null;
    }
    if (probe.text.trim() === '') {
      return '文字测试的话空着';
    }
    return probe.imageText.trim() === '' ? '图片测试的话空着' : null;
  });
  const modelMatches = $derived.by(() => {
    const keyword = modelFilter.trim().toLowerCase();
    const models = settings?.availableModels ?? [];
    return keyword === '' ? models : models.filter((id) => id.toLowerCase().includes(keyword));
  });

  /** 切换服务器，写回地址栏；默认的不写 */
  function setServer(next: ServerId): void {
    navigate(next === DEFAULT_SERVER ? PAGE_PATH : `${PAGE_PATH}?server=${next}`, { replace: true });
  }

  /** 卡片的键：配置变了（发布、退回、在别处改过）就换一张新卡片，编辑框回到新的配置；没变的卡片和编辑框都留着 */
  function cardKey(tier: ITier): string {
    return `${tier.tier}\n${tier.source}\n${tier.updatedAt ?? ''}\n${JSON.stringify(tier.config)}`;
  }

  /**
   * 重新查一遍设置。
   *
   * @param isSilent 为 true 时保留当前内容和编辑框、不显示加载中，用于「刷新」
   */
  async function reload(isSilent = false): Promise<void> {
    const version = ++loadVersion;
    const target = server;
    if (isSilent) {
      isRefreshing = true;
    } else {
      isLoading = true;
      needsSignIn = false;
      settings = null;
    }
    errorText = null;
    notice = null;
    try {
      if (target !== 'us' && !(await isAuthenticated(target))) {
        if (version === loadVersion) {
          needsSignIn = true;
        }
        return;
      }
      const result = await fetchTierSettings(target);
      if (version === loadVersion) {
        settings = result;
        const defaults = result.probeDefaults;
        probes[target] ??= { text: defaults.text, imageText: defaults.imageText, image: { ...defaults.image } };
      }
    } catch (error) {
      if (version === loadVersion) {
        // 取不到 yado_ai 的 token（没登录广州，或登录时还没有这个后端）都要重新登录这套服务器
        needsSignIn = isUnauthorized(error);
        errorText = needsSignIn ? null : describeAiError(error, target);
      }
    } finally {
      if (version === loadVersion) {
        isLoading = false;
        isRefreshing = false;
      }
    }
  }

  /**
   * 某一档发布或退回成功：只换上返回数据里这一档，丢掉还没回来的加载或刷新。
   *
   * 只换这一档，晚到的旧快照就不会把别的档刚发布的配置退回去。
   */
  function applyUpdate(target: ServerId, tier: string, result: ITierSettings, text: string): void {
    if (target !== server) {
      return;
    }
    loadVersion += 1;
    // 丢掉的加载不会再走自己的 finally，这里替它收尾
    isRefreshing = false;
    isLoading = false;
    errorText = null;
    if (settings === null) {
      settings = result;
    } else {
      const updated = result.tiers.find((item) => item.tier === tier);
      settings =
        updated === undefined
          ? result
          : { ...settings, tiers: settings.tiers.map((item) => (item.tier === tier ? updated : item)) };
    }
    notice = { tier, text };
  }

  /** 选了测试图片：只收 PNG、JPEG、WebP，3 MB 以内 */
  async function chooseImage(event: Event & { currentTarget: HTMLInputElement }): Promise<void> {
    const input = event.currentTarget;
    const file = input.files?.[0];
    // 清掉选择，下次选同一张也能触发
    input.value = '';
    imageError = null;
    if (file === undefined) {
      return;
    }
    const mediaType = PROBE_IMAGE_TYPES.find((type) => type === file.type);
    if (mediaType === undefined) {
      imageError = '只能用 PNG、JPEG 或 WebP 图片';
      return;
    }
    if (file.size > PROBE_IMAGE_MAX_BYTES) {
      imageError = `图片太大（${(file.size / 1024 / 1024).toFixed(1)} MB），换一张 3 MB 以内的`;
      return;
    }
    const target = server;
    try {
      const dataUrl = await readAsDataUrl(file);
      const current = probes[target];
      if (current !== undefined) {
        current.image = { mediaType, data: dataUrl.slice(dataUrl.indexOf(',') + 1) };
      }
    } catch (error) {
      imageError = errorMessage(error);
    }
  }

  /** 复制模型 ID，按钮上短暂显示结果 */
  async function copyModel(id: string): Promise<void> {
    const isOk = await copyText(id);
    copied = { id, isOk };
    clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => (copied = null), COPY_FEEDBACK_MS);
  }

  // 切换服务器时清掉提示，重新加载
  $effect(() => {
    void server;
    untrack(() => {
      imageError = null;
      void reload();
    });
  });

  onMount(() => () => clearTimeout(copiedTimer));
</script>

<section class="page">
  <header class="page-header wraps">
    <div class="page-title">
      <h1>AI 模型</h1>
      <p class="page-sub">
        {IS_DEV_ENV
          ? 'dev 环境（mini）的 AI 每一档用什么模型、怎么调，不影响线上'
          : '各 App 的 AI 每一档用什么模型、怎么调'}；改完先测试，通过后 10 分钟内可点发布，发布后立即生效
      </p>
      {#if settings !== null}
        <p class="page-sub">{serverName(server)}：{PROVIDER_LABEL[settings.region]}</p>
      {/if}
    </div>
    <div class="filters">
      <ServerSwitch {server} onSelect={setServer} />
      <button class="btn" type="button" onclick={() => void reload(settings !== null)} disabled={isLoading || isRefreshing}>
        {isRefreshing ? '刷新中…' : '刷新'}
      </button>
    </div>
  </header>

  <section class="card form">
    <h2>暂停 AI</h2>
    {#each SERVERS as option (option.id)}
      <PauseSwitch server={option.id} />
    {/each}
  </section>

  {#if errorText !== null}
    <p class="error-banner">{errorText}</p>
  {/if}

  {#if needsSignIn}
    <div class="empty sign-in">
      <p>
        {#if server === 'us'}
          AI 设置在 AI 服务上，要重新登录一次才能看
        {:else}
          {serverName(server)}的 AI 设置要用{serverName(server)}的管理员账号再登录一次
        {/if}
      </p>
      <button class="btn btn-primary" type="button" onclick={() => void signIn(server)}>登录{serverName(server)}</button>
    </div>
  {:else if isLoading}
    <p class="empty">加载中…</p>
  {:else if settings !== null && probe !== undefined}
    {@const defaultImage = settings.probeDefaults.image}
    {@const defaultText = settings.probeDefaults.text}
    <section class="card form" aria-labelledby="probe-title">
      <h2 id="probe-title">测试用的内容</h2>
      <p class="muted">每一档测试时都用这些：文字测试让模型按这句话记一笔，图片测试把这句话和图片一起发过去。改了在这页上一直有效。</p>
      <div class="form-row">
        <span>文字测试</span>
        <div class="probe-text-field">
          <textarea rows="2" aria-label="文字测试" maxlength={PROBE_TEXT_MAX} bind:value={probe.text}></textarea>
          <div class="inline">
            <button
              class="btn"
              type="button"
              disabled={probe.text === defaultText}
              onclick={() => (probe.text = defaultText)}
            >
              简单单笔
            </button>
            <button
              class="btn"
              type="button"
              disabled={probe.text === COMPLEX_PROBE_TEXT}
              onclick={() => (probe.text = COMPLEX_PROBE_TEXT)}
            >
              复杂算账（应记 82 元）
            </button>
          </div>
        </div>
      </div>
      <label class="form-row">
        <span>图片测试</span>
        <input type="text" maxlength={PROBE_TEXT_MAX} bind:value={probe.imageText} />
      </label>
      <div class="form-row">
        <span>测试图片</span>
        <div class="inline">
          <img class="probe-image" src="data:{probe.image.mediaType};base64,{probe.image.data}" alt="图片测试用的图" />
          <button class="btn" type="button" onclick={() => fileInput?.click()}>换一张</button>
          <button
            class="btn"
            type="button"
            disabled={probe.image.data === defaultImage.data}
            onclick={() => {
              imageError = null;
              probe.image = { ...defaultImage };
            }}
          >
            用回默认
          </button>
          <input
            bind:this={fileInput}
            type="file"
            accept={PROBE_IMAGE_TYPES.join(',')}
            hidden
            onchange={(event) => void chooseImage(event)}
          />
        </div>
      </div>
      {#if imageError !== null}<p class="error-banner">{imageError}</p>{/if}
    </section>

    <section class="card form" aria-labelledby="fields-title">
      <h2 id="fields-title">能写哪些字段</h2>
      {#if settings.fieldsHelp.length > 0}
        <ul class="help">
          {#each settings.fieldsHelp as line, index (index)}
            <li>{line}</li>
          {/each}
        </ul>
      {/if}
      {#if settings.availableModels.length === 0}
        <p class="muted">这台没列出能用的模型</p>
      {:else}
        <details class="fold">
          <summary>能用的模型（{settings.availableModels.length} 个，点一下复制）</summary>
          <div class="models">
            <input type="search" aria-label="筛选模型" placeholder="筛选" autocomplete="off" spellcheck="false" bind:value={modelFilter} />
            {#if modelMatches.length === 0}
              <p class="muted">没有包含「{modelFilter.trim()}」的模型</p>
            {:else}
              <ul class="list model-list">
                {#each modelMatches as id (id)}
                  <li>
                    <button class="model" type="button" onclick={() => void copyModel(id)}>
                      <span class="mono">{id}</span>
                      {#if copied?.id === id}<span class="pill">{copied.isOk ? '已复制' : '复制不了'}</span>{/if}
                    </button>
                  </li>
                {/each}
              </ul>
            {/if}
          </div>
        </details>
      {/if}
    </section>

    {#each settings.tiers as tier (cardKey(tier))}
      <TierCard
        {server}
        {tier}
        {probe}
        {probeProblem}
        notice={notice?.tier === tier.tier ? notice.text : null}
        onUpdated={(target, result, text) => applyUpdate(target, tier.tier, result, text)}
        onUnauthorized={(target) => {
          if (target === server) {
            needsSignIn = true;
          }
        }}
      />
    {/each}
  {/if}
</section>

<style>
  .probe-text-field {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .probe-image {
    max-width: 100%;
    max-height: 160px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
  }

  .help {
    margin: 0;
    padding-left: 20px;
  }

  .models {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-top: 8px;
  }

  .model-list {
    max-height: 320px;
    overflow-y: auto;
    box-shadow: none;
  }

  .model {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    padding: 6px 12px;
    border: 0;
    background: transparent;
    text-align: left;
    overflow-wrap: anywhere;
    cursor: pointer;
  }

  .model:hover {
    background: var(--surface-hover);
  }
</style>
