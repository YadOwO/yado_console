<script lang="ts">
  /**
   * 写一条公告：左边填，右边预览，确认后发布。
   *
   * 发布后不能改、不能删，所以先预览、再确认。选了两台服务器时同一个公告 ID 先后发到两台，
   * 哪台没成功就只重试哪台；有一台已经发出去后内容锁住，免得两台不一样。
   * 断网或服务器出错（5xx）时不知道发没发出去，内容也锁住，只能原样重试：同一 ID 重发返回原来那条，改了不会生效。
   * 点名发送只能选一台：两台的账号互不相通。
   */
  import { isAuthenticated } from '../../lib/auth';
  import { HAS_SERVER_SWITCH, SERVERS, serverName, type ServerId } from '../../lib/config';
  import { ApiError, errorMessage } from '../../lib/http';
  import { fetchMemberships } from '../memberships/api';
  import {
    APP_PAGES,
    giftText,
    LANGUAGES,
    MAX_RECIPIENTS,
    publishAnnouncement,
    resolveUsers,
    TYPE_LABELS,
    type Action,
    type AnnouncementType,
    type Appearance,
    type IContent,
    type IResolvedUsers,
    type Language,
  } from './api';
  import { groupClips, uploadClips } from './clips';
  import Preview from './Preview.svelte';

  interface IProps {
    /** 打开时选中的服务器 */
    server: ServerId;
    /** 全部发完 */
    onDone: () => void;
    /** 不写了 */
    onCancel: () => void;
  }

  const { server, onDone, onCancel }: IProps = $props();

  const PRODUCT = 'yadoa';
  const TYPES: readonly AnnouncementType[] = ['feature', 'notice', 'greeting', 'gift'];
  /** 通知、祝福、礼物默认多少天后结束，免得很久没打开 App 的人回来还看到旧通知、过了节的祝福 */
  const DEFAULT_DAYS = 14;

  /** 这条公告的 ID，重试时不变，不会多发一条 */
  const id = crypto.randomUUID();

  let type = $state<AnnouncementType>('feature');
  // svelte-ignore state_referenced_locally
  let targets = $state<ServerId[]>([server]);
  let texts = $state<Record<Language, { title: string; body: string }>>({
    'zh-Hans': { title: '', body: '' },
    'zh-Hant': { title: '', body: '' },
    en: { title: '', body: '' },
  });
  let files = $state<File[]>([]);
  let fileInput = $state<HTMLInputElement>();
  let actionKind = $state<'none' | Action['kind']>('none');
  let page = $state(APP_PAGES[0]?.id ?? '');
  let url = $state('');
  let hasGift = $state(false);
  let gift = $state({ points: 0, pointsValidDays: 30, membershipDays: 0, allowsNewAccounts: false });
  let minVersion = $state('');
  let endsAt = $state('');
  /** 自动填的结束时间，换成「新功能」时只清掉它，不动手填的 */
  let defaultEndsAt = '';
  let isTargeted = $state(false);
  let names = $state('');
  let resolved = $state<IResolvedUsers | null>(null);
  let previewLanguage = $state<Language>('zh-Hans');
  let previewAppearance = $state<Appearance>('light');
  let isConfirming = $state(false);
  let isBusy = $state(false);
  let errorText = $state<string | null>(null);
  /** 已经发成功的服务器 */
  let published = $state<ServerId[]>([]);
  /** 发布请求发出去了、但不知道结果的服务器（断网或 5xx），公告可能已经生效 */
  let unsure = $state<ServerId[]>([]);
  /** 有已经发出去或可能发出去的，内容不能再改 */
  const isLocked = $derived(published.length > 0 || unsure.length > 0);

  const grouped = $derived(groupClips(files));
  const sendsGift = $derived(type === 'gift' || (hasGift && type !== 'feature'));
  const primary = $derived(sendsGift ? '领取' : { none: null, page: '去看看', web: '查看详情' }[actionKind]);
  const previewClip = $derived.by(() => {
    const find = (language: Language, appearance: Appearance) =>
      grouped.clips.find((clip) => clip.language === language && clip.appearance === appearance)?.video;
    const inLanguage = (language: Language) => find(language, previewAppearance) ?? find(language, 'light');
    return inLanguage(previewLanguage) ?? (previewLanguage === 'zh-Hant' ? inLanguage('zh-Hans') : undefined);
  });
  const previewText = $derived(
    previewLanguage === 'zh-Hant' && texts['zh-Hant'].title.trim() === '' ? texts['zh-Hans'] : texts[previewLanguage],
  );

  /** 是不是范围内的整数；数字框清空后的值是 null，也算不是 */
  function isWhole(value: number, min: number, max: number): boolean {
    return Number.isInteger(value) && value >= min && value <= max;
  }

  /** 还差什么；都齐了为 null */
  const problem = $derived.by(() => {
    if (texts['zh-Hans'].title.trim() === '') return '还没写简体标题';
    for (const { id: language, name } of LANGUAGES) {
      const { title, body } = texts[language];
      if (title.trim() === '' && body.trim() !== '') return `${name}写了正文，还缺标题`;
      if (type === 'notice' && title.trim() !== '' && body.trim() === '') return `通知要写清楚，${name}还缺正文`;
    }
    if (type === 'feature' && minVersion.trim() === '') return '新功能要填最低版本';
    if (minVersion.trim() !== '' && !/^\d+(\.\d+){0,2}$/.test(minVersion.trim())) return '版本号要像 1.8 或 1.8.1';
    if (!sendsGift && actionKind === 'web' && !url.trim().startsWith('https://')) return '网页地址要以 https:// 开头';
    if (sendsGift && !isWhole(gift.points, 0, 2000)) return '点数要填 0 到 2000 的整数';
    if (sendsGift && !isWhole(gift.pointsValidDays, 1, 366)) return '点数有效天数要填 1 到 366 的整数';
    if (sendsGift && !isWhole(gift.membershipDays, 0, 366)) return '会员天数要填 0 到 366 的整数';
    if (sendsGift && gift.points <= 0 && gift.membershipDays <= 0) return '点数和会员天数至少送一样';
    if (endsAt !== '' && new Date(endsAt) <= new Date()) return '结束时间已经过了';
    if (grouped.problem !== null) return grouped.problem;
    if (targets.length === 0) return '还没选发到哪台服务器';
    if (isTargeted && targets.length > 1) return '指定用户时只能选一台服务器，两台的账号不通用';
    if (isTargeted && (resolved === null || resolved.found.length === 0)) return '还没核对名单';
    if (isTargeted && resolved !== null && resolved.found.length > MAX_RECIPIENTS) {
      return `名单有 ${resolved.found.length} 人，一条最多发给 ${MAX_RECIPIENTS} 人，请分几条发`;
    }
    return null;
  });

  /** 发布前那句「发到哪、给谁看」 */
  const summary = $derived(
    [
      `发到${targets.map(serverName).join('和')}`,
      isTargeted ? `只给名单里的 ${resolved?.found.length ?? 0} 个用户` : type === 'feature' ? '给更新上来的老用户' : '给所有人',
      minVersion.trim() === '' ? '' : `${minVersion.trim()} 以上才弹`,
      texts.en.title.trim() === '' ? '英文用户看不到' : '',
      sendsGift ? `每人送 ${giftText(gift)}` : '',
    ]
      .filter((part) => part !== '')
      .join('，'),
  );

  /** 换类型时带上这类的默认值，去掉上一类自动填的；结束时间只在从「新功能」换出来时自动填，其他类型之间换不会把用户清空的填回去 */
  function selectType(next: AnnouncementType): void {
    const previous = type;
    type = next;
    if (previous === 'feature' && next !== 'feature' && endsAt === '') {
      const date = new Date(Date.now() + DEFAULT_DAYS * 86_400_000);
      // datetime-local 要本地时间，先扣掉时差再截
      defaultEndsAt = new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
      endsAt = defaultEndsAt;
    } else if (next === 'feature' && endsAt !== '' && endsAt === defaultEndsAt) {
      endsAt = '';
    }
  }

  function toggleTarget(target: ServerId): void {
    targets = targets.includes(target) ? targets.filter((item) => item !== target) : [...targets, target];
    resolved = null;
  }

  /** 选了视频和图片：换掉原来选的；没选就关掉选择框时保留原来的 */
  function chooseFiles(event: Event & { currentTarget: HTMLInputElement }): void {
    const input = event.currentTarget;
    // 先抄出来再清空，清空后 input.files 就没了
    const chosen = [...(input.files ?? [])];
    // 清掉选择，下次选同名文件也能触发
    input.value = '';
    if (chosen.length > 0) {
      files = chosen;
    }
  }

  /** 做一件要联网的事，出错时显示原因 */
  async function run(task: () => Promise<void>): Promise<void> {
    isBusy = true;
    errorText = null;
    try {
      await task();
    } catch (error) {
      errorText = errorMessage(error);
    } finally {
      isBusy = false;
    }
  }

  /** 核对名单：每行一个邮箱、用户名或用户 ID */
  function checkNames(): Promise<void> {
    return run(async () => {
      const target = targets[0];
      const entries = [...new Set(names.split(/[\s,，;；]+/).filter((name) => name !== ''))];
      if (target !== undefined && entries.length > 0) {
        resolved = await resolveUsers(target, entries);
      }
    });
  }

  /** 把当前有效会员的用户 ID 填进名单 */
  function fillMembers(): Promise<void> {
    return run(async () => {
      const target = targets[0];
      if (target === undefined) {
        return;
      }
      const ids: string[] = [];
      for (let hasMore = true; hasMore; ) {
        const query = { status: 'active', period: 'all', billingKind: 'all', environment: 'Production', limit: 200, offset: ids.length } as const;
        const data = await fetchMemberships(target, query);
        ids.push(...data.items.map((item) => item.userId));
        hasMore = data.hasMore && data.items.length > 0;
      }
      names = [...new Set(ids)].join('\n');
      resolved = null;
    });
  }

  /** 发布请求失败后，按错误更新这台的结果是不是未知 */
  function trackUnsure(target: ServerId, error: unknown): void {
    if (!(error instanceof ApiError)) {
      return;
    }
    if (error.status === 0 || error.status >= 500) {
      if (!unsure.includes(target)) {
        unsure = [...unsure, target];
      }
    } else if (error.status === 400 || error.status === 409) {
      // 服务器明确拒绝，说明那边没有这条
      unsure = unsure.filter((item) => item !== target);
    }
  }

  /** 发到还没成功的服务器 */
  function publish(): Promise<void> {
    return run(async () => {
      const pending = targets.filter((item) => !published.includes(item));
      // 发之前先看要发的几台都登录了没有：发出去一台内容就锁住，不能等发到一半才发现另一台没登录
      const signedOut: ServerId[] = [];
      for (const target of pending) {
        if (!(await isAuthenticated(target))) {
          signedOut.push(target);
        }
      }
      if (signedOut.length > 0) {
        const missing = signedOut.map(serverName).join('和');
        throw new Error(`还没登录${missing}，先在新标签页打开公告页、切到${missing}登录，再回来点发布`);
      }
      const content: Partial<Record<Language, { title: string; body: string | null }>> = {};
      for (const { id: language } of LANGUAGES) {
        const title = texts[language].title.trim();
        if (title !== '') {
          content[language] = { title, body: texts[language].body.trim() || null };
        }
      }
      const failures: string[] = [];
      for (const target of pending) {
        try {
          const media: IContent['media'] = await uploadClips(target, PRODUCT, grouped.clips);
          try {
            await publishAnnouncement(target, {
              id,
              product: PRODUCT,
              type,
              texts: { ...content, 'zh-Hans': content['zh-Hans'] ?? { title: '', body: null } },
              media,
              action: sendsGift || actionKind === 'none' ? null : actionKind === 'page' ? { kind: 'page', page } : { kind: 'web', url: url.trim() },
              gift: sendsGift ? { ...gift } : null,
              minVersion: minVersion.trim() || null,
              endsAt: endsAt === '' ? null : new Date(endsAt).toISOString(),
              recipients: isTargeted ? (resolved?.found.map((user) => user.userId) ?? []) : null,
            });
          } catch (error) {
            trackUnsure(target, error);
            throw error;
          }
          unsure = unsure.filter((item) => item !== target);
          published = [...published, target];
        } catch (error) {
          const hint = unsure.includes(target) ? '（可能已经发出去了，内容先锁住，点重试不会重复发）' : '';
          failures.push(`${serverName(target)}没发出去：${errorMessage(error)}${hint}`);
        }
      }
      if (failures.length > 0) {
        throw new Error([...published.map((item) => `${serverName(item)}已发`), ...failures].join('；'));
      }
      onDone();
    });
  }
