<script lang="ts">
  import { Github } from '@lucide/svelte'

  const version = import.meta.env.VITE_APP_VERSION
  const releaseDate = import.meta.env.VITE_APP_RELEASE_DATE
  const date = releaseDate || import.meta.env.VITE_APP_COMMIT_DATE
  const timestamp = date && new Date(date).toISOString()
</script>

<span class="release-info">
  <span class="version-row">
    <strong>{version}</strong>
    <a
      href="https://github.com/deniskup/EmergeNS2"
      target="_blank"
      rel="noopener noreferrer"
      aria-label="EmergeNS2 on GitHub (opens in a new tab)"
      title="EmergeNS2 on GitHub"
    >
      <Github size={14} aria-hidden="true" />
    </a>
  </span>
  {#if timestamp}
    <time datetime={timestamp}>
      {#if !releaseDate}Commit {/if}
      {timestamp.slice(0, 10)}
      {timestamp.slice(11, 16)} UTC
    </time>
  {/if}
</span>

<style>
  .release-info {
    display: inline-flex;
    flex-direction: column;
    font-size: 11px;
    font-weight: 400;
    letter-spacing: normal;
    line-height: 1.3;
    white-space: nowrap;
  }
  .version-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  a {
    display: inline-flex;
    color: inherit;
  }
</style>
