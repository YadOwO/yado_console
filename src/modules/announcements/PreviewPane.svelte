<script lang="ts">
  /**
   * 能切语言和深浅色的弹层预览，写公告和看旧公告共用。
   *
   * 缺内容时和 App 里看到的一致（yado_hub 的 pickLanguage）：没填繁体用简体，没填英文英文用户看不到，没有深色视频用浅色。
   */
  import { LANGUAGES, type AnnouncementType, type Appearance, type IText, type Language } from './api';
  import Preview from './Preview.svelte';

  interface IProps {
    type: AnnouncementType;
    /** 各语言的文字；标题空着算没填 */
    texts: Partial<Record<Language, IText>>;
    /** 取一种语言、一种外观的视频：本地选的文件或已经传上去的地址，没有时为 undefined */
    videoOf: (language: Language, appearance: Appearance) => File | string | undefined;
    /** 主按钮的文字；没有时只有「知道了」 */
    primary: string | null;
    /** 礼物的一句话 */
    gift: string;
  }

  const { type, texts, videoOf, primary, gift }: IProps = $props();

  let language = $state<Language>('zh-Hans');
  let appearance = $state<Appearance>('light');

  const isFilled = $derived((texts[language]?.title ?? '').trim() !== '');
  const text = $derived(language === 'zh-Hant' && !isFilled ? texts['zh-Hans'] : texts[language]);
  const video = $derived.by(() => {
    const inLanguage = (id: Language) => videoOf(id, appearance) ?? videoOf(id, 'light');
    return inLanguage(language) ?? (language === 'zh-Hant' ? inLanguage('zh-Hans') : undefined);
  });
</script>

<div class="form">
  <div class="inline">
    <select bind:value={language} aria-label="预览语言">
      {#each LANGUAGES as option (option.id)}<option value={option.id}>{option.name}</option>{/each}
    </select>
    <select bind:value={appearance} aria-label="预览外观"><option value="light">浅色</option><option value="dark">深色</option></select>
  </div>
  {#if language === 'en' && !isFilled}
    <p class="muted">没填英文，英文用户看不到这条</p>
  {:else}
    <Preview {type} title={text?.title ?? ''} body={text?.body ?? ''} {video} {primary} {gift} {appearance} />
  {/if}
</div>