</script>

<div class="card composer">
  <fieldset class="form" disabled={isBusy || isConfirming || isLocked}>
    <div class="form-row">
      <span>类型</span>
      <div>
        <div class="segmented" role="group" aria-label="类型">
          {#each TYPES as option (option)}
            <button type="button" aria-pressed={type === option} onclick={() => selectType(option)}>{TYPE_LABELS[option]}</button>
          {/each}
        </div>
      </div>
    </div>
    {#if HAS_SERVER_SWITCH}
      <div class="form-row">
        <span>发到</span>
        <div class="inline">
          {#each SERVERS as option (option.id)}
            <label><input type="checkbox" checked={targets.includes(option.id)} onchange={() => toggleTarget(option.id)} /> {option.name}</label>
          {/each}
        </div>
      </div>
    {/if}
    {#each LANGUAGES as { id: language, name } (language)}
      <div class="form-row">
        <span>{name}</span>
        <input bind:value={texts[language].title} maxlength="60" aria-label="{name}标题" placeholder={language === 'zh-Hans' ? '标题' : language === 'zh-Hant' ? '标题，不填就显示简体' : '标题，不填就不给英文用户'} />
      </div>
      <div class="form-row">
        <span></span>
        <textarea bind:value={texts[language].body} maxlength="300" rows="2" aria-label="{name}正文" placeholder="正文，一句短话"></textarea>
      </div>
    {/each}
    <div class="form-row">
      <span>视频和图片</span>
      <div>
        <div class="inline">
          <button class="btn" type="button" onclick={() => fileInput?.click()}>{files.length > 0 ? '重新选' : '选文件'}</button>
          {#if files.length > 0}
            <span class="muted file-names">{files.map((file) => file.name).join('、')}</span>
            <button class="btn" type="button" onclick={() => (files = [])}>清除</button>
          {/if}
          <input bind:this={fileInput} type="file" multiple accept="video/mp4,image/png,image/jpeg" hidden onchange={chooseFiles} />
        </div>
        <small class="muted">可不选。一次全选，按文件名认，如 zh-Hans-light.mp4 和 zh-Hans-light.png</small>
      </div>
    </div>
    {#if type === 'greeting' || type === 'notice'}
      <label class="form-row"><span>送礼物</span><span><input type="checkbox" bind:checked={hasGift} /> 按钮换成「领取」</span></label>
    {/if}
    {#if sendsGift}
      <div class="form-row">
        <span>送什么</span>
        <div>
          <div class="inline">
            <input class="narrow" type="number" min="0" max="2000" bind:value={gift.points} aria-label="点数" /> 点，
            <input class="narrow" type="number" min="1" max="366" bind:value={gift.pointsValidDays} aria-label="点数有效天数" /> 天内有效
            <input class="narrow" type="number" min="0" max="366" bind:value={gift.membershipDays} aria-label="会员天数" /> 天会员
          </div>
          {#if gift.membershipDays > 0}
            <small class="muted">会员只有功能，不带每月 300 点，要送点数单独填。正在订阅的人，天数存到订阅结束后再算</small>
          {/if}
        </div>
      </div>
      <label class="form-row">
        <span>新账号</span>
        <span><input type="checkbox" bind:checked={gift.allowsNewAccounts} /> 发布后才注册的也能领（可能有人反复注册来领）</span>
      </label>
    {:else}
      <div class="form-row">
        <span>按钮</span>
        <div class="inline">
          <select bind:value={actionKind} aria-label="按钮去哪">
            <option value="none">只有「知道了」</option>
            <option value="page">去 App 里的页面</option>
            <option value="web">打开网页</option>
          </select>
          {#if actionKind === 'page'}
            <select bind:value={page} aria-label="App 里的页面">
              {#each APP_PAGES as option (option.id)}<option value={option.id}>{option.name}</option>{/each}
            </select>
          {:else if actionKind === 'web'}
            <input bind:value={url} type="url" aria-label="网页地址" placeholder="https://" />
          {/if}
        </div>
      </div>
    {/if}
    <label class="form-row">
      <span>最低版本</span>
      <input class="narrow" bind:value={minVersion} placeholder={type === 'feature' ? '如 1.8' : '不限'} />
    </label>
    <label class="form-row"><span>结束时间</span><input type="datetime-local" bind:value={endsAt} /></label>
    <label class="form-row"><span>指定用户</span><span><input type="checkbox" bind:checked={isTargeted} /> 只发给名单里的人（要登录才收得到）</span></label>
    {#if isTargeted}
      <div class="form-row">
        <span>名单</span>
        <div>
          <textarea bind:value={names} oninput={() => (resolved = null)} rows="4" aria-label="名单" placeholder="邮箱、用户名或用户 ID，一行一个，最多 {MAX_RECIPIENTS} 个"></textarea>
          <div class="inline">
            <button class="btn" type="button" onclick={() => void checkNames()}>核对名单</button>
            <button class="btn" type="button" onclick={() => void fillMembers()}>填入有效会员</button>
            {#if resolved !== null}
              <span class="muted">找到 {resolved.found.length} 人{resolved.missing.length > 0 ? `，找不到：${resolved.missing.join('、')}` : ''}</span>
            {/if}
          </div>
        </div>
      </div>
    {/if}
  </fieldset>

  <div class="form">
    <div class="inline">
      <select bind:value={previewLanguage} aria-label="预览语言">
        {#each LANGUAGES as option (option.id)}<option value={option.id}>{option.name}</option>{/each}
      </select>
      <select bind:value={previewAppearance} aria-label="预览外观"><option value="light">浅色</option><option value="dark">深色</option></select>
    </div>
    {#if previewLanguage === 'en' && texts.en.title.trim() === ''}
      <p class="muted">没填英文，英文用户看不到这条</p>
    {:else}
      <Preview {type} title={previewText.title} body={previewText.body} video={previewClip} {primary} gift={sendsGift ? giftText(gift) : ''} appearance={previewAppearance} />
    {/if}
  </div>
</div>

{#if errorText !== null}<p class="error-banner">{errorText}</p>{/if}
{#if isConfirming}
  <p class="ok-banner">{summary}。发布后不能修改，只能停用。</p>
{/if}
<div class="btn-row">
  {#if !isConfirming && problem !== null}<span class="muted">{problem}</span>{/if}
  {#if isLocked}
    <button class="btn" type="button" disabled={isBusy} onclick={onDone}>{published.length > 0 ? '先不管没成功的' : '回列表看看'}</button>
  {:else}
    <button class="btn" type="button" disabled={isBusy} onclick={() => (isConfirming ? (isConfirming = false) : onCancel())}>
      {isConfirming ? '再改改' : '取消'}
    </button>
  {/if}
  <button class="btn btn-primary" type="button" disabled={isBusy || problem !== null} onclick={() => (isConfirming ? void publish() : (isConfirming = true))}>
    {isBusy ? '请稍等…' : isLocked ? '重试没成功的' : isConfirming ? '确认发布' : '发布'}
  </button>
</div>

<style>
  .composer {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
  }

  fieldset {
    min-width: 0;
    border: 0;
  }

  /* 文件名可能很长，手机上要能断开 */
  .file-names {
    overflow-wrap: anywhere;
  }

  @media (max-width: 960px) {
    .composer {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
