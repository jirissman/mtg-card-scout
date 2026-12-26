<script lang="ts">
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
</script>

<svelte:head>
  <title>Draft Watchlist · MTG Card Scout</title>
</svelte:head>

<main>
  <header>
    <p>MTG Card Scout</p>
    <h1>Draft Watchlist</h1>
  </header>

  {#if data.evaluations.length === 0}
    <p>No Evaluations yet. Run Scout to add one.</p>
  {:else}
    <ul>
      {#each data.evaluations as evaluation (JSON.stringify([evaluation.deck_id, evaluation.card_id]))}
        <li>
          <h2>{evaluation.card_name}</h2>
          <p class="deck">{evaluation.deck_name}</p>
          <p class="badges">
            <span>{evaluation.bucket}</span>
            <span>Score: {evaluation.score}/10</span>
            {#if evaluation.unverified}
              <span class="unverified" title="No reliable decklist was available">Unverified</span>
            {/if}
          </p>
          <p class="bear-case"><strong>Bear case:</strong> {evaluation.chaff_check}</p>
        </li>
      {/each}
    </ul>
  {/if}
</main>

<style>
  main {
    max-width: 42rem;
    margin: 0 auto;
    padding: clamp(1rem, 5vw, 2rem);
    color: #1e2924;
    font: 1rem/1.5 system-ui, sans-serif;
    overflow-wrap: anywhere;
  }

  header { margin-bottom: 1.5rem; }
  h1, h2, p { margin: 0; }
  h1 { line-height: 1.2; }
  header p, .deck { color: #465a50; }
  ul { list-style: none; display: grid; gap: 1rem; margin: 0; padding: 0; }
  li { border: 1px solid #bfcec4; border-radius: 0.75rem; padding: 1rem; }
  .badges { display: flex; flex-wrap: wrap; gap: 0.5rem; margin: 0.75rem 0; }
  .badges span { background: #e8f1eb; border-radius: 0.4rem; padding: 0.15rem 0.5rem; }
  .badges .unverified { background: #fff0ca; color: #614408; }
  .bear-case { white-space: pre-wrap; }
</style>
