<script lang="ts">
  /**
   * 写一条公告：左边填，右边预览，确认后发布；没写完可以存草稿。打开 agent 或自己存的草稿时先填好。
   *
   * 发布后不能改、不能删，所以先预览、再确认。选了两台服务器时同一个公告 ID 先后发到两台，
   * 哪台没成功就只重试哪台；有一台已经发出去后内容锁住，免得两台不一样。
   * 断网或服务器出错（5xx）时不知道发没发出去，内容也锁住，只能原样重试：同一 ID 重发返回原来那条，改了不会生效。
   * 点名发送只能选一台：两台的账号互不相通。
   *
   * 发给用户之前必须先试发给自己（默认 yado）在手机上看过，后端也会查；试发后改了内容就要重新试发。
   * 试发完自动存草稿，关掉页面去看手机，回来接着发。
   */
  import { untrack } from 'svelte';

  import { isAuthenticated } from '../../lib/auth';
  import { HAS_SERVER_SWITCH, SERVERS, serverName, type ServerId } from '../../lib/config';
  import { ApiError, errorMessage } from '../../lib/http';
  import { pollWhileVisible } from '../../lib/poll';
  import { fetchMemberships } from '../memberships/api';
  import {
    APP_PAGES,
    DEFAULT_TRIAL_USER,
    deleteDraft,
    fetchReceipts,
    giftText,
    LANGUAGES,
    MAX_RECIPIENTS,
    MAX_TRIAL_RECIPIENTS,
    primaryLabel,
    publishAnnouncement,
    resolveUsers,
    saveDraft,
    stopAnnouncement,
    TYPE_LABELS,
    type Action,
    type AnnouncementType,
    type IAnnouncement,
    type IDraft,
    type IDraftContent,
    type IPublishRequest,
    type IResolvedUsers,
    type Language,
  } from './api';
  import { groupClips, uploadClips } from './clips';
  import PreviewPane from './PreviewPane.svelte';

  interface IProps {
    /** 打开时选中的服务器 */
    server: ServerId;
    /** 接着写的草稿；没有时从空白开始 */
    draft: IDraft | null;
    /** 全部发完或存好草稿；warning 是事情办成了、但还要让人知道的问题 */
    onDone: (warning?: string) => void;
    /** 不写了 */
    onCancel: () => void;
  }

  const { server, draft, onDone, onCancel }: IProps = $props();

  const PRODUCT = 'yadoa';
  const TYPES: readonly AnnouncementType[] = ['feature', 'notice', 'greeting', 'gift'];
  /** 通知、祝福、礼物默认多少天后结束，免得很久没打开 App 的人回来还看到旧通知、过了节的祝福 */
  const DEFAULT_DAYS = 14;
  /** 版本先填这个：1.8 才开始有公告弹窗，更早的版本本来就收不到 */
  const DEFAULT_MIN_VERSION = '1.8';

  /** datetime-local 输入框要的本地时间：先扣掉时差再截 */
  function toLocalInput(date: Date): string {
    return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  }

  // 草稿只在打开时读一次，之后以表单里的为准；换一份草稿时列表页会重新建这个组件
  // svelte-ignore state_referenced_locally
  const initial = draft;
  // svelte-ignore state_referenced_locally
  const initialTargets = initial === null ? [server] : SERVERS.map((item) => item.id).filter((item) => initial.targets.includes(item));

  /** 隔多久看一次试发的弹出来没有 */
  const SEEN_POLL_MS = 5000;

  /** 这条公告的 ID，重试时不变，不会多发一条；草稿用草稿的 ID，同一份草稿也不会发出两条 */
  const id = initial?.id ?? crypto.randomUUID();

  /** 草稿里一种语言的文字 */
  const textOf = (language: Language) => ({ title: initial?.texts[language]?.title ?? '', body: initial?.texts[language]?.body ?? '' });

  let type = $state<AnnouncementType>(initial?.type ?? 'feature');
  let targets = $state<ServerId[]>(initialTargets);
  let texts = $state<Record<Language, { title: string; body: string }>>({
    'zh-Hans': textOf('zh-Hans'),
    'zh-Hant': textOf('zh-Hant'),
    en: textOf('en'),
  });
  /** 草稿里已经传好的视频和图片；重新选文件或清除后不再用 */
  let savedMedia = $state(initial?.media ?? null);
  let files = $state<File[]>([]);
  let fileInput = $state<HTMLInputElement>();
  let actionKind = $state<'none' | Action['kind']>(initial?.action?.kind ?? 'none');
  let page = $state(initial?.action?.kind === 'page' ? initial.action.page : (APP_PAGES[0]?.id ?? ''));
  let url = $state(initial?.action?.kind === 'web' ? initial.action.url : '');
  let hasGift = $state((initial?.gift ?? null) !== null);
  let gift = $state(initial?.gift ?? { points: 0, pointsValidDays: 30, membershipDays: 0, allowsNewAccounts: false });
  /** 新功能是哪一版开始有的；其他类型所有版本都弹，不用填 */
  let minVersion = $state(initial?.minVersion ?? DEFAULT_MIN_VERSION);
  let endsAt = $state(initial?.endsAt ? toLocalInput(new Date(initial.endsAt)) : '');
  /** 自动填的结束时间，换成「新功能」时只清掉它，不动手填的 */
  let defaultEndsAt = '';
  let isTargeted = $state(false);
  let names = $state('');
  let resolved = $state<IResolvedUsers | null>(null);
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
  const primary = $derived(primaryLabel(sendsGift, actionKind === 'none' ? null : actionKind));

  /** 是不是范围内的整数；数字框清空后的值是 null，也算不是 */
  function isWhole(value: number, min: number, max: number): boolean {
    return Number.isInteger(value) && value >= min && value <= max;
  }

  /** 把填的名单拆成一个个账号，去掉重复的：一行一个，也认空格、逗号、顿号、分号 */
  function splitNames(text: string): string[] {
    return [...new Set(text.split(/[\s,，、;；]+/).filter((name) => name !== ''))];
  }

  /** 内容还差什么，试发前就要补齐；都齐了为 null */
  const contentProblem = $derived.by(() => {
    if (texts['zh-Hans'].title.trim() === '') return '还没写简体标题';
    for (const { id: language, name } of LANGUAGES) {
      const { title, body } = texts[language];
      if (title.trim() === '' && body.trim() !== '') return `${name}写了正文，还缺标题`;
      if (type === 'notice' && title.trim() !== '' && body.trim() === '') return `通知要写清楚，${name}还缺正文`;
    }
    if (type === 'feature' && !/^\d+(\.\d+){0,2}$/.test(minVersion.trim())) return '功能从哪版开始有，要填像 1.8 或 1.8.1';
    if (!sendsGift && actionKind === 'web' && !url.trim().startsWith('https://')) return '网页地址要以 https:// 开头';
    if (sendsGift && !isWhole(gift.points, 0, 2000)) return '点数要填 0 到 2000 的整数';
    if (sendsGift && !isWhole(gift.pointsValidDays, 1, 366)) return '点数有效天数要填 1 到 366 的整数';
    if (sendsGift && !isWhole(gift.membershipDays, 0, 366)) return '会员天数要填 0 到 366 的整数';
    if (sendsGift && gift.points <= 0 && gift.membershipDays <= 0) return '点数和会员天数至少送一样';
    if (grouped.problem !== null) return grouped.problem;
    if (targets.length === 0) return '还没选发到哪台服务器';
    if (savedMedia !== null) {
      const missing = targets.find((target) => savedMedia?.[target] === undefined);
      if (missing !== undefined) return `草稿里的视频没传到${serverName(missing)}，重新选一次文件`;
    }
    return null;
  });

  /** 发给谁、什么时候结束还差什么，试发后再补也行；都齐了为 null */
  const audienceProblem = $derived.by(() => {
    if (endsAt !== '' && new Date(endsAt) <= new Date()) return '结束时间已经过了';
    if (isTargeted && targets.length > 1) return '指定用户时只能选一台服务器，两台的账号不通用';
    if (isTargeted && (resolved === null || resolved.found.length === 0)) return '还没核对名单';
    if (isTargeted && resolved !== null && resolved.found.length > MAX_RECIPIENTS) {
      return `名单有 ${resolved.found.length} 人，一条最多发给 ${MAX_RECIPIENTS} 人，请分几条发`;
    }
    return null;
  });

  /** 用户看到的内容；和试发时的一样才能正式发。发给谁、结束时间、版本不影响弹窗的样子，不算 */
  const contentKey = $derived(
    JSON.stringify([type, filledTexts(), files.length > 0 ? '新选的文件' : savedMedia, currentAction(), sendsGift ? gift : null]),
  );

  /** 每台服务器上试发的那条 */
  let trialIds = $state<IDraftContent['trialIds']>(initial?.trialIds ?? {});
  /** 已经被新试发换掉、还没停用的旧试发；中途失败时留着，下次试发再停 */
  let staleTrials: { target: ServerId; id: string }[] = [];
  /** 试发时的内容；草稿里记着试发过的，内容就是存下来的这份 */
  // svelte-ignore state_referenced_locally
  let triedKey = $state(Object.keys(trialIds).length > 0 ? contentKey : null);
  /** 试发给谁 */
  let trialNames = $state(DEFAULT_TRIAL_USER);
  /** 试发给的一个个账号 */
  const trialEntries = $derived(splitNames(trialNames));
  /** 每台上的试发，几个人里有几个人弹出来了；还没查到的没有 */
  let seen = $state<Partial<Record<ServerId, { shown: number; total: number }>>>({});

  /** 现在的内容在要发的每一台上都试发过了 */
  const isTried = $derived(targets.length > 0 && triedKey === contentKey && targets.every((target) => trialIds[target] !== undefined));

  /** 试发给谁填得对不对；对的为 null */
  const trialProblem = $derived.by(() => {
    if (trialEntries.length === 0) return '还没填试发给谁';
    return trialEntries.length > MAX_TRIAL_RECIPIENTS ? `试发最多 ${MAX_TRIAL_RECIPIENTS} 个人，现在是 ${trialEntries.length} 个` : null;
  });

  /** 还差什么；都齐了为 null */
  const problem = $derived(contentProblem ?? (isTried ? audienceProblem : trialProblem));

  /** 看试发的那条在手机上弹出来没有；没查到时保持原样，下次再看 */
  async function refreshSeen(): Promise<void> {
    for (const target of targets) {
      const trialId = trialIds[target];
      const known = seen[target];
      if (trialId === undefined || (known !== undefined && known.shown >= known.total)) {
        continue;
      }
      const receipts = await fetchReceipts(target, trialId, 'seen').catch(() => null);
      if (receipts !== null && trialIds[target] === trialId) {
        const { stats, recipientCount } = receipts.announcement;
        seen = { ...seen, [target]: { shown: stats.shown, total: recipientCount } };
      }
    }
  }

  $effect(() => {
    if (!isTried) {
      return;
    }
    void untrack(refreshSeen);
    return pollWhileVisible(() => void refreshSeen(), SEEN_POLL_MS);
  });

  /** 试发弹出来没有；发给几个人时写几个人看到了 */
  function seenText(target: ServerId): string {
    const { shown, total } = seen[target] ?? { shown: 0, total: 1 };
    if (total > 1) {
      return `${total} 人里 ${shown} 人弹出来了`;
    }
    return shown > 0 ? '弹出来了' : '还没弹出来';
  }

  /** 发布前那句「发到哪、给谁看」 */
  const summary = $derived(
    [
      `发到${targets.map(serverName).join('和')}`,
      isTargeted ? `只给名单里的 ${resolved?.found.length ?? 0} 个用户` : type === 'feature' ? `给从更早版本更新到 ${minVersion.trim()} 以上的人` : '给所有人',
      isTargeted && type === 'feature' ? `其中从更早版本更新到 ${minVersion.trim()} 以上的人才会弹` : '',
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
      defaultEndsAt = toLocalInput(new Date(Date.now() + DEFAULT_DAYS * 86_400_000));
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
      savedMedia = null;
    }
  }

  /** 不要视频了 */
  function clearMedia(): void {
    files = [];
    savedMedia = null;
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
      const entries = splitNames(names);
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

  /** 要用到的几台都登录了才往下走 */
  async function requireSignedIn(servers: readonly ServerId[]): Promise<void> {
    const signedOut: ServerId[] = [];
    for (const target of servers) {
      if (!(await isAuthenticated(target))) {
        signedOut.push(target);
      }
    }
    if (signedOut.length > 0) {
      const missing = signedOut.map(serverName).join('和');
      throw new Error(`还没登录${missing}，先在新标签页打开公告页、切到${missing}登录，再回来重试`);
    }
  }

  /** 写了标题的几种语言，去掉首尾空白 */
  function filledTexts(): Partial<Record<Language, { title: string; body: string | null }>> {
    const content: Partial<Record<Language, { title: string; body: string | null }>> = {};
    for (const { id: language } of LANGUAGES) {
      const title = texts[language].title.trim();
      const body = texts[language].body.trim() || null;
      if (title !== '') {
        content[language] = { title, body };
      }
    }
    return content;
  }

  /** 主按钮去哪 */
  function currentAction(): Action | null {
    if (sendsGift || actionKind === 'none') {
      return null;
    }
    return actionKind === 'page' ? { kind: 'page', page } : { kind: 'web', url: url.trim() };
  }

  /** 把新选的视频和图片传到勾上的几台，之后都用传好的这份；没选文件时不动 */
  async function uploadFiles(): Promise<void> {
    if (files.length === 0) {
      return;
    }
    if (grouped.problem !== null) {
      throw new Error(grouped.problem);
    }
    if (targets.length === 0) {
      throw new Error('有视频时要先选发到哪台服务器');
    }
    await requireSignedIn(targets);
    const media: NonNullable<IDraftContent['media']> = {};
    for (const target of targets) {
      media[target] = (await uploadClips(target, PRODUCT, grouped.clips)) ?? undefined;
    }
    savedMedia = media;
    files = [];
  }

  /** 把现在填的存成草稿 */
  async function storeDraft(): Promise<void> {
    const text = (language: Language) => ({ title: texts[language].title.trim(), body: texts[language].body.trim() || null });
    await saveDraft(id, {
      product: PRODUCT,
      type,
      targets,
      // 只写了正文的也存下来，和发布不一样
      texts: { 'zh-Hans': text('zh-Hans'), 'zh-Hant': text('zh-Hant'), en: text('en') },
      media: savedMedia,
      action: currentAction(),
      // 数字框清空后是 null，当 0 存
      gift: sendsGift ? { ...gift, points: gift.points || 0, pointsValidDays: gift.pointsValidDays || 0, membershipDays: gift.membershipDays || 0 } : null,
      minVersion: type === 'feature' ? minVersion.trim() || null : null,
      endsAt: endsAt === '' ? null : new Date(endsAt).toISOString(),
      trialIds: triedKey === contentKey ? trialIds : {},
    });
  }

  /** 存草稿：没写完也能存 */
  function saveAsDraft(): Promise<void> {
    return run(async () => {
      await uploadFiles();
      await storeDraft();
      onDone();
    });
  }

  /** 发布请求里除了发给谁以外的部分 */
  function requestFor(target: ServerId): Omit<IPublishRequest, 'id' | 'recipients' | 'isTrial' | 'trialId'> {
    const content = filledTexts();
    return {
      product: PRODUCT,
      type,
      texts: { ...content, 'zh-Hans': content['zh-Hans'] ?? { title: '', body: null } },
      media: savedMedia?.[target] ?? null,
      action: currentAction(),
      gift: sendsGift ? { ...gift } : null,
      minVersion: type === 'feature' ? minVersion.trim() || null : null,
      endsAt: endsAt === '' ? null : new Date(endsAt).toISOString(),
    };
  }

  /**
   * 试发给自己：要发的每一台各发一条，发完存草稿。
   *
   * 内容没变、上次只发成了一部分时，只补没发成的；内容变了，或 isAgain 要再看一遍时全部重发，并停掉上一次的，免得手机上弹出旧的。
   */
  function sendTrial(isAgain: boolean): Promise<void> {
    return run(async () => {
      await requireSignedIn(targets);
      // 先在每台都找到人再发，免得发了一半才发现另一台没有这个账号
      const recipients = new Map<ServerId, string[]>();
      for (const target of targets) {
        const { found, missing } = await resolveUsers(target, trialEntries);
        if (missing.length > 0) {
          throw new Error(`${serverName(target)}没有${missing.join('、')}这个账号，换一个再试发`);
        }
        recipients.set(target, found.map((user) => user.userId));
      }
      const isResend = isAgain || triedKey !== contentKey;
      await uploadFiles();
      if (isResend) {
        for (const { id: target } of SERVERS) {
          const old = trialIds[target];
          if (old !== undefined) {
            staleTrials.push({ target, id: old });
          }
        }
        trialIds = {};
        seen = {};
      }
      triedKey = contentKey;
      for (const target of targets.filter((item) => trialIds[item] === undefined)) {
        const sent = await publishAnnouncement(target, {
          ...requestFor(target),
          id: crypto.randomUUID(),
          recipients: recipients.get(target) ?? [],
          isTrial: true,
          trialId: null,
        });
        trialIds = { ...trialIds, [target]: sent.id };
      }
      await storeDraft();
      // 一台停不掉不影响其他台，留到下次试发再停
      const failures: string[] = [];
      for (const stale of [...staleTrials]) {
        try {
          await stopAnnouncement(stale.target, stale.id);
          staleTrials = staleTrials.filter((item) => item !== stale);
        } catch (error) {
          failures.push(`${serverName(stale.target)}：${errorMessage(error)}`);
        }
      }
      if (failures.length > 0) {
        throw new Error(
          `试发已经发出去了，但上一次试发的没停掉（${failures.join('；')}）。它只有试发账号看得到，一天后自己结束，也可以到公告列表里停用`,
        );
      }
    });
  }

  /** 公告里发布后不能改的内容，按固定顺序拼成一串用来比较；没有的都算 null，不受字段顺序和缺省写法影响 */
  function fingerprintOf(
    content: Pick<IPublishRequest, 'type' | 'texts' | 'media' | 'action' | 'gift' | 'minVersion' | 'endsAt'>,
  ): string {
    const { action } = content;
    return JSON.stringify([
      content.type,
      content.minVersion,
      content.endsAt === null ? null : new Date(content.endsAt).getTime(),
      action?.kind ?? null,
      action?.kind === 'page' ? action.page : null,
      action?.kind === 'web' ? action.url : null,
      content.gift === null
        ? null
        : [content.gift.points, content.gift.pointsValidDays, content.gift.membershipDays, content.gift.allowsNewAccounts],
      LANGUAGES.map(({ id: language }) => {
        const [text, clips] = [content.texts[language], content.media?.[language]];
        return [
          text?.title ?? null,
          text?.body ?? null,
          clips?.light.videoUrl ?? null,
          clips?.light.imageUrl ?? null,
          clips?.dark?.videoUrl ?? null,
          clips?.dark?.imageUrl ?? null,
        ];
      }),
    ]);
  }

  /** 服务器返回的是不是这次发的：同一份草稿早就发过时，返回的是原来那条，这次改的不会生效 */
  function isSameAsSent(result: IAnnouncement, sent: IPublishRequest): boolean {
    return fingerprintOf(result) === fingerprintOf(sent) && result.recipientCount === (sent.recipients?.length ?? 0);
  }

  /** 发到还没成功的服务器 */
  function publish(): Promise<void> {
    return run(async () => {
      const pending = targets.filter((item) => !published.includes(item));
      // 发之前先看要发的几台都登录了没有：发出去一台内容就锁住，不能等发到一半才发现另一台没登录
      await requireSignedIn(pending);
      const failures: string[] = [];
      for (const target of pending) {
        try {
          const body: IPublishRequest = {
            ...requestFor(target),
            id,
            recipients: isTargeted ? (resolved?.found.map((user) => user.userId) ?? []) : null,
            isTrial: false,
            trialId: trialIds[target] ?? null,
          };
          let result: IAnnouncement;
          try {
            result = await publishAnnouncement(target, body);
          } catch (error) {
            trackUnsure(target, error);
            throw error;
          }
          if (!isSameAsSent(result, body)) {
            throw new Error('这份草稿早就发过，用户看到的是当时的内容，这次改的没有生效。要发新的请重新写一条');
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
      // 试发时一定存过草稿
      try {
        await deleteDraft(id);
        onDone();
      } catch (error) {
        onDone(`公告已经发布，但草稿没删掉，请手动删：${errorMessage(error)}`);
      }
    });
  }
</script>

<div class="card with-preview">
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
          <button class="btn" type="button" onclick={() => fileInput?.click()}>{files.length > 0 || savedMedia !== null ? '重新选' : '选文件'}</button>
          {#if files.length > 0 || savedMedia !== null}
            <span class="muted file-names">{files.length > 0 ? files.map((file) => file.name).join('、') : '草稿里的视频已经传好'}</span>
            <button class="btn" type="button" onclick={clearMedia}>清除</button>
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
    {#if type === 'feature'}
      <label class="form-row">
        <span>从哪版开始有</span>
        <span class="inline">
          <input class="narrow" bind:value={minVersion} placeholder="如 1.8" />
          <small class="muted">只弹给从更早版本更新上来的人，这版之后才装的不弹</small>
        </span>
      </label>
    {/if}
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

  <PreviewPane
    {type}
    {texts}
    videoOf={(language, appearance) =>
      savedMedia === null
        ? grouped.clips.find((clip) => clip.language === language && clip.appearance === appearance)?.video
        : Object.values(savedMedia)[0]?.[language]?.[appearance]?.videoUrl}
    {primary}
    gift={sendsGift ? giftText(gift) : ''}
  />
</div>

{#if !isConfirming && !isLocked}
  <div class="card form">
    <div class="form-row">
      <span>试发给</span>
      <div>
        <textarea bind:value={trialNames} disabled={isBusy} rows="2" aria-label="试发给"></textarea>
        <small class="muted">用户名、邮箱或用户 ID，一行一个，最多 {MAX_TRIAL_RECIPIENTS} 个{trialEntries.length > 1 ? `，现在 ${trialEntries.length} 个` : ''}</small>
      </div>
    </div>
  </div>
{/if}
{#if errorText !== null}<p class="error-banner">{errorText}</p>{/if}
{#if isConfirming}
  <p class="ok-banner">
    {summary}。发布后不能修改，只能停用。{#if initial !== null && !isTargeted}<strong
        >这是从草稿打开的，草稿不会记住「指定用户」，这次不是只发给名单里的人。只想发给部分人，点「再改改」重新勾上并核对名单。</strong
      >{/if}
  </p>
{:else if isTried && !isLocked}
  <div class="card form">
    <p>
      已经试发，手机上：
      {#each targets as target (target)}
        <span class="status status-{(seen[target]?.shown ?? 0) > 0 ? 'resolved' : 'pending'}">{HAS_SERVER_SWITCH ? serverName(target) : ''}{seenText(target)}</span>
      {/each}
    </p>
    <small class="muted">
      把 App 划掉重开就会弹。{targets.length > 1 ? '手机上的账号在哪台，就只弹哪台的。' : ''}已经存成草稿，可以先关掉这一页。改了内容要重新试发；发给谁、结束时间、版本可以接着改
    </small>
  </div>
{/if}
<div class="btn-row">
  {#if !isConfirming && problem !== null}<span class="muted">{problem}</span>{/if}
  {#if isLocked}
    <button class="btn" type="button" disabled={isBusy} onclick={() => onDone()}>{published.length > 0 ? '先不管没成功的' : '回列表看看'}</button>
  {:else}
    <button class="btn" type="button" disabled={isBusy} onclick={() => (isConfirming ? (isConfirming = false) : onCancel())}>
      {isConfirming ? '再改改' : '取消'}
    </button>
    {#if !isConfirming}
      <button class="btn" type="button" disabled={isBusy} title="指定用户的名单不会存" onclick={() => void saveAsDraft()}>存草稿</button>
      {#if isTried}
        <button class="btn" type="button" disabled={isBusy || contentProblem !== null || trialProblem !== null} onclick={() => void sendTrial(true)}>再试发</button>
      {/if}
    {/if}
  {/if}
  {#if !isTried && !isLocked}
    <button class="btn btn-primary" type="button" disabled={isBusy || contentProblem !== null || trialProblem !== null} onclick={() => void sendTrial(false)}>
      {isBusy ? '请稍等…' : '先试发'}
    </button>
  {:else}
    <button class="btn btn-primary" type="button" disabled={isBusy || problem !== null} onclick={() => (isConfirming ? void publish() : (isConfirming = true))}>
      {isBusy ? '请稍等…' : isLocked ? '重试没成功的' : isConfirming ? '确认发布' : '看过了，发给用户'}
    </button>
  {/if}
</div>

<style>
  fieldset {
    min-width: 0;
    border: 0;
  }

  /* 文件名可能很长，手机上要能断开 */
  .file-names {
    overflow-wrap: anywhere;
  }
</style>
