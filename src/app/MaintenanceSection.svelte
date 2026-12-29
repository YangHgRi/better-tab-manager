<script lang="ts">
  import { t } from '../i18n/i18n.svelte'
  import { errorText } from '../i18n/errors.svelte'
  import Icon from '../ui/Icon.svelte'
  import { app } from '../ui/state.svelte'
  import { toast } from '../ui/toast.svelte'
  import { completeFavicons } from './favicons'

  let running = $state(false)
  let done = $state(0)
  let total = $state(0)
  let controller: AbortController | undefined
  const counts = $derived.by(() => {
    let missing = 0
    let existing = 0
    for (const list of app.lists) {
      for (const tab of list.tabs) {
        if (tab.favIconUrl) existing++
        else missing++
      }
    }
    return { missing, existing }
  })

  $effect(() => () => controller?.abort())

  const complete = async () => {
    controller = new AbortController()
    const { signal } = controller
    running = true
    done = total = 0
    try {
      const result = await completeFavicons(app.lists, (checked, tabs) => {
        done = checked
        total = tabs
      }, signal)
      if (signal.aborted) return
      const text = t('maintenance.completed', { n: result.filled })
      toast(result.remaining ? `${text} · ${t('maintenance.remaining', { n: result.remaining })}` : text)
    } catch (error) {
      if (!signal.aborted) toast(errorText(error), 'error')
    } finally {
      running = false
    }
  }
</script>

<section id="maintenance">
  <h2>{t('maintenance.heading')}</h2>
  <div class="card">
    <div class="row">
      <div class="text">
        <div class="title-line">
          <div class="label">{t('maintenance.favicons')}</div>
          <div class="counts">
            <span class="count" role="img" title={t('maintenance.existing', { n: counts.existing })} aria-label={t('maintenance.existing', { n: counts.existing })}>
              <Icon name="image-check" size={13} /><span aria-hidden="true">{counts.existing}</span>
            </span>
            <span class="count" role="img" title={t('maintenance.missing', { n: counts.missing })} aria-label={t('maintenance.missing', { n: counts.missing })}>
              <Icon name="image-missing" size={13} /><span aria-hidden="true">{counts.missing}</span>
            </span>
          </div>
        </div>
        <div class="desc">{t('maintenance.desc')}</div>
      </div>
      <button class="btn" disabled={running || counts.missing === 0} onclick={complete} aria-live="polite" aria-busy={running}>
        <Icon name="image-plus" size={14} />
        {running ? t('maintenance.progress', { done, total }) : t('maintenance.complete')}
      </button>
    </div>
  </div>
</section>

<style>
  section {
    margin-bottom: 26px;
  }

  h2 {
    font-size: 13px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--text-3);
    margin: 0 0 8px 2px;
  }

  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    padding: 4px 16px;
  }

  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 12px 0;
  }

  .text {
    min-width: 0;
  }

  .title-line {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 4px 8px;
  }

  .label {
    font-weight: 500;
  }

  .desc {
    font-size: 12.5px;
    color: var(--text-2);
    margin-top: 2px;
  }

  .counts {
    display: flex;
    align-items: baseline;
    gap: 8px;
    flex-shrink: 0;
    color: var(--text-3);
    font-size: 11px;
  }

  .count {
    display: inline-flex;
    align-items: baseline;
    gap: 4px;
    font-variant-numeric: tabular-nums;
  }

  .count :global(svg) {
    align-self: center;
    flex-shrink: 0;
  }

  .count span {
    color: var(--text-2);
    font-weight: 500;
  }

  @media (max-width: 600px) {
    .card {
      padding: 4px 12px;
    }

    .row {
      flex-wrap: wrap;
      gap: 8px 12px;
    }

    .text {
      flex-basis: 100%;
    }

    .btn {
      margin-left: auto;
      max-width: 100%;
      white-space: normal;
    }
  }
</style>
