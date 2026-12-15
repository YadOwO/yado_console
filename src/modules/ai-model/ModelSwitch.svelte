<script lang="ts">
  /**
   * AI 模型：看各 App 的 AI 现在用哪个模型，广州（中国大陆，阿里云百炼）可以在这里换。
   *
   * 这一页主要给广州用，默认打开广州，地址栏 ?server=us 看美国。美国用 OpenRouter，模型写在 yado_ai 代码里，只能看不能换。
   * 换模型时 yado_ai 先试一次调用工具和看图（要几秒），通过才生效；没通过把原因显示出来，模型不变。
   * 管理端设置过的可以「恢复默认」，回到服务器 .env 或代码里的默认模型。
   * 广州要用广州的管理员账号另外登录一次。
   */
  import { onMount, untrack } from 'svelte';

  import { describeAiError } from '../../lib/ai';
  import { isAuthenticated, signIn } from '../../lib/auth';
  import { HAS_SERVER_SWITCH, IS_DEV_ENV, isServerId, SERVERS, serverName, type ServerId } from '../../lib/config';
  import { formatFullTime, formatTime } from '../../lib/format';
  import { ApiError, isUnauthorized } from '../../lib/http';
  import { navigate, queryParam } from '../../lib/router.svelte';
  import { fetchModelSetting, isValidModelId, sourceLabel, updateModel, type IModelSetting } from './api';

  /** 页面地址 */
  const PAGE_PATH = '/ai-model';

  /** 不写 ?server= 时看哪套：只有广州能换，默认广州 */
  const DEFAULT_SERVER: ServerId = isServerId('cn') ? 'cn' : 'us';

  const server = $derived(parseServer(queryParam('server')));

  let setting = $state<IModelSetting | null>(null);
  let isLoading = $state(true);
  let errorText = $state<string | null>(null);
  /** 换好之后的一句提示 */
  let noticeText = $state<string | null>(null);
  /** 没登录这套服务器，或登录时还没申请 yado_ai 的权限：显示登录按钮 */
  let needsSignIn = $state(false);
  /** 输入框里的内容：既用来筛下面的列表，也可以直接填列表里没有的模型 ID */
  let draft = $state('');
  /** 正在做的操作：switch 换模型，reset 恢复默认；都要等 yado_ai 试用，期间按钮不能再点 */
  let busyAction = $state<'switch' | 'reset' | null>(null);
  /** 每次加载时递增；切换服务器后丢弃旧请求的结果 */
  let loadVersion = 0;

  const modelId = $derived(draft.trim());
  const isDraftValid = $derived(isValidModelId(modelId));
  /** 列表里显示的模型：按输入的内容筛；输入的正好是列表里的一个（刚点选的）时照旧全列出来 */
  const matches = $derived.by(() => {
    const available = setting?.available ?? [];
    return available.includes(modelId) ? available : available.filter((id) => id.includes(modelId));
  });
  /** 选的就是管理端已经设好的那个，不用再换 */
  const isSameAsCurrent = $derived(
    setting !== null && setting.current.source === 'console' && setting.current.modelId === modelId,
  );

  /** 地址栏里的服务器，缺省或认不出时按广州 */
  function parseServer(value: string | null): ServerId {
    return isServerId(value) ? value : DEFAULT_SERVER;
  }

  /** 切换服务器，写回地址栏；默认的广州不写 */
  function setServer(next: ServerId): void {
    navigate(next === DEFAULT_SERVER ? PAGE_PATH : `${PAGE_PATH}?server=${next}`, { replace: true });
  }

  /**
   * 重新查一遍当前设置。
   *
   * @param isSilent 为 true 时保留当前内容、不显示加载中，用于回到页面时的后台刷新
   */
  async function reload(isSilent = false): Promise<void> {
    const version = ++loadVersion;
    const target = server;
    if (!isSilent) {
      isLoading = true;
      needsSignIn = false;
      setting = null;
    }
    errorText = null;
    try {
      if (target !== 'us' && !(await isAuthenticated(target))) {
        if (version === loadVersion) {
          needsSignIn = true;
        }
        return;
      }
      const result = await fetchModelSetting(target);
      if (version === loadVersion) {
        setting = result;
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
      }
    }
  }

  /**
   * 换模型或恢复默认：等 yado_ai 试用完，通过了就显示新的设置。
   *
   * @param next 新模型 ID；null 是恢复默认
   */
  async function apply(next: string | null): Promise<void> {
    if (busyAction !== null) {
      return;
    }
    const target = server;
    const version = loadVersion;
    busyAction = next === null ? 'reset' : 'switch';
    errorText = null;
    noticeText = null;
    try {
      const result = await updateModel(target, next);
      if (version !== loadVersion) {
        return;
      }
      setting = result;
      draft = '';
      noticeText =
        next === null
          ? `已恢复默认，现在用 ${result.current.modelId}，几秒内生效`
          : `已换成 ${result.current.modelId}，几秒内生效`;
    } catch (error) {
      if (version !== loadVersion) {
        return;
      }
      if (error instanceof ApiError && error.code === 'MODEL_PROBE_FAILED') {
        errorText = `试用没通过，模型没换：${error.message}`;
      } else if (isUnauthorized(error)) {
        needsSignIn = true;
      } else {
        errorText = describeAiError(error, target);
      }
    } finally {
      busyAction = null;
    }
  }

  /** 恢复默认前确认一次 */
  function resetToFallback(fallbackModelId: string): void {
    if (window.confirm(`清掉管理端的设置，恢复成默认的 ${fallbackModelId}？`)) {
      void apply(null);
    }
  }

  // 切换服务器时清掉输入和提示，重新加载
  $effect(() => {
    void server;
    untrack(() => {
      draft = '';
      noticeText = null;
      void reload();
    });
  });

  onMount(() => {
    // 回到页面时在后台刷新，期间可能在别处换过
    const onVisible = (): void => {
      if (document.visibilityState === 'visible' && busyAction === null) {
        void reload(true);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  });
</script>

<section class="page">
  <header class="page-header wraps">
    <div class="page-title">
      <h1>AI 模型</h1>
      <p class="page-sub">
        {IS_DEV_ENV
          ? 'dev 环境（mini）的 AI 用哪个模型；dev 和广州一样用阿里云百炼，可以在这里换，不影响线上'
          : '各 App 的 AI 用哪个模型；广州用阿里云百炼，可以在这里换，美国只能看'}
      </p>
    </div>
    <div class="filters">
      {#if HAS_SERVER_SWITCH}
        <div class="segmented" role="group" aria-label="服务器">
          {#each SERVERS as option (option.id)}
            <button type="button" aria-pressed={server === option.id} onclick={() => setServer(option.id)}>
              {option.name}
            </button>
          {/each}
        </div>
      {/if}
      <button class="btn" type="button" onclick={() => void reload()} disabled={isLoading || busyAction !== null}>
        刷新
      </button>
    </div>
  </header>

  {#if errorText !== null}
    <p class="error-banner">{errorText}</p>
  {/if}
  {#if noticeText !== null}
    <p class="ok-banner">{noticeText}</p>
  {/if}

  {#if needsSignIn}
    <div class="empty sign-in">
      <p>
        {#if server === 'us'}
          模型设置在 AI 服务上，要重新登录一次才能看
        {:else}
          {serverName(server)}的模型设置要用{serverName(server)}的管理员账号再登录一次
        {/if}
      </p>
      <button class="btn btn-primary" type="button" onclick={() => void signIn(server)}>登录{serverName(server)}</button>
    </div>
  {:else if isLoading}
    <p class="empty">加载中…</p>
  {:else if setting !== null}
    {@const current = setting.current}
    <div class="card current">
      <span class="muted">{serverName(server)}现在用</span>
      <span class="model-id">{current.modelId}</span>
      <div class="inline-row">
        <span class="pill">{sourceLabel(current.source)}</span>
        {#if current.updatedAt !== null}
          <time
            class="muted updated"
            datetime={current.updatedAt}
            title="{formatFullTime(current.updatedAt)}{current.updatedBy === null ? '' : `，由 ${current.updatedBy} 设置`}"
          >
            {formatTime(current.updatedAt)} 设置
          </time>
        {/if}
      </div>
      {#if setting.isSwitchable && current.source === 'console'}
        <div class="btn-row">
          <button
            class="btn"
            type="button"
            disabled={busyAction !== null}
            onclick={() => resetToFallback(setting?.fallbackModelId ?? '')}
          >
            {busyAction === 'reset' ? '正在恢复…' : `恢复默认（${setting.fallbackModelId}）`}
          </button>
        </div>
      {/if}
    </div>

    {#if !setting.isSwitchable}
      <p class="muted">美国用 OpenRouter，模型写在 yado_ai 的代码里，这里不能切换。</p>
    {:else}
      <form
        class="card form"
        onsubmit={(event) => {
          event.preventDefault();
          if (isDraftValid && !isSameAsCurrent) {
            void apply(modelId);
          }
        }}
      >
        <h2>换模型</h2>
        <p class="muted hint">
          只能选百炼自己托管的模型；切换前会自动试一次调用工具和看图，通过才生效，几秒内生效，不用重启。
        </p>
        <input
          type="search"
          aria-label="搜索或填写模型 ID"
          placeholder="搜索，或直接填模型 ID"
          autocomplete="off"
          spellcheck="false"
          bind:value={draft}
          disabled={busyAction !== null}
        />
        {#if modelId !== '' && !isDraftValid}
          <p class="invalid">模型 ID 只能有小写字母、数字、点和横线，不能有 /</p>
        {/if}
        {#if setting.available.length === 0}
          <p class="muted hint">没列出可选的模型（百炼没查到），可以直接填模型 ID</p>
        {:else if matches.length === 0 && isDraftValid}
          <p class="muted hint">列表里没有「{modelId}」，确定百炼有这个模型就直接点切换</p>
        {:else if matches.length > 0}
          <ul class="list choices" aria-label="可选的模型">
            {#each matches as id (id)}
              <li>
                <button
                  class="choice"
                  type="button"
                  aria-pressed={id === modelId}
                  disabled={busyAction !== null}
                  onclick={() => (draft = id)}
                >
                  <span class="choice-id">{id}</span>
                  {#if id === current.modelId}<span class="pill">正在用</span>{/if}
                </button>
              </li>
            {/each}
          </ul>
        {/if}
        <div class="form-actions">
          {#if busyAction === 'switch'}
            <span class="muted probing">正在试用 {modelId}，要几秒…</span>
          {/if}
          <button
            class="btn btn-primary"
            type="submit"
            disabled={busyAction !== null || !isDraftValid || isSameAsCurrent}
          >
            {busyAction === 'switch' ? '正在试用模型…' : '切换'}
          </button>
        </div>
      </form>
    {/if}
  {/if}
</section>

<style>
  .current {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 20px;
  }

  .model-id {
    font-family: var(--font-mono);
    font-size: 26px;
    font-weight: 600;
    letter-spacing: -0.01em;
    overflow-wrap: anywhere;
  }

  .updated {
    font-size: 13px;
  }

  .hint {
    font-size: 13px;
  }

  .invalid {
    color: var(--danger);
    font-size: 13px;
  }

  .choices {
    max-height: 320px;
    overflow-y: auto;
    box-shadow: none;
  }

  .choice {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    padding: 8px 12px;
    border: 0;
    background: transparent;
    text-align: left;
    cursor: pointer;
  }

  .choice:hover:not(:disabled) {
    background: var(--surface-hover);
  }

  .choice[aria-pressed='true'] {
    background: var(--surface-sunken);
    font-weight: 600;
  }

  .choice:disabled {
    cursor: default;
  }

  .choice-id {
    min-width: 0;
    font-family: var(--font-mono);
    font-size: 13px;
    overflow-wrap: anywhere;
  }

  .probing {
    align-self: center;
    margin-right: auto;
    font-size: 13px;
  }
</style>
