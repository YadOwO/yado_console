<script lang="ts">
  /**
   * 公告弹层的预览，版式照 yadoA 的 AnnouncementSheet（样稿 A）：小字、标题、正文、视频、按钮。
   *
   * 颜色是 App 的纸色和墨色，不跟管理端的主题走，所以写死在这里。
   */
  import { TYPE_LABELS, type AnnouncementType, type Appearance } from './api';

  interface IProps {
    type: AnnouncementType;
    title: string;
    body: string;
    /** 视频：本地选的文件，或已经传上去的地址；没有时不显示 */
    video: File | string | undefined;
    /** 主按钮的文字；没有时只有「知道了」 */
    primary: string | null;
    /** 礼物的一句话 */
    gift: string;
    appearance: Appearance;
  }

  const { type, title, body, video, primary, gift, appearance }: IProps = $props();

  let videoUrl = $state<string | null>(null);

  $effect(() => {
    if (!(video instanceof File)) {
      videoUrl = video ?? null;
      return;
    }
    const url = URL.createObjectURL(video);
    videoUrl = url;
    return () => URL.revokeObjectURL(url);
  });
</script>

<div class="sheet" class:dark={appearance === 'dark'}>
  <small><i></i>{TYPE_LABELS[type]}</small>
  <h3>{title || '标题'}</h3>
  {#if body !== ''}<p>{body}</p>{/if}
  {#if gift !== ''}<strong>{gift}</strong>{/if}
  {#if videoUrl !== null}
    <video src={videoUrl} autoplay loop muted playsinline></video>
  {/if}
  <span class="cta">{primary ?? '知道了'}</span>
  {#if primary !== null}<span>知道了</span>{/if}
</div>

<style>
  .sheet {
    --paper: #f2efe7;
    --ink: #17181a;
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: 320px;
    max-width: 100%;
    padding: 22px 20px;
    border: 1px solid var(--line);
    border-radius: 28px;
    background: var(--paper);
    color: var(--ink);
    text-align: center;
  }

  .dark {
    --paper: #101112;
    --ink: #f2efe7;
  }

  small,
  h3,
  p,
  strong {
    text-align: left;
    white-space: pre-line;
  }

  small,
  p {
    opacity: 0.66;
  }

  i {
    display: inline-block;
    width: 6px;
    height: 6px;
    margin-right: 6px;
    border-radius: 50%;
    background: #d5452b;
  }

  h3 {
    font: 600 21px/1.36 'New York', 'Songti SC', serif;
  }

  video {
    width: 100%;
    border: 1px solid;
    border-radius: 18px;
  }

  .cta {
    margin-top: 8px;
    padding: 12px;
    border-radius: 24px;
    background: var(--ink);
    color: var(--paper);
    font-weight: 600;
  }
</style>
