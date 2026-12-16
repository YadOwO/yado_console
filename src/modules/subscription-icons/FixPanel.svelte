<script lang="ts">
  /**
   * 一个服务「改图标」（或「没找到」里一个名字「找图标」）的面板，展开在列表这一行下面。
   *
   * 服务先勾要改的叫法（默认是有人报过的，没人报过就全部）；没找到的名字就改它自己，默认让 agent 去找。再选一种改法：
   * - 换成库里已有的：搜服务名，点「用这个」；
   * - 上传图片：选图（浏览器里整理成 256px 方形），填官方名、官网和分类；
   * - 让 agent 去找：管理员 Mac 上的 agent 来领，找完结果出现在这一行，在列表里挑。
   * 服务另有「不要图标」（停用，App 显示分类图标）和「其实没错」（清掉报错，算确认过）；名字的「不用找」在列表那一行上。
   */
  import { untrack } from 'svelte';

  import { serverName, type ServerId } from '../../lib/config';
  import { errorMessage } from '../../lib/http';
  import {
    CATEGORY_FILTERS,
    createIconTask,
    createMissTask,
    disableAliases,
    dismissReports,
    iconSrc,
    listIcons,
    relinkIcon,
    uploadIcon,
    type IconCategory,
    type IIconMiss,
    type IIconService,
  } from './api';
  import { toIconDataUrl } from './image';

  interface IProps {
    /** 哪套服务器 */
    server: ServerId;
    /** 要改的服务，或「没找到」里的一个名字 */
    item: IIconService | IIconMiss;
    /** 改完了：给一句提示，列表刷新 */
    onDone: (message: string) => void;
    /** 收起 */
    onClose: () => void;
  }

  const { server, item, onDone, onClose }: IProps = $props();

  /** 改法 */
  type Mode = 'existing' | 'upload' | 'agent';

  /** 分类选项（去掉「未分类」） */
  const CATEGORY_OPTIONS = CATEGORY_FILTERS.filter((option) => option.value !== 'none');

  /** 默认勾上的叫法：有人报过的；没人报过就全部；没找到的名字就是它自己 */
  function defaultKeys(): string[] {
    if ('key' in item) {
      return [item.key];
    }
    const reported = item.aliases.filter((alias) => alias.reportCount > 0);
    return (reported.length > 0 ? reported : item.aliases).map((alias) => alias.key);
  }

  let selectedKeys = $state<string[]>(defaultKeys());
  let mode = $state<Mode>(untrack(() => ('key' in item ? 'agent' : 'existing')));
  let isBusy = $state(false);
  let errorText = $state<string | null>(null);

  let searchText = $state('');
  let results = $state<IIconService[] | null>(null);

  let imageDataUrl = $state<string | null>(null);
  // 上传表单按这个服务预填；之后列表刷新不覆盖正在填的内容
  let uploadName = $state(untrack(() => item.name));
  let uploadWebsite = $state(untrack(() => ('key' in item ? null : item.website) ?? ''));
  let uploadCategory = $state<IconCategory | ''>(untrack(() => ('key' in item ? null : item.category) ?? ''));

  let agentNote = $state('');

  const hasIssues = $derived(
    'aliases' in item &&
      item.aliases.some((alias) => selectedKeys.includes(alias.key) && (alias.reportCount > 0 || alias.disabledAt !== null)),
  );

  /** 勾选或取消一个叫法 */
  function toggleKey(key: string): void {
    selectedKeys = selectedKeys.includes(key) ? selectedKeys.filter((other) => other !== key) : [...selectedKeys, key];
  }

  /**
   * 做一件改动：期间按钮都不可点，出错显示在面板里。
   *
   * @param action 改动，返回给人看的提示
   */
  async function run(action: () => Promise<string>): Promise<void> {
    if (isBusy) {
      return;
    }
    if (selectedKeys.length === 0) {
      errorText = '先勾要改的叫法';
      return;
    }
    isBusy = true;
    errorText = null;
    try {
      onDone(await action());
    } catch (error) {
      errorText = errorMessage(error);
    } finally {
      isBusy = false;
    }
  }

  /** 在库里搜服务 */
  async function search(): Promise<void> {
    const q = searchText.trim();
    if (q === '') {
      return;
    }
    errorText = null;
    try {
      const page = await listIcons(server, { group: 'all', q, limit: 8 });
      results = page.items.filter((other) => other.id !== ('id' in item ? item.id : ''));
    } catch (error) {
      errorText = errorMessage(error);
    }
  }

  /** 选了图片：整理成方形 */
  async function chooseImage(event: Event & { currentTarget: HTMLInputElement }): Promise<void> {
    const file = event.currentTarget.files?.[0];
    imageDataUrl = null;
    errorText = null;
    if (file === undefined) {
      return;
    }
    try {
      imageDataUrl = await toIconDataUrl(file);
    } catch (error) {
      errorText = errorMessage(error);
    }
  }
