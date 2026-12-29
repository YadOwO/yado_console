<script lang="ts">
  /**
   * 一条规则：平时收着，写着名字和有几个，点开改。
   *
   * 字样用顿号或换行隔开；几组字样的每组一个框，组名是分类、账户或银行。
   */
  import type { IFlowField, IGroup, RuleValue } from './api';

  interface IProps {
    field: IFlowField;
    value: RuleValue;
    /** 是不是改过还没发布 */
    isChanged: boolean;
    keyLabels: Record<string, string>;
    onChange: (value: RuleValue) => void;
  }

  const { field, value, isChanged, keyLabels, onChange }: IProps = $props();

  /** 字样写进框里用顿号隔开 */
  const SEPARATOR = '、';

  /** 这一项里的几组字样；只有一串的当成没有名字的一组 */
  const groups = $derived.by((): IGroup[] => {
    const items = [value].flat();
    return field.type === 'words'
      ? [{ key: '', keywords: items.filter((item) => typeof item === 'string') }]
      : items.filter((item) => typeof item === 'object');
  });
  const numbers = $derived([value].flat().filter((item) => typeof item === 'number'));
  const summary = $derived(
    numbers.length > 0 ? numbers.join(' ～ ') : `${groups.reduce((sum, group) => sum + group.keywords.length, 0)} 个`,
  );

  /** 改了一组字样；离开输入框时才整理，打字时不动 */
  function setWords(index: number, text: string): void {
    const keywords = [...new Set(text.split(/[、\n]/).map((word) => word.trim()))].filter((word) => word !== '');
    onChange(field.type === 'words' ? keywords : groups.map((group, at) => (at === index ? { ...group, keywords } : group)));
  }

  /** 改了一个数；清空或填的不是数时不改，输入框变回原来的数 */
  function setNumber(index: number, input: HTMLInputElement): void {
    const next = input.valueAsNumber;
    if (Number.isFinite(next)) {
      onChange(field.type === 'number' ? next : numbers.map((item, at) => (at === index ? next : item)));
    } else {
      // 值没变，Svelte 不会重写输入框，要自己写回去
      input.value = String(numbers[index] ?? '');
    }
  }
</script>

<details class="fold">
  <summary>{field.label} <span class="pill">{summary}</span>{#if isChanged} <span class="pill full">改过</span>{/if}</summary>
  <div class="rule-body">
    <p class="muted">{field.help}</p>
    {#each groups as group, index (group.key)}
      <label class:form-row={group.key !== ''}>
        {#if group.key !== ''}<span>{keyLabels[group.key] ?? group.key}</span>{/if}
        <textarea
          rows="1"
          aria-label={keyLabels[group.key] ?? field.label}
          spellcheck="false"
          value={group.keywords.join(SEPARATOR)}
          onchange={(event) => setWords(index, event.currentTarget.value)}
        ></textarea>
      </label>
    {/each}
    {#if numbers.length > 0}
      <div class="inline">
        {#each numbers as number, index (index)}
          <input
            class="narrow"
            type="number"
            step="any"
            aria-label={field.label}
            value={number}
            onchange={(event) => setNumber(index, event.currentTarget)}
          />
        {/each}
      </div>
    {/if}
    {#if field.locked.length > 0}<p class="muted">不能删：{field.locked.join(SEPARATOR)}</p>{/if}
  </div>
</details>

<style>
  .rule-body {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px 0 12px;
    font-size: 13px;
  }

  textarea {
    min-height: 34px;
    padding: 6px 10px;
    line-height: 1.6;
  }
</style>
