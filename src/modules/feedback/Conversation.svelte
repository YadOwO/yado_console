<script lang="ts">
  /**
   * 对话详情：一个用户在一个产品下的全部消息，按反馈单分段，可以回复和修改最新一单的状态。
   * 主动发起的对话一开始是空的，写第一条发出去用户才会看到；我们发的每条下面显示用户读了没有。
   *
   * 打开期间每 15 秒（页面可见时）拉一次最新消息，回到页面时立即拉一次。
   * 对话在哪套服务器由地址栏的 ?server= 决定（列表页生成链接时带上），默认的广州不写。
   */
  import { onMount, tick } from 'svelte';

  import { refreshBadges } from '../../lib/admin-status.svelte';
  import { signIn } from '../../lib/auth';
  import { DEFAULT_SERVER, parseServer, productName, serverName } from '../../lib/config';
  import { COPY_FEEDBACK_MS, copyText } from '../../lib/clipboard';
  import { formatFullTime, formatTime } from '../../lib/format';
  import { ApiError, errorMessage, isUnauthorized } from '../../lib/http';
  import { lookupAdminUsers } from '../../lib/hub';
  import { pollWhileVisible } from '../../lib/poll';
  import {
    diagnosticKindLabel,
    getConversation,
    listMessages,
    MESSAGE_MAX_LENGTH,
    sendReply,
    statusLabel,
    updateTicketStatus,
    uploadReplyImage,
    type IClientInfo,
    type IConversation,
    type IMessage,
    type ITicket,
    type TicketStatus,
  } from './api';
  import FeedbackImage from './FeedbackImage.svelte';
  import { IMAGES_MAX_COUNT, prepareReplyImage, type IReplyImage } from './reply-image';
  import { queryParam } from '../../lib/router.svelte';
  import { listHrefFor } from './nav';

  let { id }: { id: string } = $props();

  /** 自动刷新间隔 */
  const POLL_INTERVAL_MS = 15_000;
  /** 离底部小于这个距离时视为正在看最新消息，新消息到达时自动滚到底 */
  const STICK_TO_BOTTOM_PX = 80;
  /** 正文剩余不到这么多字时显示字数 */
  const COUNTER_THRESHOLD = 100;

  /** 消息区的一行：反馈单分隔线，或一条消息 */
  type Row =
    | { kind: 'divider'; key: string; ticket: ITicket | null; number: number | null }
    | { kind: 'message'; key: string; message: IMessage; device: string | null };

  let conversation = $state<IConversation | null>(null);
  /** 已加载的消息，按序号从旧到新 */
  let messages = $state<IMessage[]>([]);
  /** 更早消息的游标；null 表示已经到头 */
  let nextBefore = $state<number | null>(null);
  /** 首次加载失败的原因 */
  let loadError = $state<string | null>(null);
  /** 首次加载时广州的登录不可用：显示登录按钮 */
  let needsSignIn = $state(false);
  /** 加载更早消息、修改状态失败的提示 */
  let noticeError = $state<string | null>(null);
  let isLoadingOlder = $state(false);
  let isUpdatingStatus = $state(false);
  let draft = $state('');
  let isSending = $state(false);
  let sendError = $state<string | null>(null);
  /** 选好、等着随回复发出的图片 */
  let images = $state<IReplyImage[]>([]);
  /** 正在压缩选的图片 */
  let isPreparing = $state(false);
  let fileInput = $state<HTMLInputElement>();
  let isCopied = $state(false);
  /** 用户的昵称、用户名或邮箱，确认没找错人；查不到时只显示用户 ID */
  let userLabel = $state<string | null>(null);
  let scroller = $state<HTMLElement>();

  /** 发送中或发送失败的回复：重试同样内容时沿用同一个 ID，网络抖动也不会重复回复 */
  let pendingReply: { id: string; key: string } | null = null;
  /** 后台刷新是否进行中，避免重叠 */
  let isRefreshing = false;

  /** 对话所在的服务器 */
  const server = $derived(parseServer(queryParam('server')));
  const backHref = $derived(listHrefFor(server));
  const latestTicket = $derived(conversation?.tickets.at(-1) ?? null);
  const content = $derived(draft.trim());
  const overflow = $derived(Math.max(content.length - MESSAGE_MAX_LENGTH, 0));
  const canSend = $derived(
    conversation !== null && (content.length > 0 || images.length > 0) && overflow === 0 && !isSending && !isPreparing,
  );
  const canAddImage = $derived(conversation !== null && images.length < IMAGES_MAX_COUNT && !isSending && !isPreparing);
  const rows = $derived(buildRows(messages, conversation?.tickets ?? []));
  const latestDevice = $derived(findLatestDevice(messages));

  /** 设备信息的一行文字 */
  function deviceText(info: IClientInfo): string {
    return [info.appVersion, info.osVersion, info.deviceModel, info.locale].join(' · ');
  }

  /** 最近一条用户消息的设备信息 */
  function findLatestDevice(list: IMessage[]): string | null {
    for (let index = list.length - 1; index >= 0; index -= 1) {
      const info = list[index]?.clientInfo;
      if (info !== undefined && info !== null) {
        return deviceText(info);
      }
    }
    return null;
  }

  /**
   * 把消息排成行：所属反馈单变化处插一条分隔线；设备信息只在和上一条用户消息不同时显示。
   */
  function buildRows(list: IMessage[], tickets: ITicket[]): Row[] {
    const result: Row[] = [];
    let ticketId: string | null = null;
    let lastDevice: string | null = null;
    for (const message of list) {
      if (message.ticketId !== ticketId) {
        ticketId = message.ticketId;
        const index = tickets.findIndex((ticket) => ticket.id === message.ticketId);
        result.push({
          kind: 'divider',
          key: `divider-${message.seq}`,
          ticket: tickets[index] ?? null,
          number: index === -1 ? null : index + 1,
        });
      }
      let device: string | null = null;
      if (message.clientInfo !== null) {
        const text = deviceText(message.clientInfo);
        device = text === lastDevice ? null : text;
        lastDevice = text;
      }
      result.push({ kind: 'message', key: `message-${message.seq}`, message, device });
    }
    return result;
  }

  /** 是否停在消息区底部附近 */
  function isNearBottom(): boolean {
    if (scroller === undefined) {
      return true;
    }
    return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < STICK_TO_BOTTOM_PX;
  }

  /** 我们发的消息读了没有；用户消息，或 hub 还没返回已读位置时为 null */
  function readText(message: IMessage): string | null {
    const readSeq = conversation?.userReadSeq;
    if (message.sender !== 'admin' || readSeq === undefined) {
      return null;
    }
    if (message.seq > readSeq) {
      return '未读';
    }
    return message.readAt == null ? '已读' : `已读 ${formatTime(message.readAt)}`;
  }

  /** 查用户叫什么；失败时不提示，照样显示用户 ID */
  async function loadUserLabel(userId: string): Promise<void> {
    try {
      const user = (await lookupAdminUsers(server, [userId]))[userId];
      userLabel = user?.name ?? user?.username ?? user?.primaryEmail ?? null;
    } catch {
      // 只是辅助信息，查不到就算了
    }
  }

  /** 渲染完成后滚到最新消息 */
  async function scrollToBottom(): Promise<void> {
    await tick();
    scroller?.scrollTo({ top: scroller.scrollHeight });
  }

  /** 首次加载：对话详情与最新一页消息 */
  async function loadInitial(): Promise<void> {
    loadError = null;
    needsSignIn = false;
    try {
      const [detail, page] = await Promise.all([getConversation(server, id), listMessages(server, id)]);
      conversation = detail;
      messages = [...page.messages].reverse();
      nextBefore = page.nextBefore;
      void loadUserLabel(detail.userId);
      await scrollToBottom();
    } catch (error) {
      loadError = errorMessage(error);
      needsSignIn = server !== 'us' && isUnauthorized(error);
    }
  }

  /** 后台刷新：拉最新一页，补上新消息、更新已读时间；失败时不打扰，下次再试 */
  async function refreshLatest(): Promise<void> {
    if (isRefreshing || conversation === null) {
      return;
    }
    isRefreshing = true;
    try {
      const shouldStick = isNearBottom();
      const [detail, page] = await Promise.all([getConversation(server, id), listMessages(server, id)]);
      conversation = detail;
      const latest = new Map(page.messages.map((message) => [message.seq, message]));
      messages = messages.map((message) => latest.get(message.seq) ?? message);
      const lastSeq = messages.at(-1)?.seq ?? 0;
      const newer = page.messages.filter((message) => message.seq > lastSeq).reverse();
      if (newer.length === 0) {
        return;
      }
      if (newer.length === page.messages.length && page.nextBefore !== null) {
        // 新消息超过一页，和已加载的接不上：直接换成最新一页
        messages = [...page.messages].reverse();
        nextBefore = page.nextBefore;
      } else {
        messages = [...messages, ...newer];
      }
      if (shouldStick) {
        await scrollToBottom();
      }
    } catch {
      // 网络抖动等，下一轮再试
    } finally {
      isRefreshing = false;
    }
  }

  /** 加载更早的消息，保持当前看到的位置不跳动 */
  async function loadOlder(): Promise<void> {
    const element = scroller;
    if (nextBefore === null || isLoadingOlder || element === undefined) {
      return;
    }
    isLoadingOlder = true;
    noticeError = null;
    const distanceFromBottom = element.scrollHeight - element.scrollTop;
    try {
      const page = await listMessages(server, id, nextBefore);
      const firstSeq = messages[0]?.seq ?? Number.POSITIVE_INFINITY;
      const older = page.messages.filter((message) => message.seq < firstSeq).reverse();
      messages = [...older, ...messages];
      nextBefore = page.nextBefore;
      await tick();
      element.scrollTop = element.scrollHeight - distanceFromBottom;
    } catch (error) {
      noticeError = errorMessage(error);
    } finally {
      isLoadingOlder = false;
    }
  }

  /** 把一条消息并入列表，已存在时忽略（后台刷新可能先一步拿到） */
  function appendMessage(message: IMessage): void {
    if (messages.some((item) => item.seq === message.seq)) {
      return;
    }
    messages = [...messages, message].sort((a, b) => a.seq - b.seq);
  }

  /**
   * 修改最新一单的状态。
   *
   * 只有最新一单能改回待处理；期间用户发来新消息开了新单时后端返回 409，刷新后按钮对应到新的一单。
   */
  async function setStatus(status: TicketStatus): Promise<void> {
    const ticket = latestTicket;
    if (ticket === null || conversation === null || isUpdatingStatus) {
      return;
    }
    isUpdatingStatus = true;
    noticeError = null;
    try {
      const updated = await updateTicketStatus(server, ticket.id, status);
      conversation.tickets = conversation.tickets.map((item) => (item.id === updated.id ? updated : item));
      refreshBadges();
    } catch (error) {
      noticeError = errorMessage(error);
      if (error instanceof ApiError && error.status === 409) {
        void refreshLatest();
      }
    } finally {
      isUpdatingStatus = false;
    }
  }

  /** 把选的、粘贴的或拖进来的图片压缩好，放进待发送里；超出张数的不要 */
  async function addImages(files: File[]): Promise<void> {
    if (!canAddImage || files.length === 0) {
      return;
    }
    const room = IMAGES_MAX_COUNT - images.length;
    isPreparing = true;
    sendError = files.length > room ? `一条最多 ${IMAGES_MAX_COUNT} 张图片，多的没加上` : null;
    try {
      // 一张一张来：大图同时解码很占内存
      for (const file of files.slice(0, room)) {
        images.push(await prepareReplyImage(file));
      }
    } catch (error) {
      sendError = errorMessage(error);
    } finally {
      isPreparing = false;
    }
  }

  /** 去掉一张待发送的图片 */
  function removeImage(image: IReplyImage): void {
    URL.revokeObjectURL(image.previewUrl);
    images = images.filter((item) => item.id !== image.id);
  }

  /** 去掉全部待发送的图片，并释放预览 */
  function clearImages(): void {
    images.forEach((image) => URL.revokeObjectURL(image.previewUrl));
    images = [];
  }

  /** 选完文件；清空输入框，下次选同一个文件也能触发 */
  function onFilesChosen(event: Event & { currentTarget: HTMLInputElement }): void {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    void addImages(files);
  }

  /** 粘贴截图；从文档里复制的内容常同时带文字和图片，这时按文字粘贴 */
  function onPaste(event: ClipboardEvent): void {
    const data = event.clipboardData;
    const files = Array.from(data?.files ?? []).filter((file) => file.type.startsWith('image/'));
    if (files.length === 0 || data?.types.includes('text/plain')) {
      return;
    }
    event.preventDefault();
    void addImages(files);
  }

  /** 把图片拖进回复区；拦住默认行为，免得浏览器离开页面去打开它 */
  function onDrop(event: DragEvent): void {
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (files.length > 0) {
      event.preventDefault();
      void addImages(files);
    }
  }

  /** 拖着文件经过时允许放下；拖文字照旧 */
  function onDragOver(event: DragEvent): void {
    if (event.dataTransfer?.types.includes('Files')) {
      event.preventDefault();
    }
  }

  /**
   * 发送回复：先逐张传图片，都传好了再发消息；中途失败时重试只传没传过的。
   *
   * @param shouldResolve 为 true 时发送成功后把最新一单标记为已处理
   */
  async function send(shouldResolve: boolean): Promise<void> {
    if (!canSend) {
      return;
    }
    const text = content;
    const imageIds = images.map((image) => image.id);
    const key = JSON.stringify([text, imageIds]);
    const reply = pendingReply?.key === key ? pendingReply : { id: crypto.randomUUID(), key };
    pendingReply = reply;
    isSending = true;
    sendError = null;
    try {
      for (const image of images) {
        if (!image.isUploaded) {
          await uploadReplyImage(server, id, image.id, image.file);
          image.isUploaded = true;
        }
      }
      const message = await sendReply(server, id, reply.id, text, imageIds);
      pendingReply = null;
      draft = '';
      clearImages();
      appendMessage(message);
      await scrollToBottom();
      if (latestTicket === null) {
        // 主动发起的第一条：发出去才有反馈单，拉一次把它的状态带回来
        void refreshLatest();
      }
      if (shouldResolve && latestTicket?.status === 'pending') {
        await setStatus('resolved');
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        // 消息或图片的 ID 用不了了（图片可能已被清理，或上次其实发出去了）：下次都换新 ID，图片重传
        pendingReply = null;
        images = images.map((image) => ({ ...image, id: crypto.randomUUID(), isUploaded: false }));
      }
      sendError = errorMessage(error);
    } finally {
      isSending = false;
    }
  }

  /** ⌘ / Ctrl + Enter 发送；输入法选字时的回车不算 */
  function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.isComposing) {
      event.preventDefault();
      void send(false);
    }
  }

  /** 复制 Logto 用户 ID，方便去 Logto 后台查账号 */
  async function copyUserId(): Promise<void> {
    if (conversation === null) {
      return;
    }
    // 浏览器不允许写剪贴板时不提示，用户 ID 仍可手动选中复制
    if (await copyText(conversation.userId)) {
      isCopied = true;
      setTimeout(() => (isCopied = false), COPY_FEEDBACK_MS);
    }
  }

  onMount(() => {
    void loadInitial();
    const stopPolling = pollWhileVisible(() => void refreshLatest(), POLL_INTERVAL_MS);
    return () => {
      stopPolling();
      clearImages();
    };
  });
