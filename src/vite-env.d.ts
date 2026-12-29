/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Where the GameChanger proxy answers, when it is not the Vercel function (`gcProxyEndpoint`). */
  readonly VITE_GC_PROXY_URL?: string;
  /**
   * Where a Firestore emulator answers (`host:port`). Set by `npm run test:rules` for the rules
   * test alone; a build never carries it, since Vite passes on only what starts `VITE_`.
   */
  readonly FIRESTORE_EMULATOR_HOST?: string;
  /** How many seeded runs `leagueSyncFuzz.test.ts` makes, where 300 is not enough: a test's only. */
  readonly LEAGUE_FUZZ_RUNS?: string;
  /** The first seed of those runs, where a long run is split between processes: a test's only. */
  readonly LEAGUE_FUZZ_FROM?: string;
}
