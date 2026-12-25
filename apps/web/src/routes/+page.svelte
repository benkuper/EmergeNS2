<script lang="ts">
  import { base } from '$app/paths'
  import { ArrowRight, Network, Download } from '@lucide/svelte'
  import { download } from '$lib/tools'
  import decay from '../../../../fixtures/decay.json'
  import path from '../../../../fixtures/path.json'
  import core from '../../../../fixtures/autocatalysis.json'
  const desktopDownloads = import.meta.env.VITE_DESKTOP_DOWNLOADS
    ? [
        ['Windows x64', 'EmergeNS2-Windows-x64.exe'],
        ['Windows x64 installer', 'EmergeNS2-Windows-x64-Setup.exe'],
        ['Linux x64', 'EmergeNS2-Linux-x64.AppImage'],
        ['Linux x64 archive', 'EmergeNS2-Linux-x64.tar.gz'],
      ]
    : []
  const examples = [
    {
      title: 'Exponential decay',
      spec: decay,
      detail: 'Follow a single species from 2 µM and compare the trace with 2 exp(−t).',
    },
    {
      title: 'Autocatalytic growth',
      spec: core,
      detail: 'Look for a productive core in A ⇌ 2A and inspect its reaction flow.',
    },
    {
      title: 'Escape path',
      spec: path,
      detail: 'Try the one-variable path optimizer from the stable state at zero to the saddle at one.',
    },
  ]
</script>