</script>

<div class="panel">
  {#if 'aliases' in item}
    <div class="keys" role="group" aria-label="要改的叫法">
      <span class="muted">要改的叫法</span>
      {#each item.aliases as alias (alias.key)}
        <label class="key">
          <input type="checkbox" checked={selectedKeys.includes(alias.key)} onchange={() => toggleKey(alias.key)} />
          {alias.key}
        </label>
      {/each}
    </div>
  {/if}

  <div class="segmented modes" role="group" aria-label="改法">
    <button type="button" aria-pressed={mode === 'existing'} onclick={() => (mode = 'existing')}>换成库里已有的</button>
    <button type="button" aria-pressed={mode === 'upload'} onclick={() => (mode = 'upload')}>上传图片</button>
    <button type="button" aria-pressed={mode === 'agent'} onclick={() => (mode = 'agent')}>让 agent 去找</button>
  </div>

  {#if mode === 'existing'}
    <form
      class="inline"
      onsubmit={(event) => {
        event.preventDefault();
        void search();
      }}
    >
      <input type="search" aria-label="搜库里的服务" placeholder="服务名、官网或叫法" bind:value={searchText} />
      <button class="btn" type="submit">搜索</button>
    </form>
    {#if results !== null}
      {#if results.length === 0}
        <p class="muted">库里没有，换个词，或者上传图片、让 agent 去找</p>
      {:else}
        <ul class="choices">
          {#each results as result (result.id)}
            <li class="choice">
              <img class="thumb" src={iconSrc(server, result.iconUrl)} alt="" width="32" height="32" referrerpolicy="no-referrer" />
              <span class="choice-name">{result.name}</span>
              <span class="muted">{result.appStoreId !== null ? `App Store（${result.storefront.toUpperCase()}）` : result.website}</span>
              <button
                class="btn"
                type="button"
                disabled={isBusy}
                onclick={() => void run(async () => {
                  await relinkIcon(server, selectedKeys, result.id);
                  return `已改成「${result.name}」的图标`;
                })}
              >
                用这个
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    {/if}
  {:else if mode === 'upload'}
    <div class="upload">
      <div class="preview">
        {#if imageDataUrl !== null}
          <img class="thumb large" src={imageDataUrl} alt="要上传的图标" width="64" height="64" />
        {:else}
          <span class="thumb large placeholder"></span>
        {/if}
        <input type="file" accept="image/png,image/jpeg,image/webp" aria-label="选图片" onchange={(event) => void chooseImage(event)} />
      </div>
      <label class="form-row">
        <span>官方名</span>
        <input type="text" maxlength="80" bind:value={uploadName} />
      </label>
      <label class="form-row">
        <span>官网</span>
        <input type="text" maxlength="300" placeholder="例如 opencode.ai" bind:value={uploadWebsite} />
      </label>
      <label class="form-row">
        <span>分类</span>
        <select bind:value={uploadCategory}>
          <option value="">不选</option>
          {#each CATEGORY_OPTIONS as option (option.value)}
            <option value={option.value}>{option.label}</option>
          {/each}
        </select>
      </label>
      <p class="muted hint">库里已有这个官网的服务时，会换掉它的名字和图标</p>
      <div class="btn-row">
        <button
          class="btn btn-primary"
          type="button"
          disabled={isBusy || imageDataUrl === null || uploadName.trim() === '' || uploadWebsite.trim() === ''}
          onclick={() => void run(async () => {
            await uploadIcon(server, {
              aliasKeys: selectedKeys,
              name: uploadName.trim(),
              website: uploadWebsite.trim(),
              category: uploadCategory === '' ? null : uploadCategory,
              image: imageDataUrl ?? '',
            });
            return `已换成上传的「${uploadName.trim()}」图标`;
          })}
        >
          用这个图标
        </button>
      </div>
    </div>
  {:else}
    <div class="agent">
      <textarea
        rows="2"
        maxlength="200"
        placeholder="给 agent 的提示（可不填），例如：是 OpenCode 的 Go 套餐，不是同名的第三方 App"
        bind:value={agentNote}
      ></textarea>
      <p class="muted hint">
        Air 上的 agent 每 2 分钟来领一次{serverName(server)}的任务，用 DeepSeek 上网找，找到后 Mac 会弹通知，候选出现在这一行，你挑了才生效。
        {#if item.task !== null}已有一条没处理完的任务，再派会替换它。{/if}
      </p>
      <div class="btn-row">
        <button
          class="btn btn-primary"
          type="button"
          disabled={isBusy}
          onclick={() => void run(async () => {
            await ('key' in item
              ? createMissTask(server, item.key, agentNote.trim())
              : createIconTask(server, item.id, selectedKeys, agentNote.trim()));
            return '已交给 agent，Air 醒着的话几分钟内找完';
          })}
        >
          开始找
        </button>
      </div>
    </div>
  {/if}

  {#if errorText !== null}
    <p class="error-banner">{errorText}</p>
  {/if}

  <div class="footer">
    {#if 'aliases' in item}
      <button
        class="btn danger"
        type="button"
        disabled={isBusy}
        title="App 里这些叫法改回显示分类图标，也不再自动去找"
        onclick={() => {
          if (window.confirm('停用后，App 里这些订阅改回显示分类图标。确定？')) {
            void run(async () => {
              await disableAliases(server, selectedKeys);
              return '已停用，App 会显示分类图标';
            });
          }
        }}
      >
        不要图标
      </button>
      {#if hasIssues}
        <button
          class="btn"
          type="button"
          disabled={isBusy}
          title="清掉报错、恢复使用，算确认过（之后不再因报错停用）"
          onclick={() => void run(async () => {
            await dismissReports(server, selectedKeys);
            return '已标为没错';
          })}
        >
          其实没错
        </button>
      {/if}
    {/if}
    <span class="spacer"></span>
    <button class="btn" type="button" disabled={isBusy} onclick={onClose}>收起</button>
  </div>
</div>

<style>
  /* 手机上按钮整个换到下一行，不在按钮里折字 */
  .modes {
    flex-wrap: wrap;
    align-self: flex-start;
  }

  .modes button {
    white-space: nowrap;
  }

  .panel {
    display: flex;
    flex-direction: column;
    gap: 12px;
    width: 100%;
    padding: 14px;
    border-radius: var(--radius);
    background: var(--surface-sunken);
  }

  .keys {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
    font-size: 13px;
  }

  .key {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    overflow-wrap: anywhere;
  }

  .choices {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .choice {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 13px;
  }

  .choice-name {
    font-weight: 600;
  }

  .choice .btn {
    margin-left: auto;
  }

  .thumb {
    flex-shrink: 0;
    border-radius: 8px;
    box-shadow: inset 0 0 0 1px var(--line);
    object-fit: cover;
  }

  .thumb.large {
    width: 64px;
    height: 64px;
    border-radius: 14px;
  }

  .placeholder {
    display: inline-block;
    background: var(--surface);
  }

  .upload,
  .agent {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .preview {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .hint {
    font-size: 12px;
  }

  .footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding-top: 10px;
    border-top: 1px solid var(--line);
  }

  .spacer {
    flex: 1;
  }
</style>
