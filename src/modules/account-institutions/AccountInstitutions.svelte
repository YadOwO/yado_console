<script lang="ts">
  /**
   * 银行和钱包：芽豆账本新建账户时，每个地区列出哪些、按什么顺序。只能看，名单写在 yado_ai 的代码里。
   *
   * 两套服务器发的是同一份代码，平时一样；只有一台先发布了新名单时不一样，这时写出来。
   */
  import { onMount } from 'svelte';

  import { describeAiError } from '../../lib/ai';
  import { DEFAULT_SERVER, SERVERS, serverName, type ServerId } from '../../lib/config';
  import { isUnauthorized } from '../../lib/http';
  import SignInPrompt from '../../lib/SignInPrompt.svelte';
  import AppContentPage from '../app-content/AppContentPage.svelte';
  import { fetchInstitutions, KINDS, logoSrc, OTHER_REGION, regionName, type IInstitution, type IInstitutionList } from './api';

  /** 每套服务器现在下发的；没查到的没有这一项 */
  let lists = $state.raw<Partial<Record<ServerId, IInstitutionList>>>({});
  let region = $state('CN');
  /** 要先登录的那套 */
  let signInServer = $state<ServerId | null>(null);
  let isBusy = $state(false);
  let errors = $state<string[]>([]);

  const list = $derived(lists[DEFAULT_SERVER] ?? null);
  const byCode = $derived(new Map(list?.institutions.map((institution) => [institution.code, institution])));
  const regions = $derived([...(list?.lineups.map((lineup) => lineup.region) ?? []), OTHER_REGION]);
  const lineup = $derived(list?.lineups.find((item) => item.region === region) ?? list?.defaultLineup ?? null);
  /** 和默认那套不一样的服务器 */
  const different = $derived(
    SERVERS.filter(({ id }) => list !== null && lists[id] !== undefined && JSON.stringify(lists[id]) !== JSON.stringify(list)),
  );

  async function load(): Promise<void> {
    isBusy = true;
    errors = [];
    signInServer = null;
    await Promise.all(
      SERVERS.map(async ({ id }) => {
        try {
          const next = await fetchInstitutions(id);
          lists = { ...lists, [id]: next };
        } catch (error) {
          if (isUnauthorized(error)) {
            signInServer = id;
          } else {
            errors.push(`${serverName(id)}：${describeAiError(error, id)}`);
          }
        }
      }),
    );
    isBusy = false;
  }

  /** 按代码找出机构；名单里没有的跳过，App 也是这样 */
  function find(codes: string[]): IInstitution[] {
    return codes.flatMap((code) => byCode.get(code) ?? []);
  }

  onMount(() => {
    void load();
  });
</script>

<AppContentPage active="accountInstitutions" sub="芽豆账本新建账户时能选的银行和钱包，按 App 里的顺序。这里只能看，加一家要改后端代码">
  {#if signInServer !== null}
    <SignInPrompt server={signInServer} />
  {:else if list !== null && lineup !== null}
    <div class="filters">
      <div class="segmented scrolls" role="group" aria-label="地区">
        {#each regions as id (id)}
          <button type="button" aria-pressed={region === id} onclick={() => (region = id)}>{regionName(id)}</button>
        {/each}
      </div>
    </div>

    {#each KINDS as kind (kind.id)}
      {@const institutions = find(lineup[kind.lineup]).filter(({ isPayLater = false }) => isPayLater === kind.isPayLater)}
      <section class="kind">
        <h2>{kind.name} <span class="muted">{institutions.length}</span></h2>
        {#if institutions.length === 0}
          <p class="muted">{kind.isPayLater ? '当地没有，App 里不显示这一类' : '没有单独列，App 里只有「其他」'}</p>
        {:else}
          <ul class="card institutions">
            {#each institutions as { code, names, logo } (code)}
              <li>
                {#if logo === null}
                  <span class="logo muted">无图</span>
                {:else}
                  <img class="logo" src={logoSrc(DEFAULT_SERVER, logo)} alt="" width="36" height="36" loading="lazy" />
                {/if}
                <span class="names">
                  <span>{names['zh-Hans']}</span>
                  <span class="muted" title={`${names['zh-Hant']} · ${names.en}`}>{names['zh-Hant']} · {names.en}</span>
                </span>
              </li>
            {/each}
          </ul>
        {/if}
      </section>
    {/each}

    {#if different.length > 0}
      <p class="muted">{different.map(({ name }) => name).join('、')}现在和{serverName(DEFAULT_SERVER)}的不一样，两台都发布到同一版后就一样了</p>
    {/if}
  {:else if errors.length > 0}
    <div class="btn-row"><button class="btn" type="button" disabled={isBusy} onclick={() => void load()}>重试</button></div>
  {:else}
    <p class="empty">加载中…</p>
  {/if}
  {#each errors as errorText (errorText)}<p class="error-banner">{errorText}</p>{/each}
</AppContentPage>

<style>
  .kind {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .kind h2 {
    font-size: 14px;
  }

  .institutions {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
    gap: 14px 16px;
    margin: 0;
    padding: 16px;
    list-style: none;
  }

  .institutions li {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }

  .logo {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: 36px;
    height: 36px;
    padding: 4px;
    border: 1px solid var(--line);
    border-radius: 8px;
    background: var(--surface-sunken);
    font-size: 11px;
    object-fit: contain;
  }

  /* logo 是透明底的，深色模式下也垫浅色，免得深色的看不见 */
  img.logo {
    background: var(--logo-bg);
  }

  .names {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .names .muted {
    overflow: hidden;
    font-size: 12px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
