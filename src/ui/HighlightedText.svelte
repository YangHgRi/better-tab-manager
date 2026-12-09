<script lang="ts">
  let { text, query }: { text: string; query: string } = $props()

  const matches = $derived.by(() => {
    if (!query) return []
    const folded = text.toLowerCase()
    const first = folded.indexOf(query)
    if (first < 0) return []

    // Lowercasing can expand a character (for example İ); keep original text offsets.
    const originalOffset = (offset: number, end = false) => {
      if (folded.length === text.length) return offset
      let original = 0
      let lower = 0
      for (const char of text) {
        if (lower === offset) return original
        lower += char.toLowerCase().length
        if (lower > offset) return original + (end ? char.length : 0)
        original += char.length
      }
      return text.length
    }

    const ranges: { start: number; end: number }[] = []
    for (let index = first; index >= 0; index = folded.indexOf(query, index + query.length)) {
      const start = originalOffset(index)
      const end = originalOffset(index + query.length, true)
      const previous = ranges[ranges.length - 1]
      if (previous && start < previous.end) previous.end = Math.max(previous.end, end)
      else ranges.push({ start, end })
    }
    return ranges
  })
</script>

{#if matches.length}{#each matches as match, index}{text.slice(index ? matches[index - 1].end : 0, match.start)}<mark>{text.slice(match.start, match.end)}</mark>{/each}{text.slice(matches[matches.length - 1].end)}{:else}{text}{/if}

<style>
  mark {
    background: color-mix(in srgb, var(--accent) 22%, transparent);
    color: var(--text);
    border-radius: 3px;
  }
</style>