</script>

<section class="conversation">
  <header class="header">
    <a class="back muted" href={backHref}>← 反馈列表</a>
    {#if conversation !== null}
      <div class="who">
        {#if server !== DEFAULT_SERVER}
          <span class="tag">{serverName(server)}</span>
        {/if}
        <span class="tag">{productName(conversation.product)}</span>
        {#if userLabel !== null}
          <span class="name">{userLabel}</span>
        {/if}
        <button class="user mono" type="button" title="复制 Logto 用户 ID" onclick={() => void copyUserId()}>
          {isCopied ? '已复制' : conversation.userId}
        </button>
      </div>
      {#if latestTicket !== null}
        <div class="actions">
          <span class="status status-{latestTicket.status}">{statusLabel(latestTicket.status)}</span>
          {#if latestTicket.status === 'pending'}
            <button class="btn" type="button" disabled={isUpdatingStatus} onclick={() => void setStatus('resolved')}>
              标记已处理
            </button>
          {:else}
            <button class="btn" type="button" disabled={isUpdatingStatus} onclick={() => void setStatus('pending')}>
              重新打开
            </button>
          {/if}
        </div>
      {/if}
    {/if}
  </header>

  {#if latestDevice !== null}
    <p class="device muted">最近设备：{latestDevice}</p>
  {/if}
  {#if noticeError !== null}
    <p class="error-banner notice">{noticeError}</p>
  {/if}

  <div class="messages" bind:this={scroller}>
    {#if loadError !== null}
      <div class="empty">
        <p class="error-banner">{loadError}</p>
        {#if needsSignIn}
          <button class="btn btn-primary retry" type="button" onclick={() => void signIn(server)}>
            登录{serverName(server)}
          </button>
        {:else}
          <button class="btn retry" type="button" onclick={() => void loadInitial()}>重试</button>
        {/if}
      </div>
    {:else if conversation === null}
      <p class="empty">加载中…</p>
    {:else}
      {#if nextBefore !== null}
        <div class="more">
          <button class="btn" type="button" disabled={isLoadingOlder} onclick={() => void loadOlder()}>
            {isLoadingOlder ? '加载中…' : '加载更早的消息'}
          </button>
        </div>
      {/if}
      {#if rows.length === 0}
        <p class="empty">还没有消息。写一句发出去，用户会在 App 的意见反馈里看到。</p>
      {/if}
      {#each rows as row (row.key)}
        {#if row.kind === 'divider'}
          <div class="divider">
            <span>
              {row.number === null ? '新反馈单' : `反馈单 ${row.number}`}
              {#if row.ticket !== null}
                · {statusLabel(row.ticket.status)} · {formatTime(row.ticket.createdAt)}
              {/if}
            </span>
          </div>
        {:else}
          <div class="message" class:from-admin={row.message.sender === 'admin'}>
            {#if row.message.images !== undefined && row.message.images.length > 0}
              <div class="images">
                {#each row.message.images as image (image.id)}
                  <FeedbackImage {server} {image} />
                {/each}
              </div>
            {/if}
            {#if row.message.hasText !== false}
              <div class="bubble">{row.message.content}</div>
            {/if}
            <div class="meta muted">
              <time datetime={row.message.createdAt} title={formatFullTime(row.message.createdAt)}>
                {formatTime(row.message.createdAt)}
              </time>
              {#if row.device !== null}
                <span class="mono">· {row.device}</span>
              {/if}
              {#if readText(row.message) !== null}
                <span title={row.message.readAt == null ? undefined : formatFullTime(row.message.readAt)}>· {readText(row.message)}</span>
              {/if}
            </div>
            {#if row.message.diagnostics != null && row.message.diagnostics.length > 0}
              <details class="diagnostics">
                <summary>附带诊断信息（{row.message.diagnostics.length} 份）</summary>
                {#each row.message.diagnostics as diagnostic}
                  <div class="muted">
                    {diagnosticKindLabel(diagnostic.kind)} · {formatFullTime(diagnostic.timestamp)} · App {diagnostic.appVersion} ({diagnostic.buildVersion}) · {diagnostic.osVersion}
                  </div>
                  <pre class="mono">{diagnostic.callStackTree}</pre>
                {/each}
              </details>
            {/if}
          </div>
        {/if}
      {/each}
    {/if}
  </div>

  <form
    class="composer"
    ondragover={onDragOver}
    ondrop={onDrop}
    onsubmit={(event) => {
      event.preventDefault();
      void send(false);
    }}
  >
    <textarea
      bind:value={draft}
      rows="3"
      placeholder="{rows.length === 0 ? '写给用户' : '回复用户'}…（⌘ / Ctrl + Enter 发送）"
      aria-label="回复内容"
      disabled={conversation === null}
      readonly={isSending}
      onkeydown={onKeydown}
      onpaste={onPaste}
    ></textarea>
    {#if images.length > 0}
      <div class="images">
        {#each images as image (image.id)}
          <div class="pending">
            <img src={image.previewUrl} alt="待发送的图片" />
            <button class="btn" type="button" disabled={isSending} onclick={() => removeImage(image)}>去掉</button>
          </div>
        {/each}
      </div>
    {/if}
    <input bind:this={fileInput} type="file" accept="image/*" multiple hidden onchange={onFilesChosen} />
    <div class="inline">
      <button
        class="btn add-image"
        type="button"
        title="也可以直接粘贴或拖进来，最多 {IMAGES_MAX_COUNT} 张"
        disabled={!canAddImage}
        onclick={() => fileInput?.click()}
      >
        {isPreparing ? '处理中…' : '加图片'}
      </button>
      {#if sendError !== null}
        <span class="send-error">{sendError}</span>
      {/if}
      <span class="counter" class:over={overflow > 0}>
        {content.length > MESSAGE_MAX_LENGTH - COUNTER_THRESHOLD ? `${content.length} / ${MESSAGE_MAX_LENGTH}` : ''}
      </span>
      {#if latestTicket?.status === 'pending'}
        <button class="btn" type="button" disabled={!canSend} onclick={() => void send(true)}>发送并标记已处理</button>
      {/if}
      <button class="btn btn-primary" type="submit" disabled={!canSend}>{isSending ? '发送中…' : '发送'}</button>
    </div>
  </form>
</section>

<style>
  .conversation {
    display: flex;
    flex-direction: column;
    width: 100%;
    max-width: 960px;
    height: 100%;
    margin: 0 auto;
  }

  .header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
    padding: 16px 24px 8px;
    background: var(--surface);
  }

  .who {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .user {
    min-width: 0;
    overflow: hidden;
    padding: 0;
    border: 0;
    background: none;
    cursor: copy;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .actions {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-left: auto;
  }

  /* 手机上昵称和用户 ID 单独占一行，不和按钮挤 */
  @media (max-width: 600px) {
    .who {
      flex-basis: 100%;
      order: 1;
    }
  }

  .device {
    padding: 0 24px 8px;
    font-size: 12px;
  }

  .notice {
    margin: 0 24px 8px;
  }

  .messages {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 12px;
    min-height: 0;
    overflow-y: auto;
    padding: 12px 24px;
    border-top: 1px solid var(--line);
  }

  .retry {
    margin-top: 12px;
  }

  .divider {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-top: 8px;
    color: var(--muted);
    font-size: 12px;
  }

  .divider::before,
  .divider::after {
    content: '';
    flex: 1;
    border-top: 1px solid var(--line);
  }

  .message {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
    max-width: 75%;
  }

  .message.from-admin {
    align-items: flex-end;
    align-self: flex-end;
  }

  .images {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 8px;
  }

  .from-admin .images {
    justify-content: flex-end;
  }

  .bubble {
    padding: 8px 12px;
    border: 1px solid var(--line);
    border-radius: 14px;
    background: var(--bubble-user);
    box-shadow: var(--shadow-sm);
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }

  .from-admin .bubble {
    border-color: transparent;
    background: var(--bubble-admin);
    color: var(--on-bubble-admin);
  }

  .meta {
    font-size: 12px;
  }

  .meta .mono {
    font-size: 11px;
  }

  .diagnostics {
    max-width: 100%;
    font-size: 12px;
  }

  .diagnostics summary {
    color: var(--muted);
    cursor: pointer;
  }

  .diagnostics pre {
    max-width: 100%;
    max-height: 320px;
    margin: 4px 0 8px;
    padding: 8px;
    border: 1px solid var(--line);
    border-radius: 8px;
    background: var(--surface-sunken);
    font-size: 11px;
    overflow: auto;
    white-space: pre;
  }

  .composer {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px 24px 16px;
    border-top: 1px solid var(--line);
    background: var(--surface);
  }

  textarea {
    border-radius: var(--radius);
  }

  /* 待发送的图片：缩略图下面一个「去掉」 */
  .pending {
    display: grid;
    gap: 4px;
  }

  .pending img {
    max-width: 180px;
    height: 72px;
    border-radius: 8px;
    object-fit: cover;
  }

  /* 把后面的发送按钮推到右边 */
  .add-image {
    margin-right: auto;
  }

  .send-error {
    flex: 1;
    color: var(--danger);
  }

  .counter {
    color: var(--muted);
    font-size: 12px;
  }

  .counter.over {
    color: var(--danger);
  }

  @media (max-width: 720px) {
    .header,
    .messages,
    .composer {
      padding-right: 16px;
      padding-left: 16px;
    }

    .device {
      padding: 0 16px 8px;
    }

    .notice {
      margin: 0 16px 8px;
    }

    .message {
      max-width: 88%;
    }
  }
</style>
