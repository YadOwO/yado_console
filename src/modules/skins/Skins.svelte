<script lang="ts">
  /**
   * 皮肤：芽豆账本现在挂哪套节日装饰。两套服务器分开设，美国和大陆可以不一样；什么都不选就什么都不显示。
   */
  import { SERVERS } from '../../lib/config';
  import AppContentPage from '../app-content/AppContentPage.svelte';
  import SkinCard from './SkinCard.svelte';
</script>

<AppContentPage active="skins" sub="芽豆账本的节日装饰，选哪个就显示哪个。1.9 起才听这里的，更早的版本固定在 12 月 13 日到 1 月 15 日显示圣诞。">
  {#each SERVERS as server (server.id)}
    <SkinCard server={server.id} />
  {/each}
</AppContentPage>
