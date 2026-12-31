<script module lang="ts">
  /** 标签栏里的一个标签；count 大于 0 时名字后面带角标，还没查到时可以是 null */
  export interface IPageTab {
    href: string;
    label: string;
    isActive: boolean;
    count?: number | null;
  }
</script>

<script lang="ts">
  /**
   * 一个导航项下面分几个标签页时共用的外壳：标题、一句说明、右上角的控件、标签栏。
   * 页面自己的内容写在标签里面，右上角的控件写在 actions 里。Agent 和「App 内容」都用它。
   */
  import type { Snippet } from 'svelte';

  let {
    title,
    tabs,
    sub,
    isWrapping = false,
    actions,
    children,
  }: {
    title: string;
    tabs: readonly IPageTab[];
    /** 标题下面的一句说明 */
    sub: string;
    /** 右上角控件多（如一排筛选）时为 true：放不下就换到标题下面，而不是把标题挤窄 */
    isWrapping?: boolean;
    /** 右上角的控件：刷新、筛选等 */
    actions?: Snippet;
    children: Snippet;
  } = $props();
</script>

<section class="page">
  <header class="page-header" class:wraps={isWrapping}>
    <div class="page-title">
      <h1>{title}</h1>
      <p class="page-sub">{sub}</p>
    </div>
    {@render actions?.()}
  </header>
  <nav class="tabs" aria-label={title}>
    {#each tabs as { href, label, isActive, count } (href)}
      <a {href} aria-current={isActive ? 'page' : undefined}>
        {label}{#if (count ?? 0) > 0}<span class="badge badge-small">{count}</span>{/if}
      </a>
    {/each}
  </nav>

  {@render children()}
</section>

<style>
  .tabs {
    display: flex;
    align-self: flex-start;
    gap: 2px;
    max-width: 100%;
    padding: 3px;
    overflow-x: auto;
    border: 1px solid var(--line);
    border-radius: 10px;
    background: var(--surface-sunken);
    scrollbar-width: none;
  }

  .tabs::-webkit-scrollbar {
    display: none;
  }

  .tabs a {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 30px;
    padding: 0 12px;
    border-radius: 7px;
    color: var(--muted);
    white-space: nowrap;
    transition: background-color 0.15s, color 0.15s;
  }

  .tabs a:hover {
    color: var(--fg);
  }

  .tabs a[aria-current='page'] {
    background: var(--surface);
    box-shadow: var(--shadow-sm);
    color: var(--fg);
    font-weight: 500;
  }
</style>
