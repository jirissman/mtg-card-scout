<script lang="ts">
  import { resolve } from '$app/paths';
</script>

<svelte:head>
  <title>Sign in · MTG Card Scout</title>
</svelte:head>

<main>
  <p>MTG Card Scout</p>
  <h1>Draft Watchlist</h1>
  <p>Sign in with the owner’s Google account to open the watchlist.</p>
  <a href={resolve('/auth/google')}>Sign in with Google</a>
</main>

<style>
  main {
    max-width: 42rem;
    margin: 0 auto;
    padding: clamp(1rem, 5vw, 2rem);
    color: #1e2924;
    font: 1rem/1.5 system-ui, sans-serif;
  }

  h1, p { margin: 0; }
  h1 { line-height: 1.2; margin-bottom: 0.5rem; }
  a {
    display: inline-block;
    margin-top: 1rem;
    border-radius: 0.4rem;
    padding: 0.65rem 1rem;
    background: #234c37;
    color: #fff;
  }
</style>
