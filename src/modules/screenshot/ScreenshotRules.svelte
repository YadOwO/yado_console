<script lang="ts">
  /**
   * 截图识别：芽豆账本一步一步怎么认付款截图，每一步用哪些规则，点开就能改；另一个标签管测试用的真实截图。
   *
   * 美国、广州各发各的，默认看广州，?server=us 看美国；测试截图几台共用。
   */
  import { untrack } from 'svelte';

  import { describeAiError } from '../../lib/ai';
  import { isAuthenticated } from '../../lib/auth';
  import { parseServer, withServer } from '../../lib/config';
  import { formatTime } from '../../lib/format';
  import { isUnauthorized } from '../../lib/http';
  import { navigate, queryParam } from '../../lib/router.svelte';
  import ServerSwitch from '../../lib/ServerSwitch.svelte';
  import SignInPrompt from '../../lib/SignInPrompt.svelte';
  import { fetchOverview, type IFlowField, type IOverview, type Prompts, type Rules, type RuleValue } from './api';
  import ConfigBar from './ConfigBar.svelte';
  import RuleField from './RuleField.svelte';
  import Samples from './Samples.svelte';

  /** 页面地址 */
  const PAGE_PATH = '/screenshot-rules';

  const server = $derived(parseServer(queryParam('server')));

  let overview = $state.raw<IOverview | null>(null);
  /** 正在改的两份；发布前只在这一页里 */
  let rules = $state.raw<Rules>({});
  let prompts = $state.raw<Prompts>({});
  let tab = $state<'flow' | 'samples'>('flow');
  let errorText = $state<string | null>(null);
  let needsSignIn = $state(false);
  /** 每次加载时递增；切换服务器后丢弃旧请求的结果 */
  let loadVersion = 0;

  async function load(): Promise<void> {
    const version = ++loadVersion;
    const target = server;
    overview = null;
    errorText = null;
    needsSignIn = false;
    try {
      if (target !== 'us' && !(await isAuthenticated(target))) {
        needsSignIn = version === loadVersion;
        return;
      }
      const next = await fetchOverview(target);
      if (version === loadVersion) {
        overview = next;
        rules = next.rules.content;
        prompts = next.prompts.content;
      }
    } catch (error) {
      if (version === loadVersion) {
        needsSignIn = isUnauthorized(error);
        errorText = needsSignIn ? null : describeAiError(error, target);
      }
    }
  }

  /** 按「page.paid」取一项 */
  function valueOf(source: Rules, field: IFlowField): RuleValue {
    const [section = '', key = ''] = field.path.split('.');
    return source[section]?.[key] ?? [];
  }

  /** 改一项，别的不动 */
  function setValue(field: IFlowField, value: RuleValue): void {
    const [section = '', key = ''] = field.path.split('.');
    rules = { ...rules, [section]: { ...rules[section], [key]: value } };
  }

  $effect(() => {
    void server;
    untrack(() => void load());
  });
</script>

<section class="page">
  <header class="page-header wraps">
    <div class="page-title">
      <h1>截图识别</h1>
      <p class="page-sub">芽豆账本怎么认付款截图。改完先测试，截图都认准才能发布；App 自动下载，下一张起用</p>
    </div>
    <div class="filters">
      <div class="segmented" role="group" aria-label="看什么">
        <button type="button" aria-pressed={tab === 'flow'} onclick={() => (tab = 'flow')}>识别流程</button>
        <button type="button" aria-pressed={tab === 'samples'} onclick={() => (tab = 'samples')}>测试截图</button>
      </div>
      <ServerSwitch {server} onSelect={(next) => navigate(withServer(PAGE_PATH, next), { replace: true })} />
    </div>
  </header>

  {#if errorText !== null}<p class="error-banner">{errorText}</p>{/if}

  {#if needsSignIn}
    <SignInPrompt {server} />
  {:else if overview === null}
    {#if errorText === null}<p class="empty">加载中…</p>{/if}
  {:else}
    {@const current = overview}
    {#if !current.agent.isOnline}
      <p class="error-banner">
        Mac 上认图的程序没连上{current.agent.seenAt === null ? '' : `，上次是 ${formatTime(current.agent.seenAt)}`}。能改规则，要等它连上才能测试
      </p>
    {/if}
    {#key server}
      <!-- 切到「测试截图」时流程只藏起来：正在跑的测试和展开的规则都留着 -->
      <div class="flow" hidden={tab !== 'flow'}>
        <div class="card rules-bar">
          <ConfigBar
            {server}
            kind="rules"
            label="识别规则"
            defaultLabel="App 自带的"
            config={current.rules}
            draft={rules}
            onReset={() => (rules = current.rules.content)}
            onUpdated={(next) => ((overview = next), (rules = next.rules.content))}
          />
        </div>
        <ol>
          {#each current.flow as step, index (step.title)}
            <li class="card">
              <span class="number">{index + 1}</span>
              <div class="step">
                <h2>{step.title}</h2>
                <p>{step.detail}</p>
                {#if step.otherwise !== null}<p class="muted">否则：{step.otherwise}</p>{/if}
                {#each step.fields as field (field.path)}
                  {@const value = valueOf(rules, field)}
                  <RuleField
                    {field}
                    {value}
                    isChanged={JSON.stringify(value) !== JSON.stringify(valueOf(current.rules.content, field))}
                    keyLabels={current.keyLabels}
                    onChange={(next) => setValue(field, next)}
                  />
                {/each}
                {#if step.usesPrompts}
                  {#each Object.entries(prompts) as [locale, text] (locale)}
                    <label class="form-row">
                      <span>{current.keyLabels[locale]}</span>
                      <textarea
                        maxlength={current.maxPromptLength}
                        value={text}
                        oninput={(event) => (prompts = { ...prompts, [locale]: event.currentTarget.value })}
                      ></textarea>
                    </label>
                  {/each}
                  <ConfigBar
                    {server}
                    kind="prompts"
                    label="给 AI 的说明"
                    defaultLabel="代码里的"
                    config={current.prompts}
                    draft={prompts}
                    onReset={() => (prompts = current.prompts.content)}
                    onUpdated={(next) => ((overview = next), (prompts = next.prompts.content))}
                  />
                {/if}
              </div>
            </li>
          {/each}
        </ol>
      </div>
      {#if tab === 'samples'}<Samples {server} options={current.options} />{/if}
    {/key}
  {/if}
</section>

<style>
  /* 改到哪一步都够得着测试和发布 */
  .rules-bar {
    position: sticky;
    top: 0;
    z-index: 1;
    max-height: 60vh;
    padding: 12px 16px;
    overflow: auto;
  }

  ol {
    display: flex;
    flex-direction: column;
    gap: 20px;
    margin: 20px 0 0;
    padding: 0;
    list-style: none;
  }

  li {
    position: relative;
    display: flex;
    gap: 12px;
    padding: 14px 16px;
  }

  /* 步骤之间的连线 */
  li + li::before {
    position: absolute;
    top: -21px;
    left: 27px;
    height: 20px;
    border-left: 2px solid var(--line-strong);
    content: '';
  }

  .number {
    flex-shrink: 0;
    width: 24px;
    border-radius: 50%;
    height: 24px;
    background: var(--primary);
    color: var(--on-primary);
    font-size: 13px;
    line-height: 24px;
    text-align: center;
  }

  .step {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
  }
</style>