<main>
  <header><Network size={30} />EmergeNS <span>Research preview</span></header>
  <div class="hero">
    <div>
      <h1>Explore reaction networks.</h1>
      <p>
        Build a model, simulate its dynamics and inspect the evidence. Run locally in your browser, even
        offline.
      </p>
      <a data-sveltekit-reload href="{base}/workbench/">Open workbench <ArrowRight size={19} /></a>
      {#if desktopDownloads.length}
        <div class="downloads" aria-label="Desktop downloads" role="group">
          {#each desktopDownloads as [platform, file]}
            <a href="{base}/downloads/{file}" rel="external" download><Download size={16} />{platform}</a
            >
          {/each}
          <a href="https://github.com/benkuper/EmergeNS2/releases" rel="external">
            <Download size={16} />macOS releases
          </a>
        </div>
      {/if}
    </div>
    <svg
      viewBox="0 0 450 330"
      role="img"
      aria-label="Illustration of two species converging to equilibrium"
    >
      <defs
        ><pattern id="dots" x="0" y="0" width="17" height="17" patternUnits="userSpaceOnUse"
          ><circle cx="2" cy="2" r="1.2" fill="#344252" /></pattern
        ></defs
      >
      <rect width="450" height="330" fill="url(#dots)" />
      <path d="M25 35 C95 35 108 286 420 286" fill="none" stroke="#61ddc4" stroke-width="4" />
      <path d="M25 286 C95 286 108 35 420 35" fill="none" stroke="#ffac72" stroke-width="4" />
      {#each [35, 286] as y}<circle
          cx="25"
          cy={y}
          r="10"
          stroke="#181d26"
          stroke-width="4"
          fill={y === 35 ? '#61ddc4' : '#ffac72'}
        />{/each}
      <text x="400" y="266" fill="#61ddc4">A</text><text x="400" y="70" fill="#ffac72">B</text>
    </svg>
  </div>
  <section id="examples">
    <h2>Example projects</h2>
    <p>Download a project, then choose Open in the workbench. Save your current draft first.</p>
    <div class="cards">
      {#each examples as card}
        <article>
          <h3>{card.title}</h3>
          <p>{card.detail}</p>
          <button
            onclick={() =>
              download(
                card.title + '.json',
                JSON.stringify({ version: 1, spec: card.spec, lock: null }, null, 2),
              )}><Download size={16} />Project JSON</button
          >
        </article>
      {/each}
    </div>
  </section>
  <section id="guide">
    <h2>Getting started</h2>
    <details open>
      <summary>Run your first model</summary>
      <p>
        The starting model converts A to B and back. Edit a forward or reverse rate, press Run and
        compare the recorded samples with the concentration plot. Change a starting level and run again
        to compare endpoints.
      </p>
    </details>
    <details>
      <summary>Keep a copy</summary>
      <p>
        Save JSON keeps model settings. Archive adds samples and extension locks. Browser storage can be
        evicted. Download an archive before clearing site data. The workbench caches the application
        during a connected visit so it can reopen offline.
      </p>
    </details>
    <details>
      <summary>Try an extension</summary>
      <p>
        Select a species, open Extensions and preview the example command. Review the proposed levels,
        apply them together and try Undo. Local packages require approval. Use trusted code only.
      </p>
    </details>
    <details>
      <summary>Interpret results</summary>
      <p>
        Time is measured in seconds and concentration in µM. Change the step to check numerical
        convergence. Local analyses are bounded. Failure to find a witness is inconclusive. The
        scientific conventions await review.
      </p>
    </details>
  </section>
</main>

<style>
  :global(body) {
    margin: 0;
    background: #101319;
    color-scheme: dark;
  }
  main {
    color: #e5ebf4;
    font:
      16px/1.6 system-ui,
      sans-serif;
  }
  header,
  .hero {
    background: #181d26;
    padding: 25px max(6vw, (100vw - 1140px)/2);
    display: flex;
    align-items: center;
    gap: 12px;
  }
  header {
    font-weight: 750;
    font-size: 23px;
    letter-spacing: -0.7px;
    border-bottom: 1px solid #2b3543;
  }
  header :global(svg) {
    color: #5ce0c4;
  }
  span {
    margin-left: auto;
    font-size: 13px;
    font-weight: 500;
    letter-spacing: 0.03em;
    color: #a6c4cd;
  }
  .hero {
    padding-block: 58px 76px;
    justify-content: space-between;
  }
  .hero > svg {
    width: 44%;
    font: bold 20px system-ui;
  }
  .hero div {
    max-width: 570px;
  }
  h1,
  h2,
  h3 {
    letter-spacing: -0.045em;
    line-height: 1.08;
    margin: 0;
  }
  h1 {
    font-size: clamp(42px, 5vw, 76px);
  }
  h2 {
    font-size: 32px;
  }
  h3 {
    font-size: 21px;
  }
  p {
    color: #a0afbf;
  }
  .hero p {
    font-size: 20px;
    color: #c1d6dd;
    max-width: 480px;
  }
  a,
  button {
    display: inline-flex;
    align-items: center;
    gap: 12px;
    font-weight: 650;
    font-size: 16px;
    border: 0;
    cursor: pointer;
  }
  a {
    background: #68e0c9;
    padding: 14px 22px;
    text-decoration: none;
    color: #103743;
    border-radius: 5px;
    transition: background-color 150ms;
    margin-top: 12px;
  }
  a:hover {
    background: #91f5de;
  }
  .downloads {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 16px;
  }
  .downloads a {
    background: transparent;
    border: 1px solid #435260;
    color: #c1d6dd;
    font-size: 14px;
    gap: 6px;
    margin: 0;
    padding: 6px 10px;
  }
  .downloads a:hover {
    border-color: #68e0c9;
    color: #91f5de;
  }
  section {
    margin: 50px auto;
    max-width: 1140px;
    width: 88%;
  }
  .cards {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 18px;
    margin-top: 26px;
  }
  article {
    background: #1d232d;
    border: 1px solid #2b3543;
    padding: 26px;
    border-radius: 5px;
    display: flex;
    flex-direction: column;
  }
  button {
    color: #76ddc4;
    background: transparent;
    padding: 0;
    margin-top: auto;
  }
  button:hover {
    text-decoration: underline;
  }
  details {
    border-bottom: 1px solid #2b3543;
    padding: 16px 0;
  }
  summary {
    font-weight: 650;
    cursor: pointer;
  }
  @media (prefers-reduced-motion: reduce) {
    a {
      transition-duration: 0s;
    }
  }
  @media (max-width: 760px) {
    .hero > svg {
      display: none;
    }
    .cards {
      grid-template-columns: 1fr;
    }
  }
</style>
